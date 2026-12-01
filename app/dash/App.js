import React from 'react'
import Restore from 'react-restore'
import { ExternalServicesProvider } from '../../resources/Components/ExternalServicesContext'

import Command from './Command'
import Main from './Main'
import Accounts from './Accounts'
import Signer from './Signer'
import Chains from './Chains'
import Notify from './Notify'
import Tokens from './Tokens'
import Settings from './Settings'
import Earn from './Earn'
import Send from './Send'
import AddressBook from './AddressBook'
import Dapps from './Dapps'
import Inspector from './Inspector'
import Contracts from './Contracts'
import ControlNavigation from './ControlNavigation'
import link from '../../resources/link'
import { MAX_TIMER_DELAY, selectConnectedAppSummary } from '../../resources/domain/connectedApps'
import { requestDashNavigation } from './navigationGuard'
import { externalServiceEnabled } from '../../resources/domain/externalServices'
import { YEARN_CHAIN_IDS, yearnWorkflowNeedsAttention } from '../../resources/domain/yearn/availability'
import { isYearnShareToken } from '../../main/yearn/catalog'

export class Dash extends React.Component {
  constructor(props, context) {
    super(props, context)
    this.input = React.createRef()
    this.state = {
      showAddAccounts: false,
      selected: 'home'
    }
    this.onKeyDown = this.onKeyDown.bind(this)
  }

  componentDidMount() {
    document.addEventListener('keydown', this.onKeyDown)
    this.scheduleControlCountExpiry()
  }

  componentDidUpdate() {
    this.scheduleControlCountExpiry()
  }

  componentWillUnmount() {
    document.removeEventListener('keydown', this.onKeyDown)
    clearTimeout(this.controlCountExpiryTimer)
    this.controlCountExpiryDeadline = undefined
  }

  connectedAppSummary(now = Date.now()) {
    return selectConnectedAppSummary({
      networks: this.store('main.networks.ethereum') || {},
      origins: this.store('main.origins') || {},
      permissions: this.store('main.permissions') || {},
      now
    })
  }

  scheduleControlCountExpiry() {
    const now = Date.now()
    const { nextExpiry } = this.connectedAppSummary(now)
    if (nextExpiry === this.controlCountExpiryDeadline) return

    clearTimeout(this.controlCountExpiryTimer)
    this.controlCountExpiryDeadline = nextExpiry
    if (nextExpiry !== undefined) {
      const delay = Math.max(1, Math.min(nextExpiry - now, MAX_TIMER_DELAY))
      this.controlCountExpiryTimer = setTimeout(() => {
        this.controlCountExpiryDeadline = undefined
        this.setState((state) => ({ controlCountTick: (state?.controlCountTick || 0) + 1 }))
      }, delay)
    }
  }

  controlCounts(now = Date.now()) {
    const allNetworks = Object.values(this.store('main.networks') || {}).flatMap((networks) =>
      Object.values(networks)
    )

    return {
      accounts: Object.keys(this.store('main.accounts') || {}).length,
      networks: allNetworks.filter((network) => network?.on).length,
      dapps: this.connectedAppSummary(now).count
    }
  }

  onKeyDown(event) {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    const hardwarePrompt = this.store('windows.dash.hardwarePrompt')
    if (hardwarePrompt?.signerId) {
      if (hardwarePrompt.dismissible) link.send('dash:dismissHardwarePrompt', hardwarePrompt.signerId)
      return
    }
    const nav = this.store('windows.dash.nav') || []
    if (nav.length) {
      requestDashNavigation('back', () => link.send('tray:action', 'backDash'))
    } else {
      requestDashNavigation('close', () => link.send('tray:action', 'closeDash'))
    }
  }

  renderPanel(view, data, hardwarePrompt) {
    if (view === 'accounts') return <Accounts data={data} />
    if (view === 'earn') {
      const enabled = externalServiceEnabled(this.store('main.externalServices'), 'earn')
      return <Earn key={String(enabled)} data={data} />
    }
    if (view === 'addressBook') return <AddressBook data={data} />
    if (view === 'dapps') return <Dapps data={data} />
    if (view === 'inspector') return <Inspector />
    if (['contracts', 'deployment', 'contractVerification'].includes(view)) {
      const initialMode = view === 'contractVerification' || data?.mode === 'verify' ? 'verify' : 'deploy'
      return (
        <Contracts
          initialMode={initialMode}
          data={data}
          accounts={this.store('main.accounts') || {}}
          signers={this.store('main.signers') || {}}
          currentAccount={this.store('selected.current') || ''}
          networks={this.store('main.networks.ethereum') || {}}
          networksMeta={this.store('main.networksMeta.ethereum') || {}}
        />
      )
    }
    if (view === 'expandedSigner' && data.signer) {
      const signerId = data.signer
      const signer = this.store('main.signers', signerId)

      return (
        <Signer
          key={signerId}
          authenticationOwnedByPrompt={hardwarePrompt?.signerId === signerId}
          expanded={true}
          {...signer}
        />
      )
    }
    if (view === 'chains') return <Chains data={data} />
    if (view === 'tokens') return <Tokens data={data} />
    if (view === 'settings') return <Settings data={data} />
    if (view === 'notify') return <Notify data={data} />
    if (view === 'send') return <Send />
    return <Main />
  }

  render() {
    const nav = this.store('windows.dash.nav')
    const notification =
      nav[0]?.view === 'notify' && nav[0].data?.notify === 'confirmRemoveChain' ? nav[0] : undefined
    const panelNav = notification ? nav.slice(1) : nav
    const { view, data } = panelNav[0] || { view: 'default', data: {} }
    const hardwarePrompt = this.store('windows.dash.hardwarePrompt')
    const promptSigner = hardwarePrompt?.signerId
      ? this.store('main.signers', hardwarePrompt.signerId)
      : undefined
    const topLevelControlView =
      !view ||
      view === 'default' ||
      (['accounts', 'earn', 'chains', 'dapps', 'settings'].includes(view) &&
        (!data || Object.keys(data).length === 0))
    const controlCounts = this.controlCounts()
    const controlCurrent = view === 'default' || !view ? 'overview' : view
    const externalServices = this.store('main.externalServices')
    const earnEnabled = externalServiceEnabled(externalServices, 'earn')
    const earnAccount =
      !earnEnabled && this.store('windows.dash.showing')
        ? (this.store('selected.current') || '').toLowerCase()
        : ''
    const earnNetworks = earnAccount
      ? YEARN_CHAIN_IDS.map((chainId) => {
          const network = this.store('main.networks.ethereum', chainId)
          return [
            network?.on,
            network?.connection?.endpoints.map(({ on, connected, current, custom }) => [
              on,
              connected,
              current,
              custom
            ])
          ]
        })
      : []
    const earnWork =
      earnAccount &&
      Object.values(this.store('main.yearn.workflows') || {}).some(
        (workflow) =>
          YEARN_CHAIN_IDS.includes(workflow.chainId) &&
          workflow.account.toLowerCase() === earnAccount &&
          yearnWorkflowNeedsAttention(workflow)
      )
    const earnShares =
      earnAccount &&
      (this.store('main.balances', earnAccount) || []).some(
        ({ chainId, address, balance }) => isYearnShareToken(chainId, address) && Number(balance) > 0
      )
    const needsEarnPositionCheck = earnAccount && !earnShares && !earnWork && controlCurrent !== 'earn'
    const earnPositionKey = needsEarnPositionCheck
      ? JSON.stringify([
          earnAccount,
          earnNetworks,
          YEARN_CHAIN_IDS.map(
            (chainId) =>
              (this.store('main.accountActivityCursors', chainId, 'incomingTokens') || []).findLast(
                ({ account, token }) => account === earnAccount && isYearnShareToken(chainId, token)
              )?.blockHash
          )
        ])
      : ''

    return (
      <ExternalServicesProvider
        settings={externalServices}
        artworkRevision={this.store('view.artworkRevision')}
      >
        <div className='dash'>
          <Command navigation={panelNav} />
          <div className='dashMain'>
            <div className='dashMainOverlay' />
            <div className='dashMainScroll'>
              {topLevelControlView ? (
                <div className='dashControlShell'>
                  <ControlNavigation
                    counts={controlCounts}
                    current={controlCurrent}
                    earnEnabled={earnEnabled}
                    earnPositionKey={earnPositionKey}
                    earnAvailable={Boolean(earnWork || earnShares)}
                    replace
                  />
                  <div className='dashControlContent'>{this.renderPanel(view, data, hardwarePrompt)}</div>
                </div>
              ) : (
                this.renderPanel(view, data, hardwarePrompt)
              )}
            </div>
          </div>
          {notification ? <Notify data={notification.data} /> : null}
          {promptSigner ? (
            <Signer
              key={`hardware-prompt-${promptSigner.id}`}
              promptOnly
              promptDismissible={hardwarePrompt.dismissible}
              {...promptSigner}
            />
          ) : null}
        </div>
      </ExternalServicesProvider>
    )
  }
}

export default Restore.connect(Dash)
