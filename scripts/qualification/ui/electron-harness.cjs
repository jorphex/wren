'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { app, BrowserWindow, ipcMain, session } = require('electron')

const { auditPage } = require('./audit-page.cjs')
const checkControlLayout = require('./control-layout.cjs')
const checkConsistency = require('./consistency.cjs')
const { COMPACT_TARGET_EXCEPTIONS, physicalSize, scenarioMatrix } = require('./policy.cjs')
const {
  QUALIFICATION_INVOKE_CHANNELS,
  fixtureFor,
  invokeReplyFor,
  rpcReplyFor
} = require('./state-fixture.cjs')

const projectRoot = path.resolve(__dirname, '../../..')
const runRoot = path.resolve(process.env.WREN_UI_QUALIFICATION_ROOT || '')
const reportPath = path.resolve(process.env.WREN_UI_QUALIFICATION_REPORT || '')
const screenshotRoot = path.resolve(process.env.WREN_UI_QUALIFICATION_SCREENSHOTS || '')
const captureAll = process.env.WREN_UI_QUALIFICATION_CAPTURE_ALL === '1'
const selectedScenarioIds = new Set(
  (process.env.WREN_UI_QUALIFICATION_SCENARIOS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
)
const bundleRoot = path.join(projectRoot, 'bundle')
const preload = path.join(bundleRoot, 'bridge.js')
const stateByWebContents = new Map()
const scenarioByWebContents = new Map()
const rendererErrors = new Map()
const initialStateFailures = new WeakSet()
const reconnectCalls = new Map()
const reconnectInteractions = new Map()
const metadataInteractions = new Map()
const approvalInteractions = new Map()
const isolation = {
  blockedOutbound: 0,
  blockedPermissions: 0,
  blockedPopups: 0,
  blockedNavigation: 0,
  blockedWebviews: 0,
  devicePolicyInstalled: false
}

const fail = (message) => {
  throw new Error(`UI qualification isolation violation: ${message}`)
}

const assertPrivateDirectory = (target) => {
  const resolved = path.resolve(target)
  const stat = fs.lstatSync(resolved)
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail(`${resolved} is not a regular directory`)
  if (process.platform !== 'win32' && (stat.mode & 0o777) !== 0o700) {
    fail(`${resolved} must use mode 0700`)
  }
  if (resolved !== runRoot && !resolved.startsWith(`${runRoot}${path.sep}`)) {
    fail(`${resolved} is outside the disposable run root`)
  }
}

const parseWireValue = (value) => {
  if (value === undefined || value === null) return value
  if (typeof value !== 'string') fail('renderer RPC value was not serialized')
  return JSON.parse(value)
}

const applyApprovalAmountUpdate = (event, scenario, args) => {
  if (scenario.state !== 'transaction-responsive' && scenario.state !== 'signature-permit-amount-editor') {
    return
  }
  const [accountId, requestId, update, actionId] = args
  const state = stateByWebContents.get(event.sender.id)
  const request = state?.main?.accounts?.[accountId]?.requests?.[requestId]
  const amount = update?.amount
  if (!request || typeof amount !== 'string' || !/^(?:0|[1-9][0-9]{0,77})$/u.test(amount)) {
    throw new Error('Invalid qualification approval update')
  }

  const updates = []
  if (request.type === 'transaction') {
    const action = request.recognizedActions?.find((candidate) => candidate.id === actionId)
    if (
      !action ||
      typeof request.data?.data !== 'string' ||
      request.data.data.length < 64 ||
      !request.simulation?.allowance
    ) {
      throw new Error('Qualification transaction approval is unavailable')
    }
    const encodedAmount = BigInt(amount).toString(16).padStart(64, '0')
    if (encodedAmount.length !== 64) throw new Error('Qualification approval amount exceeds uint256')
    action.data.amount = amount
    request.data.data = `${request.data.data.slice(0, -64)}${encodedAmount}`
    request.simulation.allowance.requestedAmount = amount
    updates.push(
      {
        path: `main.accounts.${accountId}.requests.${requestId}.recognizedActions`,
        value: request.recognizedActions
      },
      { path: `main.accounts.${accountId}.requests.${requestId}.data.data`, value: request.data.data },
      {
        path: `main.accounts.${accountId}.requests.${requestId}.simulation.allowance.requestedAmount`,
        value: amount
      }
    )
  } else if (request.type === 'signErc20Permit') {
    request.permit.value = amount
    request.typedMessage.data.message.value = amount
    updates.push(
      { path: `main.accounts.${accountId}.requests.${requestId}.permit.value`, value: amount },
      {
        path: `main.accounts.${accountId}.requests.${requestId}.typedMessage.data.message.value`,
        value: amount
      }
    )
  } else {
    throw new Error('Qualification request is not an editable approval')
  }

  event.sender.send(
    'main:action',
    'stateSync',
    JSON.stringify([
      {
        name: 'qualification-update-approval',
        count: 1,
        deferred: false,
        updates
      }
    ])
  )
}

const waitFor = async (webContents, expression, timeoutMs = 8000) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await webContents.executeJavaScript(`Boolean(${expression})`, true)) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  const pageText = await webContents.executeJavaScript(
    `document.body?.innerText?.replace(/\\s+/gu, ' ').trim().slice(0, 300) || '<empty>'`,
    true
  )
  throw new Error(`Timed out waiting for ${expression}; page text: ${pageText}`)
}

const installIsolation = () => {
  const isolatedSession = session.defaultSession
  const denyRequest = () => {
    isolation.blockedOutbound += 1
    return Response.error()
  }
  isolatedSession.protocol.handle('http', denyRequest)
  isolatedSession.protocol.handle('https', denyRequest)
  isolatedSession.webRequest.onBeforeRequest({ urls: ['ws://*/*', 'wss://*/*'] }, (_details, callback) => {
    isolation.blockedOutbound += 1
    callback({ cancel: true })
  })
  isolatedSession.setPermissionCheckHandler(() => {
    isolation.blockedPermissions += 1
    return false
  })
  isolatedSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    isolation.blockedPermissions += 1
    callback(false)
  })
  isolatedSession.setDevicePermissionHandler(() => false)
  isolatedSession.setBluetoothPairingHandler((_details, callback) => callback('reject'))
  isolation.devicePolicyInstalled = true

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => {
      isolation.blockedPopups += 1
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event, target) => {
      const protocol = new URL(target).protocol
      if (protocol !== 'file:' && protocol !== 'data:') {
        isolation.blockedNavigation += 1
        event.preventDefault()
      }
    })
    contents.on('will-attach-webview', (event) => {
      isolation.blockedWebviews += 1
      event.preventDefault()
    })
  })
}

const runIsolationSelfTest = async () => {
  const probe = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  try {
    await probe.loadURL('data:text/html,<meta charset="utf-8"><title>Wren isolation probe</title>')
    const result = await probe.webContents.executeJavaScript(
      `(async () => {
      let fetchBlocked = false
      try { await fetch('https://example.invalid/wren-ui-qualification') } catch { fetchBlocked = true }
      const popupBlocked = window.open('https://example.invalid/wren-ui-popup') === null
      const initialLocation = location.href
      location.assign('https://example.invalid/wren-ui-navigation')
      await new Promise((resolve) => setTimeout(resolve, 50))
      const navigationBlocked = location.href === initialLocation
      const permission = await navigator.permissions.query({ name: 'geolocation' })
      return { fetchBlocked, navigationBlocked, popupBlocked, permission: permission.state }
    })()`,
      true
    )
    if (
      !result.fetchBlocked ||
      !result.navigationBlocked ||
      !result.popupBlocked ||
      result.permission !== 'denied'
    ) {
      fail(`renderer isolation probe failed: ${JSON.stringify(result)}`)
    }
    if (
      !isolation.blockedOutbound ||
      !isolation.blockedNavigation ||
      !isolation.blockedPopups ||
      !isolation.blockedPermissions
    ) {
      fail(`isolation handlers were not exercised: ${JSON.stringify(isolation)}`)
    }
    return result
  } finally {
    probe.destroy()
  }
}

const runLocalFileSelfTest = async () => {
  const probe = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  })
  try {
    await probe.loadFile(path.join(bundleRoot, 'tray.html'))
    return probe.webContents.getURL().startsWith('file:')
  } finally {
    probe.destroy()
  }
}

const createRendererWindow = (scenario) => {
  const size = physicalSize(scenario)
  const window = new BrowserWindow({
    ...size,
    useContentSize: true,
    frame: false,
    show: true,
    x: 0,
    y: 0,
    backgroundColor: '#111513',
    webPreferences: {
      additionalArguments: [`--frame-renderer-role=${scenario.renderer}`],
      contextIsolation: true,
      nodeIntegration: false,
      preload,
      sandbox: true
    }
  })
  window.setResizable(false)
  window.webContents.setZoomFactor(scenario.scale)
  stateByWebContents.set(window.webContents.id, fixtureFor(scenario))
  scenarioByWebContents.set(window.webContents.id, scenario)
  rendererErrors.set(window.webContents.id, [])
  window.webContents.on('console-message', (details) => {
    if (scenario.initialStateError && details.message === 'Dashboard state could not be loaded') return
    if (details.level === 'error') {
      rendererErrors.get(window.webContents.id)?.push(String(details.message))
    }
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    rendererErrors.get(window.webContents.id)?.push(`renderer exited: ${details.reason}`)
  })
  window.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    rendererErrors
      .get(window.webContents.id)
      ?.push(`load failed ${code} ${description} at ${url}; main frame: ${isMainFrame}`)
  })
  return window
}

const clickText = async (webContents, text) => {
  const clicked = await webContents.executeJavaScript(
    `(() => {
      const target = Array.from(document.querySelectorAll('button, summary')).find(
        (button) =>
          !button.disabled && button.getClientRects().length > 0 && getComputedStyle(button).visibility !== 'hidden' && (button.innerText.trim() === ${JSON.stringify(text)} ||
          button.getAttribute('aria-label') === ${JSON.stringify(text)})
      )
      if (!target) return false
      target.scrollIntoView({ block: 'nearest' })
      target.click()
      return true
    })()`,
    true
  )
  if (!clicked) throw new Error(`Could not find button text ${text}`)
}

const focusText = async (webContents, text) => {
  const focused = await webContents.executeJavaScript(
    `(() => {
      const target = Array.from(document.querySelectorAll('button, summary')).find(
        (button) =>
          button.getClientRects().length > 0 && getComputedStyle(button).visibility !== 'hidden' && (button.innerText.trim() === ${JSON.stringify(text)} ||
          button.getAttribute('aria-label') === ${JSON.stringify(text)})
      )
      if (!target) return false
      target.scrollIntoView({ block: 'nearest' })
      target.focus()
      return document.activeElement === target
    })()`,
    true
  )
  if (!focused) throw new Error(`Could not focus button text ${text}`)
}

const hoverText = async (webContents, text) => {
  const point = await webContents.executeJavaScript(
    `(() => {
      const target = Array.from(document.querySelectorAll('button, summary')).find(
        (button) =>
          button.innerText.trim() === ${JSON.stringify(text)} ||
          button.getAttribute('aria-label') === ${JSON.stringify(text)}
      )
      if (!target) return undefined
      const rect = target.getBoundingClientRect()
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
    })()`,
    true
  )
  if (!point) throw new Error(`Could not find button text ${text}`)
  webContents.sendInputEvent({ type: 'mouseMove', x: point.x, y: point.y })
}

const inputByLabel = async (webContents, label, value) => {
  const changed = await webContents.executeJavaScript(
    `(() => {
      const input = Array.from(document.querySelectorAll('input, textarea')).find(
        (element) =>
          element.getAttribute('aria-label') === ${JSON.stringify(label)} ||
          Array.from(element.labels || []).some(
            (candidate) => candidate.textContent.trim() === ${JSON.stringify(label)}
          )
      )
      if (!input) return false
      const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set
      setter.call(input, ${JSON.stringify(value)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })()`,
    true
  )
  if (!changed) throw new Error(`Could not find input label ${label}`)
}

const selectByLabel = async (webContents, label, value) => {
  const changed = await webContents.executeJavaScript(
    `(() => {
      const select = Array.from(document.querySelectorAll('select')).find(
        (element) =>
          element.getAttribute('aria-label') === ${JSON.stringify(label)} ||
          Array.from(element.labels || []).some(
            (candidate) =>
              candidate.textContent.trim() === ${JSON.stringify(label)} ||
              candidate.querySelector(':scope > span')?.textContent.trim() === ${JSON.stringify(label)}
          )
      )
      if (!select) return false
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
      setter.call(select, ${JSON.stringify(value)})
      select.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })()`,
    true
  )
  if (!changed) throw new Error(`Could not find select label ${label}`)
}

const clickCheckboxText = async (webContents, text) => {
  const clicked = await webContents.executeJavaScript(
    `(() => {
      const label = Array.from(document.querySelectorAll('label')).find(
        (candidate) => candidate.textContent.includes(${JSON.stringify(text)}) && candidate.querySelector('input[type="checkbox"]')
      )
      const checkbox = label?.querySelector('input[type="checkbox"]')
      if (!checkbox) return false
      checkbox.click()
      return true
    })()`,
    true
  )
  if (!clicked) throw new Error(`Could not find checkbox text ${text}`)
}

const exerciseSignerReconnect = async (webContents) => {
  const calls = []
  reconnectCalls.set(webContents.id, calls)
  const scenario = scenarioByWebContents.get(webContents.id)
  const state = stateByWebContents.get(webContents.id)
  const enabled = `Array.from(document.querySelectorAll('button')).some(
    (button) => button.textContent.trim() === 'Connect with Suite' && !button.disabled)`
  const disabled = `Array.from(document.querySelectorAll('button')).some(
    (button) => button.textContent.trim() === 'Connecting…' && button.disabled)`
  const waitForCalls = async (count) => {
    for (let attempt = 0; attempt < 100 && calls.length < count; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    if (calls.length !== count)
      throw new Error(`Expected ${count} acknowledged reload requests; got ${calls.length}`)
  }
  const reply = (index) => webContents.send('main:rpc', calls[index].id, null)
  const sync = (updates) =>
    webContents.send(
      'main:action',
      'stateSync',
      JSON.stringify([{ name: 'qualification-reconnect', count: calls.length, deferred: false, updates }])
    )
  await waitFor(webContents, enabled)
  await clickText(webContents, 'Connect with Suite')
  await waitForCalls(1)
  if (scenario.variant === 'held' || scenario.variant === 'navigation') {
    await waitFor(webContents, disabled)
    await webContents.executeJavaScript(`Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent.trim() === 'Connecting…').click()`)
    await new Promise((resolve) => setTimeout(resolve, 30))
    if (calls.length !== 1) throw new Error('Pending reconnect allowed a duplicate request')
    if (scenario.variant === 'navigation') {
      const nextId = 'qualification-trezor-other'
      state.main.signers[nextId] = {
        ...state.main.signers[calls[0].signerId],
        id: nextId,
        name: 'Other Trezor wallet'
      }
      state.windows.dash.nav = [{ view: 'expandedSigner', data: { signer: nextId } }]
      sync([
        { path: 'main.signers', value: state.main.signers },
        { path: 'windows.dash.nav', value: state.windows.dash.nav }
      ])
      await waitFor(webContents, enabled)
      await clickText(webContents, 'Connect with Suite')
      await waitForCalls(2)
      reply(0)
      await new Promise((resolve) => setTimeout(resolve, 50))
      await waitFor(webContents, disabled)
      reply(1)
    } else {
      sync([
        { path: `main.signers.${calls[0].signerId}.status`, value: 'connecting' },
        { path: `main.signers.${calls[0].signerId}.status`, value: 'reconnect-required' }
      ])
      await new Promise((resolve) => setTimeout(resolve, 50))
      await waitFor(webContents, disabled)
      reply(0)
    }
  }
  await waitFor(webContents, enabled)
  if (scenario.variant !== 'navigation') {
    await clickText(webContents, 'Connect with Suite')
    await waitForCalls(2)
    if (scenario.variant === 'held') reply(1)
    await waitFor(webContents, enabled)
  }
  reconnectInteractions.set(webContents.id, {
    requests: calls.map(({ signerId }) => signerId),
    retryEnabled: true,
    ...(scenario.variant === 'held' && { pendingStatusDidNotSettleRequest: true, duplicateBlocked: true }),
    ...(scenario.variant === 'navigation' && { oldReplyDidNotSettleNewRequest: true })
  })
}

const performAction = async (webContents, action) => {
  if (action.type === 'reconnectSigner') return exerciseSignerReconnect(webContents)
  if (action.type === 'enrichTransactionToken') {
    await waitFor(
      webContents,
      `document.body.innerText.includes('2500000 base units') && document.body.innerText.includes('yearn finance')`
    )
    const before = await webContents.executeJavaScript(
      `document.querySelector('.transactionReviewAssetChanges').innerText`,
      true
    )
    const state = stateByWebContents.get(webContents.id)
    const account = state.selected.current
    const request = Object.values(state.main.accounts[account].requests)[0]
    const token = {
      address: '0x3333333333333333333333333333333333333333',
      chainId: 1,
      name: 'New Token',
      symbol: 'NEW',
      decimals: 6
    }
    let update
    if (action.balance) {
      state.main.balances[account] = [{ ...token, balance: '2500000' }]
      update = { path: `main.balances.${account}`, value: state.main.balances[account] }
    } else {
      request.tokenMetadata.push({ ...token, name: '' })
      update = {
        path: `main.accounts.${account}.requests.${request.handlerId}.tokenMetadata`,
        value: request.tokenMetadata
      }
    }
    webContents.send(
      'main:action',
      'stateSync',
      JSON.stringify([
        {
          name: 'qualification-token-metadata',
          count: 1,
          deferred: false,
          updates: [update]
        }
      ])
    )
    await waitFor(
      webContents,
      `Array.from(document.querySelectorAll('.transactionReviewAssetChange')).some(
        (row) => row.querySelector('.displayValueMain')?.textContent === '2.5' &&
          row.querySelector('.displayValueSymbol')?.textContent === 'NEW'
      ) && !document.body.innerText.includes('2500000 base units')`
    )
    let partial
    if (!action.balance) {
      partial = await webContents.executeJavaScript(
        `document.querySelector('.transactionReviewAssetChanges').innerText`,
        true
      )
      const addressAccessible = await webContents.executeJavaScript(
        `Array.from(document.querySelectorAll('.transactionReviewAssetChangeIdentity strong')).some(
          (element) => element.getAttribute('title') === ${JSON.stringify(token.address)}
        )`,
        true
      )
      if (partial.includes('New Token') || !addressAccessible) {
        throw new Error('Partial metadata lost the token address or invented a name')
      }
      request.tokenMetadata[request.tokenMetadata.length - 1] = token
      update.value = request.tokenMetadata
      webContents.send(
        'main:action',
        'stateSync',
        JSON.stringify([
          {
            name: 'qualification-token-name',
            count: 2,
            deferred: false,
            updates: [update]
          }
        ])
      )
      await waitFor(webContents, `document.body.innerText.includes('New Token')`)
    }
    const after = await webContents.executeJavaScript(
      `document.querySelector('.transactionReviewAssetChanges').innerText`,
      true
    )
    metadataInteractions.set(webContents.id, {
      before,
      partial,
      after,
      balances: state.main.balances[account] || []
    })
    return
  }
  if (action.type === 'sequence') {
    for (const step of action.steps) {
      await performAction(webContents, step)
      await new Promise((resolve) => setTimeout(resolve, action.delayMs || 30))
    }
    return
  }
  if (action.type === 'clickText') {
    await waitFor(
      webContents,
      `Array.from(document.querySelectorAll('button, summary')).some(
        (button) =>
          !button.disabled && (button.innerText.trim() === ${JSON.stringify(action.text)} ||
          button.getAttribute('aria-label') === ${JSON.stringify(action.text)})
      )`
    )
    await clickText(webContents, action.text)
    return
  }
  if (action.type === 'clickSelector') {
    const target = `document.querySelector(${JSON.stringify(action.selector)})`
    await waitFor(webContents, `${target}?.matches('button:enabled') && ${target}.getClientRects().length`)
    await webContents.executeJavaScript(`${target}.click()`)
    return
  }
  if (action.type === 'focusText') {
    await waitFor(
      webContents,
      `Array.from(document.querySelectorAll('button, summary')).some(
        (button) =>
          button.innerText.trim() === ${JSON.stringify(action.text)} ||
          button.getAttribute('aria-label') === ${JSON.stringify(action.text)}
      )`
    )
    await focusText(webContents, action.text)
    return
  }
  if (action.type === 'hoverText') {
    await waitFor(
      webContents,
      `Array.from(document.querySelectorAll('button, summary')).some(
        (button) =>
          button.innerText.trim() === ${JSON.stringify(action.text)} ||
          button.getAttribute('aria-label') === ${JSON.stringify(action.text)}
      )`
    )
    await hoverText(webContents, action.text)
    return
  }
  if (action.type === 'inputLabel') {
    await waitFor(
      webContents,
      `Array.from(document.querySelectorAll('input, textarea')).some(
        (input) =>
          input.getAttribute('aria-label') === ${JSON.stringify(action.label)} ||
          Array.from(input.labels || []).some(
            (candidate) => candidate.textContent.trim() === ${JSON.stringify(action.label)}
          )
      )`
    )
    await inputByLabel(webContents, action.label, action.value)
    return
  }
  if (action.type === 'selectLabel') {
    await waitFor(
      webContents,
      `Array.from(document.querySelectorAll('select')).some(
        (element) =>
          element.getAttribute('aria-label') === ${JSON.stringify(action.label)} ||
          Array.from(element.labels || []).some(
            (candidate) =>
              candidate.textContent.trim() === ${JSON.stringify(action.label)} ||
              candidate.querySelector(':scope > span')?.textContent.trim() === ${JSON.stringify(action.label)}
          )
      )`
    )
    await selectByLabel(webContents, action.label, action.value)
    return
  }
  if (action.type === 'clickCheckboxText') {
    await waitFor(
      webContents,
      `Array.from(document.querySelectorAll('label')).some(
        (candidate) => candidate.textContent.includes(${JSON.stringify(action.text)}) && candidate.querySelector('input[type="checkbox"]')
      )`
    )
    await clickCheckboxText(webContents, action.text)
    return
  }
  if (action.type === 'confirmRequestWarning') {
    await waitFor(
      webContents,
      `Array.from(document.querySelectorAll('button, summary')).some(
        (button) => button.innerText.trim() === ${JSON.stringify(action.text)}
      )`
    )
    await clickText(webContents, action.text)
    const state = stateByWebContents.get(webContents.id)
    const accountEntry = Object.entries(state?.main?.accounts || {}).find(
      ([, account]) => account?.requests?.[action.requestId]
    )
    if (!accountEntry) throw new Error('Could not confirm qualification request warning')
    const [accountId, account] = accountEntry
    const approvals = (account.requests[action.requestId].approvals || []).map((approval) => ({
      ...approval,
      approved: true
    }))
    account.requests[action.requestId].approvals = approvals
    state.windows.panel.footer.height = 114
    webContents.send(
      'main:action',
      'stateSync',
      JSON.stringify([
        {
          name: 'qualification-confirm-request-warning',
          count: 1,
          deferred: false,
          updates: [
            {
              path: `main.accounts.${accountId}.requests.${action.requestId}.approvals`,
              value: approvals
            },
            { path: 'windows.panel.footer.height', value: 114 }
          ]
        }
      ])
    )
    return
  }
  if (action.type === 'setRequestStatus') {
    await waitFor(webContents, `document.body.innerText.includes('Awaiting your review')`)
    const requestState = {
      handlerId: action.requestId,
      status: action.status,
      ...(action.submission ? { submission: action.submission } : {}),
      ...(action.notice ? { notice: action.notice } : {})
    }
    const updated = await webContents.executeJavaScript(
      `(() => {
        if (!window.store?.api?.replaceState) return false
        const state = JSON.parse(JSON.stringify(window.store()))
        const account = state.main?.accounts?.[${JSON.stringify(action.account)}]
        if (!account) return false
        account.requests ||= {}
        account.requests[${JSON.stringify(action.requestId)}] = ${JSON.stringify(requestState)}
        window.store.api.replaceState(state)
        return true
      })()`,
      true
    )
    if (!updated) throw new Error('Could not update qualification request status')
    return
  }
  throw new Error(`Unknown qualification action ${action.type}`)
}

const assertApprovalPresentation = async (window, scenario) => {
  if (!scenario.approvalPresentationCheck) return
  const webContents = window.webContents
  if (scenario.approvalsPrivacy) {
    const exposed = await webContents.executeJavaScript(
      `Boolean(document.querySelector('.tokenApprovalExact, .tokenApprovalAmount'))`
    )
    if (exposed) throw new Error('Private approval amounts are exposed')
    approvalInteractions.set(webContents.id, { privateAmountsConcealed: true })
    return
  }
  const interaction = approvalInteractions.get(webContents.id)
  if (interaction?.refreshes !== 1) throw new Error('Approvals did not refresh once on open')
  await clickText(webContents, 'Exact allowance')
  await clickText(webContents, 'Copy exact allowance')
  await waitFor(webContents, `document.querySelector('.tokenApprovalExact')?.innerText.includes('Copied')`)
  if (interaction.copied !== '1.000000000000000001 TST') {
    throw new Error('Exact allowance copy lost precision')
  }
  await clickText(webContents, 'Exact allowance')
  await clickText(webContents, 'Refresh')
  await waitFor(
    webContents,
    `document.querySelector('.tokenApprovalsToolbar button')?.innerText === 'Refresh'`
  )
  if (interaction.refreshes !== 2) throw new Error('Manual approval refresh did not run once')
  interaction.exactAllowanceCopied = true
}

const runScenario = async (scenario) => {
  const window = createRendererWindow(scenario)
  try {
    try {
      await window.loadFile(path.join(bundleRoot, `${scenario.renderer}.html`))
    } catch (error) {
      const errors = rendererErrors.get(window.webContents.id) || []
      throw new Error(`${error.message}${errors.length ? `; ${errors.join(' | ')}` : ''}`)
    }
    window.webContents.setZoomFactor(scenario.scale)
    if (scenario.action) await performAction(window.webContents, scenario.action)
    await waitFor(window.webContents, `document.querySelector(${JSON.stringify(scenario.ready)})`)
    const assertGeneratedViewport = async () => {
      const state = await window.webContents.executeJavaScript(
        `(() => {
          const setup = document.querySelector('.generatedWalletSetup')
          if (!setup) return null
          const viewport = setup.querySelector('.addAccountItemOption')
          const frames = [...setup.querySelectorAll('.generatedWalletFrame')]
          if (frames.length === 0) return null
          const activeFrames = frames.filter((frame) => frame.getAttribute('aria-hidden') === 'false')
          // Password setup precedes secret generation, so every secret frame is
          // intentionally inactive in that state.
          if (activeFrames.length === 0) return null
          return {
            scrollLeft: viewport?.scrollLeft ?? -1,
            active: activeFrames.length,
            renderedInactive: frames.filter(
              (frame) => frame.getAttribute('aria-hidden') === 'true' && frame.getClientRects().length > 0
            ).length
          }
        })()`,
        true
      )
      if (state && (state.scrollLeft !== 0 || state.active !== 1 || state.renderedInactive !== 0)) {
        throw new Error(`Generated-wallet viewport is unstable: ${JSON.stringify(state)}`)
      }
    }
    await assertGeneratedViewport()
    await new Promise((resolve) => setTimeout(resolve, 900))
    await assertGeneratedViewport()
    await assertApprovalPresentation(window, scenario)
    const initialFocus = scenario.expectedInitialFocus
      ? await window.webContents.executeJavaScript(
          `document.activeElement?.getAttribute('aria-label') || document.activeElement?.innerText`
        )
      : undefined
    const controlLayout = await checkControlLayout(window.webContents)
    const consistency = await checkConsistency(
      window.webContents,
      stateByWebContents.get(window.webContents.id)
    )

    // Qualification interactions move the pointer; restore the requested hover evidence.
    if (scenario.action?.type === 'hoverText') {
      await hoverText(window.webContents, scenario.action.text)
      await new Promise((resolve) => setTimeout(resolve, 200))
    }

    const audit = await window.webContents.executeJavaScript(
      `(${auditPage.toString()})(${JSON.stringify({
        compactExceptions: COMPACT_TARGET_EXCEPTIONS,
        expectedInitialFocus: scenario.expectedInitialFocus,
        expectedViewport: { width: scenario.logicalWidth, height: scenario.logicalHeight },
        initialFocus,
        layoutExpectations: scenario.layoutExpectations,
        requiredControls: scenario.requiredControls,
        requiredText: scenario.requiredText
      })})`,
      true
    )
    const errors = rendererErrors.get(window.webContents.id) || []
    if (errors.length) {
      audit.violations.push({ kind: 'renderer-error', detail: errors.join(' | ').slice(0, 1000) })
    }

    let screenshot
    if (captureAll || audit.violations.length) {
      if (captureAll) {
        if (scenario.captureScroll === 'interaction' && scenario.expectedInitialFocus) {
          // The focus audit moves focus to test keyboard controls. Restore the
          // already-verified entry focus without changing its scroll position.
          await window.webContents.executeJavaScript(
            `(() => {
              const target = [...document.querySelectorAll('[aria-label]')].find(
                (element) => element.getAttribute('aria-label') === ${JSON.stringify(scenario.expectedInitialFocus)}
              )
              target?.focus({ preventScroll: true })
            })()`,
            true
          )
        }
        await window.webContents.executeJavaScript(
          `if (!${JSON.stringify(scenario.captureScroll === 'interaction')}) {
          if (!${JSON.stringify(scenario.ready === '.receivePanel')}) {
            document.querySelector('.receivePanel')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
          }
          for (const element of [document.scrollingElement, ...document.querySelectorAll('*')]) {
            if (element) {
              element.scrollTop = 0
              element.scrollLeft = 0
            }
          }
          }`,
          true
        )
        if (scenario.captureScroll === 'bottom') {
          await window.webContents.executeJavaScript(
            `(() => {
              const element = document.querySelector(${JSON.stringify(scenario.captureScrollSelector)})
              if (!element) throw new Error('Capture scroll target was not found')
              element.scrollTop = element.scrollHeight
            })()`,
            true
          )
        } else if (scenario.captureScroll === 'target') {
          await window.webContents.executeJavaScript(
            `(() => {
              const element = document.querySelector(${JSON.stringify(scenario.captureScrollSelector)})
              if (!element) throw new Error('Capture scroll target was not found')
              element.scrollIntoView({ block: 'start', inline: 'nearest' })
              const offset = ${JSON.stringify(scenario.captureScrollOffset || 0)}
              const scroll = element.closest('.dashMainScroll') || document.scrollingElement
              if (scroll && offset) scroll.scrollTop += offset
            })()`,
            true
          )
        }
        if (scenario.action?.type === 'hoverText') {
          await hoverText(window.webContents, scenario.action.text)
          await new Promise((resolve) => setTimeout(resolve, 200))
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
        window.webContents.invalidate()
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      screenshot = path.join(screenshotRoot, `${scenario.id}.png`)
      const image = await window.capturePage(undefined, { stayAwake: true })
      fs.writeFileSync(screenshot, image.toPNG(), { mode: 0o600 })
    }
    return {
      ...scenario,
      audit,
      screenshot,
      consistency,
      interaction:
        reconnectInteractions.get(window.webContents.id) ||
        metadataInteractions.get(window.webContents.id) ||
        approvalInteractions.get(window.webContents.id) ||
        controlLayout
    }
  } catch (error) {
    const errors = rendererErrors.get(window.webContents.id) || []
    throw new Error(`${scenario.id}: ${error.message}${errors.length ? `; ${errors.join(' | ')}` : ''}`)
  } finally {
    stateByWebContents.delete(window.webContents.id)
    scenarioByWebContents.delete(window.webContents.id)
    rendererErrors.delete(window.webContents.id)
    reconnectCalls.delete(window.webContents.id)
    reconnectInteractions.delete(window.webContents.id)
    metadataInteractions.delete(window.webContents.id)
    approvalInteractions.delete(window.webContents.id)
    window.destroy()
  }
}

const main = async () => {
  if (!runRoot || runRoot === path.parse(runRoot).root) fail('missing disposable run root')
  for (const directory of [runRoot, path.dirname(reportPath), screenshotRoot])
    assertPrivateDirectory(directory)
  if (!fs.existsSync(preload)) throw new Error('bundle/bridge.js is missing; run npm run bundle first')

  app.setPath('userData', path.join(runRoot, 'profile'))
  app.setPath('temp', path.join(runRoot, 'tmp'))
  installIsolation()

  // Mirror the production ResizeObserver update for the gas module. Fixed
  // fixture heights otherwise leave obsolete narrow-layout space or clip details.
  ipcMain.on('tray:action', (event, action, id, update) => {
    if (action !== 'updateAccountModule' || id !== 'chains' || !Number.isFinite(update?.height)) return
    const state = stateByWebContents.get(event.sender.id)
    const module = state?.panel?.account?.modules?.chains
    if (!module || module.height === update.height) return
    module.height = update.height
    event.sender.send(
      'main:action',
      'stateSync',
      JSON.stringify([
        {
          name: 'qualification-gas-module-size',
          count: 1,
          deferred: false,
          updates: [{ path: 'panel.account.modules.chains.height', value: update.height }]
        }
      ])
    )
  })

  ipcMain.on('nav:update', (event, windowId, crumb, navigate = true) => {
    const scenario = scenarioByWebContents.get(event.sender.id)
    const state = stateByWebContents.get(event.sender.id)
    if (scenario?.renderer !== 'tray' || windowId !== 'panel' || !crumb?.data) return
    const nav = state?.windows?.panel?.nav
    if (!nav?.[0]) throw new Error('Qualification request navigation is unavailable')
    const next = {
      view: nav[0].view || crumb.view,
      data: Object.keys(crumb.data).length === 0 ? {} : { ...nav[0].data, ...crumb.data }
    }
    if (JSON.stringify(nav[0]) !== JSON.stringify(next)) {
      if (navigate) nav.unshift(next)
      else nav[0] = next
    }
    event.sender.send(
      'main:action',
      'stateSync',
      JSON.stringify([
        {
          name: 'qualification-request-navigation',
          count: 1,
          deferred: false,
          updates: [{ path: 'windows.panel.nav', value: nav }]
        }
      ])
    )
  })

  ipcMain.on('main:rpc', (event, idWire, methodWire, ...argWires) => {
    const id = parseWireValue(idWire)
    const method = parseWireValue(methodWire)
    const args = argWires.map(parseWireValue)
    const scenario = scenarioByWebContents.get(event.sender.id)
    if (scenario?.approvalPresentationCheck && method === 'refreshTokenApprovals') {
      const interaction = approvalInteractions.get(event.sender.id) || { refreshes: 0 }
      interaction.refreshes += 1
      approvalInteractions.set(event.sender.id, interaction)
    }
    if (method === 'reloadSigner' && scenario?.state === 'signer-trezor-reconnect') {
      const calls = reconnectCalls.get(event.sender.id)
      const state = stateByWebContents.get(event.sender.id)
      if (!calls || args.length !== 1 || !state.main.signers[args[0]])
        throw new Error('Invalid reconnect fixture request')
      calls.push({ id, signerId: args[0] })
      if (scenario.variant === 'error')
        event.sender.send('main:rpc', id, JSON.stringify('Fixture reconnect failed'))
      else if (scenario.variant === 'settled') event.sender.send('main:rpc', id, null)
      return
    }
    if (method === 'getState' && scenario?.initialStateError && !initialStateFailures.has(event.sender)) {
      initialStateFailures.add(event.sender)
      event.sender.send('main:rpc', id, JSON.stringify('Qualification state read failed'))
      return
    }
    if (scenario?.deferRpcs?.includes(method)) return
    const error = scenario?.rpcErrors?.[method]
    if (error) {
      event.sender.send('main:rpc', id, JSON.stringify(error))
      return
    }
    const reply = scenario ? rpcReplyFor(scenario, method) : undefined
    if (method !== 'getState' && reply === undefined) {
      event.sender.send('main:rpc', id, JSON.stringify(`Qualification harness does not provide ${method}`))
      return
    }
    if (method === 'updateRequest') applyApprovalAmountUpdate(event, scenario, args)
    const result = method === 'getState' ? stateByWebContents.get(event.sender.id) : reply
    event.sender.send('main:rpc', id, null, JSON.stringify(result))
  })
  ipcMain.handle('profile:inspectBackup', (event) => {
    const scenario = scenarioByWebContents.get(event.sender.id)
    const reply = scenario ? invokeReplyFor(scenario, 'profile:inspectBackup') : undefined
    if (reply === undefined) throw new Error('Qualification harness does not provide profile:inspectBackup')
    return reply
  })
  ipcMain.handle('inspector:inspect', (event, ...args) => {
    const scenario = scenarioByWebContents.get(event.sender.id)
    const reply = scenario ? invokeReplyFor(scenario, 'inspector:inspect', args) : undefined
    if (reply === undefined) throw new Error('Qualification harness does not provide inspector:inspect')
    return reply
  })
  ipcMain.handle('tray:writeClipboard', (event, value) => {
    const scenario = scenarioByWebContents.get(event.sender.id)
    if (!scenario?.approvalPresentationCheck || value?.secret !== false || typeof value.value !== 'string') {
      throw new Error('Qualification clipboard request is unavailable')
    }
    const interaction = approvalInteractions.get(event.sender.id)
    if (!interaction) throw new Error('Qualification approval interaction is unavailable')
    interaction.copied = value.value
    return { success: true }
  })
  for (const channel of QUALIFICATION_INVOKE_CHANNELS) {
    ipcMain.handle(channel, (event, ...args) => {
      const scenario = scenarioByWebContents.get(event.sender.id)
      const cacheOnlyCatalog = channel === 'yearn:getCatalog' && args[0]?.cacheOnly === true
      if (scenario?.deferInvokes?.includes(channel) && !cacheOnlyCatalog) {
        return new Promise(() => {})
      }
      const reply = scenario ? invokeReplyFor(scenario, channel, args) : undefined
      if (reply === undefined) throw new Error(`Qualification harness does not provide ${channel}`)
      return reply
    })
  }

  const localFileProbe = await runLocalFileSelfTest()
  const isolationProbe = await runIsolationSelfTest()
  const scenarios = scenarioMatrix({ includeReview: captureAll || selectedScenarioIds.size > 0 })
  if (selectedScenarioIds.size) {
    const knownIds = new Set(scenarios.map((scenario) => scenario.id))
    const unknownIds = [...selectedScenarioIds].filter((id) => !knownIds.has(id))
    if (unknownIds.length) throw new Error(`Unknown UI qualification scenarios: ${unknownIds.join(', ')}`)
  }
  const selectedScenarios = selectedScenarioIds.size
    ? scenarios.filter((scenario) => selectedScenarioIds.has(scenario.id))
    : scenarios
  const results = []
  for (const scenario of selectedScenarios) results.push(await runScenario(scenario))

  const report = {
    covered: {
      renderers: ['tray', 'dash', 'onboard'],
      states: [
        'empty account tray',
        'control center dashboard',
        'selected account network and gas module',
        'site network-change consent review',
        'selected software account delegation',
        'custom-token management',
        'account-scoped connected-app guardrail editor',
        'guardrail source identity, confirmation, busy, and refused-save states',
        'contract source verification form, immutable evidence, public consent, result, and credential states',
        'confirmed managed-deployment verification handoff',
        'delegation revocation review',
        'ambiguous delegation revocation monitoring',
        'onboarding intro',
        'onboarding access'
      ],
      geometry: ['full shell', 'short shell', 'capped-width fallback', 'onboarding window'],
      scales: [1, 1.25, 1.5]
    },
    uncovered: [
      'Request, transaction, and account variants beyond the controlled fixtures remain outside this deterministic matrix.',
      'Live hardware transports, provider requests, and live network content are intentionally excluded.',
      'This harness qualifies renderer scaling; production window placement remains covered by shell-geometry tests.',
      "This host cannot provide Chromium's test sandbox; only trusted local bundles run, with application-level isolation self-tested."
    ],
    isolation: {
      ...isolation,
      chromiumSandbox: process.argv.includes('--no-sandbox') ? 'disabled-test-only' : 'enabled',
      localFileProbe,
      probe: isolationProbe
    },
    results,
    violations: results.reduce((total, result) => total + result.audit.violations.length, 0)
  }
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  process.exitCode = report.violations ? 1 : 0
}

app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
app.commandLine.appendSwitch('disable-default-apps')
app.commandLine.appendSwitch('disable-features', 'MediaRouter,OptimizationHints,Translate')
app.on('window-all-closed', () => {})

app
  .whenReady()
  .then(main)
  .catch((error) => {
    try {
      fs.writeFileSync(reportPath, `${JSON.stringify({ fatal: error.stack || error.message }, null, 2)}\n`, {
        mode: 0o600
      })
    } catch {}
    console.error(error.stack || error.message)
    process.exitCode = 1
  })
  .finally(() => app.exit(process.exitCode || 0))
