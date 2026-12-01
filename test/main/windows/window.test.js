import { BrowserWindow, shell, WebContentsView } from 'electron'
import path from 'path'

import {
  createRendererView,
  createWindow,
  openContractVerificationResult,
  openExternal
} from '../../../main/windows/window'
import { openBlockExplorer } from '../../../main/windows/explorer'
import store from '../../../main/store'
import { cancelDisabledExternalRequests } from '../../../main/externalServices'

const createMockSession = () => ({
  fetch: jest.fn(),
  protocol: { handle: jest.fn() },
  webRequest: {
    onBeforeRequest: jest.fn(),
    onBeforeSendHeaders: jest.fn(),
    onCompleted: jest.fn(),
    onErrorOccurred: jest.fn()
  },
  on: jest.fn(),
  setBluetoothPairingHandler: jest.fn(),
  setDevicePermissionHandler: jest.fn(),
  setDisplayMediaRequestHandler: jest.fn(),
  setPermissionCheckHandler: jest.fn(),
  setPermissionRequestHandler: jest.fn()
})

const mockWindow = {
  on: jest.fn(),
  webContents: {
    on: jest.fn(),
    once: jest.fn(),
    session: createMockSession(),
    setWindowOpenHandler: jest.fn()
  }
}

const mockView = {
  setBackgroundColor: jest.fn(),
  webContents: {
    on: jest.fn(),
    session: createMockSession(),
    setWindowOpenHandler: jest.fn()
  }
}

const artworkRequest = (session, id, url, headers = {}) => {
  const [[, addRequestId]] = session.webRequest.onBeforeSendHeaders.mock.calls
  const reply = jest.fn()
  addRequestId({ id, url, requestHeaders: headers }, reply)
  const [[{ requestHeaders }]] = reply.mock.calls
  return new Request(url, { headers: requestHeaders })
}

jest.mock('electron', () => ({
  ipcMain: { on: jest.fn() },
  BrowserWindow: jest.fn(() => mockWindow),
  shell: { openExternal: jest.fn() },
  WebContentsView: jest.fn(() => mockView)
}))

jest.mock('../../../main/store', () => jest.fn())

const originalBundleLocation = process.env.BUNDLE_LOCATION

beforeEach(() => {
  mockWindow.webContents.session = createMockSession()
  mockView.webContents.session = createMockSession()
  mockView.webContents.on.mockClear()
})

beforeAll(() => {
  process.env.BUNDLE_LOCATION = '/tmp/frame-test-bundle'
})

afterAll(() => {
  if (originalBundleLocation === undefined) {
    delete process.env.BUNDLE_LOCATION
  } else {
    process.env.BUNDLE_LOCATION = originalBundleLocation
  }
})

describe('createWindow', () => {
  it('preserves square frameless windows on Linux', () => {
    createWindow('tray')

    const options = BrowserWindow.mock.calls[0][0]
    expect(options).toEqual(
      expect.objectContaining({
        backgroundColor: '#00000000',
        frame: false,
        transparent: true,
        webPreferences: expect.objectContaining({
          contextIsolation: true,
          additionalArguments: ['--frame-renderer-role=tray'],
          nodeIntegration: false,
          sandbox: true
        })
      })
    )

    if (process.platform === 'linux') {
      expect(options.roundedCorners).toBe(false)
    } else {
      expect(options).not.toHaveProperty('roundedCorners')
    }
  })

  it.each([
    ['dash', 'dash'],
    ['onboard', 'onboard'],
    ['tray', 'tray']
  ])('maps %s windows to the %s renderer role', (windowName, role) => {
    createWindow(windowName, undefined, { additionalArguments: ['--existing'] })

    expect(BrowserWindow.mock.calls[0][0].webPreferences.additionalArguments).toEqual([
      '--existing',
      `--frame-renderer-role=${role}`
    ])
  })

  it('rejects windows without an explicit renderer role', () => {
    expect(() => createWindow('unknown')).toThrow('has no renderer IPC role')
  })
})

describe('createRendererView', () => {
  it('routes validated artwork through a session fetch that can be cancelled by privacy settings', async () => {
    createRendererView('dash')
    const session = mockView.webContents.session
    const [[scheme, readArtwork]] = session.protocol.handle.mock.calls
    expect(scheme).toBe('wren-artwork')
    const accept = 'image/avif,image/webp,image/*,*/*;q=0.8'
    const request = artworkRequest(session, 1, 'wren-artwork://assets.coingecko.com/token.png?size=32', {
      Accept: accept,
      Cookie: 'fixture=1',
      Referer: 'https://internal.example'
    })
    const image = new Response('image')
    session.fetch.mockResolvedValue(image)

    store.mockReturnValueOnce({ enabled: true, choices: {} })
    expect(await readArtwork(request)).toBe(image)
    const [[url, options]] = session.fetch.mock.calls
    expect(url).toBe('https://assets.coingecko.com/token.png?size=32')
    expect(options.credentials).toBe('omit')
    expect(options.headers).toEqual({ accept })
    expect(options.signal.aborted).toBe(false)

    store.mockReturnValue({ enabled: false, choices: {} })
    try {
      cancelDisabledExternalRequests()
      expect(options.signal.aborted).toBe(true)
      expect((await readArtwork(request)).type).toBe('error')
    } finally {
      store.mockReset()
    }

    const wrongHost = artworkRequest(session, 2, 'wren-artwork://example.test/image.png')
    expect((await readArtwork(wrongHost)).type).toBe('error')
    expect((await readArtwork(new Request(request, { method: 'POST' }))).type).toBe('error')
    expect((await readArtwork(new Request(request.url))).type).toBe('error')
    expect(session.fetch).toHaveBeenCalledTimes(1)

    const callback = jest.fn()
    const [[, blockDirectArtwork]] = session.webRequest.onBeforeRequest.mock.calls
    blockDirectArtwork({ webContentsId: 1 }, callback)
    expect(callback).toHaveBeenCalledWith({ cancel: true })
  })

  it('cancels only the browser request that lost its image and clears finished requests', async () => {
    createRendererView('dash')
    const session = mockView.webContents.session
    const [[, readArtwork]] = session.protocol.handle.mock.calls
    const [[, cancelArtwork]] = session.webRequest.onErrorOccurred.mock.calls
    const [[, completeArtwork]] = session.webRequest.onCompleted.mock.calls
    const image = new Response('image')
    session.fetch.mockResolvedValue(image)

    const url = new URL(`https://assets.coingecko.com/${'é'.repeat(405)}.png`).href
    const source = url.replace('https:', 'wren-artwork:')
    const first = artworkRequest(session, 7, source)
    const second = artworkRequest(session, 8, source)
    expect(await readArtwork(first)).toBe(image)
    expect(await readArtwork(second)).toBe(image)
    const [[firstUrl, firstOptions], [secondUrl, secondOptions]] = session.fetch.mock.calls
    expect(firstUrl).toBe(url)
    expect(secondUrl).toBe(url)

    cancelArtwork({ id: 7 })
    expect(firstOptions.signal.aborted).toBe(true)
    expect(secondOptions.signal.aborted).toBe(false)
    expect((await readArtwork(first)).type).toBe('error')

    completeArtwork({ id: 8 })
    expect(secondOptions.signal.aborted).toBe(false)
    expect((await readArtwork(second)).type).toBe('error')
  })

  it('denies browser and device permissions for the dashboard', () => {
    createRendererView('dash')

    const session = mockView.webContents.session
    expect(session.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false)
    expect(session.setDevicePermissionHandler.mock.calls[0][0]()).toBe(false)

    const permissionCallback = jest.fn()
    session.setPermissionRequestHandler.mock.calls[0][0](null, 'media', permissionCallback)
    expect(permissionCallback).toHaveBeenCalledWith(false)

    const displayCallback = jest.fn()
    session.setDisplayMediaRequestHandler.mock.calls[0][0](null, displayCallback)
    expect(displayCallback).toHaveBeenCalledWith({})

    const pairingCallback = jest.fn()
    session.setBluetoothPairingHandler.mock.calls[0][0](null, pairingCallback)
    expect(pairingCallback).toHaveBeenCalledWith({ confirmed: false })
  })

  it.each([
    ['select-hid-device', []],
    ['select-usb-device', []],
    ['select-serial-port', ['']],
    ['select-bluetooth-device', ['']]
  ])('cancels %s selection', (eventName, expectedArguments) => {
    createRendererView('dash')
    const emitter =
      eventName === 'select-bluetooth-device' ? mockView.webContents : mockView.webContents.session
    const registration = emitter.on.mock.calls.find(([name]) => name === eventName)
    const event = { preventDefault: jest.fn() }
    const callback = jest.fn()

    if (eventName === 'select-serial-port') registration[1](event, [], null, callback)
    else registration[1](event, [], callback)

    expect(event.preventDefault).toHaveBeenCalled()
    expect(callback).toHaveBeenCalledWith(...expectedArguments)
  })
  it('creates a hardened dashboard view with the dashboard renderer role', () => {
    createRendererView('dash', { additionalArguments: ['--existing'] })

    expect(WebContentsView).toHaveBeenCalledWith({
      webPreferences: expect.objectContaining({
        additionalArguments: ['--existing', '--frame-renderer-role=dash'],
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.resolve('/tmp/frame-test-bundle', 'bridge.js'),
        sandbox: true,
        webviewTag: false
      })
    })
    expect(mockView.webContents.on).toHaveBeenCalledWith('will-navigate', expect.any(Function))
    expect(mockView.webContents.on).toHaveBeenCalledWith('will-attach-webview', expect.any(Function))
    expect(mockView.webContents.setWindowOpenHandler).toHaveBeenCalledWith(expect.any(Function))
  })

  it('rejects renderer views without an explicit role', () => {
    expect(() => createRendererView('unknown')).toThrow('has no renderer IPC role')
  })
})

describe('openExternal', () => {
  beforeEach(() => {
    shell.openExternal.mockClear()
  })

  it('allows Yearn vault pages without allowing lookalike hosts', () => {
    shell.openExternal.mockClear()

    openExternal('https://yearn.fi/vaults/1/0x696d02Db93291651ED510704c9b286841d506987')
    openExternal('https://yearn.fi.evil.example/vaults/1/0x696d02Db93291651ED510704c9b286841d506987')

    expect(shell.openExternal).toHaveBeenCalledTimes(1)
    expect(shell.openExternal).toHaveBeenCalledWith(
      'https://yearn.fi/vaults/1/0x696d02Db93291651ED510704c9b286841d506987'
    )
  })

  it('opens only the fork companion release path', () => {
    openExternal('https://github.com/jorphex/wren-companion/releases/tag/v0.12.1')
    openExternal('https://github.com/jorphex/wren-companion/security')
    openExternal('https://github.com/jorphex/wren-companion.evil.example/releases')

    expect(shell.openExternal).toHaveBeenCalledTimes(1)
    expect(shell.openExternal).toHaveBeenCalledWith(
      'https://github.com/jorphex/wren-companion/releases/tag/v0.12.1'
    )
  })

  it('opens fork update releases but rejects upstream and lookalike pages', () => {
    openExternal('https://github.com/jorphex/wren/releases/tag/v0.7.0-rc.1')
    openExternal('https://github.com/floating/frame/releases/tag/v0.7.0-rc.1')
    openExternal('https://github.com.evil.example/jorphex/wren/releases/tag/v0.7.0-rc.1')

    expect(shell.openExternal).toHaveBeenCalledTimes(1)
    expect(shell.openExternal).toHaveBeenCalledWith(
      'https://github.com/jorphex/wren/releases/tag/v0.7.0-rc.1'
    )
  })

  it('allows current community support links and rejects abandoned upstream channels', () => {
    openExternal('https://github.com/jorphex/wren/blob/main/LICENSE')
    openExternal('https://github.com/jorphex/wren/issues/new')
    openExternal('https://github.com/floating/frame/blob/master/LICENSE')
    openExternal('https://feedback.frame.sh')
    openExternal('https://discord.gg/UH7NGqY')

    expect(shell.openExternal.mock.calls).toEqual([
      ['https://github.com/jorphex/wren/blob/main/LICENSE'],
      ['https://github.com/jorphex/wren/issues/new']
    ])
  })

  it('allows official hardware shops without retaining legacy affiliate links', () => {
    openExternal('https://shop.ledger.com/')
    openExternal('https://shop.trezor.io/')
    openExternal('https://shop.ledger.com/pages/ledger-nano-x?r=1fb484cde64f')
    openExternal('https://shop.trezor.io/?offer_id=10&aff_id=3270')

    expect(shell.openExternal.mock.calls).toEqual([['https://shop.ledger.com/'], ['https://shop.trezor.io/']])
  })
})

describe('openContractVerificationResult', () => {
  beforeEach(() => {
    shell.openExternal.mockClear()
  })

  it('opens only the official host for the matching verification destination', () => {
    expect(
      openContractVerificationResult(
        'blockscout-forwarded',
        'https://eth.blockscout.com/address/0x0000000000000000000000000000000000000001'
      )
    ).toBe(true)
    expect(
      openContractVerificationResult(
        'routescan-forwarded',
        'https://eth.blockscout.com/address/0x0000000000000000000000000000000000000001'
      )
    ).toBe(false)
    expect(
      openContractVerificationResult(
        'blockscout-forwarded',
        'https://blockscout.com.evil.example/address/0x0000000000000000000000000000000000000001'
      )
    ).toBe(false)

    expect(shell.openExternal).toHaveBeenCalledTimes(1)
  })
})

describe('openBlockExplorer', () => {
  beforeEach(() => {
    shell.openExternal.mockClear()
    store.mockReset()
  })

  it('opens a configured HTTP(S) explorer path', () => {
    store.mockReturnValue('https://explorer.example/base/')

    openBlockExplorer({ id: 1, type: 'ethereum' }, '0x1234')

    expect(shell.openExternal).toHaveBeenCalledWith('https://explorer.example/base/tx/0x1234')
  })

  it.each([
    'file:///tmp/frame-wallet',
    'javascript:alert(1)',
    'https://user:password@explorer.example',
    'not a URL'
  ])('rejects an unsafe configured explorer URL: %s', (explorer) => {
    store.mockReturnValue(explorer)

    openBlockExplorer({ id: 1, type: 'ethereum' }, '0x1234')

    expect(shell.openExternal).not.toHaveBeenCalled()
  })
})

it('recovers tray renderer failure with bounded reloads and cancels recovery on window close', () => {
  jest.useFakeTimers()
  mockWindow.isDestroyed = jest.fn(() => false)
  mockWindow.on = jest.fn()
  mockWindow.webContents.isDestroyed = jest.fn(() => false)
  mockWindow.webContents.reload = jest.fn()
  mockWindow.webContents.on.mockClear()
  createWindow('tray')
  const event = (name) => mockWindow.webContents.on.mock.calls.find(([eventName]) => eventName === name)?.[1]
  try {
    expect(event('render-process-gone')).toEqual(expect.any(Function))
    event('render-process-gone')({}, { reason: 'crashed' })
    jest.advanceTimersByTime(1000)
    expect(mockWindow.webContents.reload).toHaveBeenCalledTimes(1)
    event('render-process-gone')({}, { reason: 'crashed' })
    jest.advanceTimersByTime(1000)
    event('render-process-gone')({}, { reason: 'crashed' })
    jest.advanceTimersByTime(1000)
    expect(mockWindow.webContents.reload).toHaveBeenCalledTimes(2)
    jest.advanceTimersByTime(60000)
    event('render-process-gone')({}, { reason: 'crashed' })
    mockWindow.on.mock.calls.find(([name]) => name === 'closed')[1]()
    jest.advanceTimersByTime(1000)
    expect(mockWindow.webContents.reload).toHaveBeenCalledTimes(2)
  } finally {
    jest.useRealTimers()
  }
})
