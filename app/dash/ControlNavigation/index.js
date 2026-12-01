import React from 'react'

import Icon from '../../../resources/Components/Icon'
import link from '../../../resources/link'

export const primaryDashboardItems = [
  {
    title: 'Home',
    description: 'Control center home.',
    icon: 'overview'
  },
  {
    view: 'earn',
    title: 'Earn',
    description: 'Review selected Yearn vaults by network.',
    icon: 'earn'
  },
  {
    view: 'accounts',
    title: 'Accounts',
    description: 'Manage signing and watch-only accounts.',
    icon: 'accounts',
    count: 'accounts'
  },
  {
    view: 'chains',
    title: 'Networks',
    description: 'Configure networks and RPC connections.',
    icon: 'network',
    count: 'networks'
  },
  {
    view: 'dapps',
    title: 'Connected apps',
    description: 'Review active and recent apps, account access, and default networks.',
    icon: 'sync',
    count: 'dapps'
  },
  {
    view: 'settings',
    title: 'Settings',
    description: 'Adjust desktop behavior, shortcuts, and privacy.',
    icon: 'settings'
  }
]

export class ControlNavigation extends React.Component {
  state = { positionKey: '', canManagePositions: false }

  componentDidMount() {
    this.readEarnPositions()
  }

  componentDidUpdate(previous) {
    if (previous.earnPositionKey !== this.props.earnPositionKey) this.readEarnPositions()
  }

  componentWillUnmount() {
    this.positionRequest = null
  }

  async readEarnPositions() {
    const key = this.props.earnPositionKey
    if (!key) return
    const request = Symbol()
    this.positionRequest = request
    let canManagePositions = true
    try {
      canManagePositions = (await link.invoke('yearn:hasPositions')) !== false
    } catch {
      // An unavailable read cannot rule out an existing position.
    }
    if (this.positionRequest === request && this.props.earnPositionKey === key) {
      this.setState({ positionKey: key, canManagePositions })
    }
  }

  openDestination = (view) => {
    if ((view || 'overview') === this.props.current) return
    if (this.props.replace) {
      const crumbs = view ? [{ view, data: {} }] : []
      link.send('tray:action', 'navReplace', 'dash', crumbs)
    } else if (view) {
      link.send('tray:action', 'navDash', { view, data: {} })
    }
  }

  render() {
    return (
      <nav className='dashModules dashControlNavigation' aria-label='Control destinations'>
        {primaryDashboardItems.map((item) => {
          const current = (item.view || 'overview') === this.props.current
          const disabled =
            item.view === 'earn' &&
            !current &&
            this.props.earnEnabled === false &&
            !this.props.earnAvailable &&
            !(this.state.positionKey === this.props.earnPositionKey && this.state.canManagePositions)
          return (
            <button
              type='button'
              aria-current={current ? 'page' : undefined}
              aria-label={item.title}
              disabled={disabled}
              title={disabled ? 'Earn vault data is off' : undefined}
              className={`dashModule wrenControl ${current ? 'dashModuleCurrent' : 'wrenControlGhost'}`}
              key={item.view || item.title}
              onClick={() => this.openDestination(item.view)}
            >
              <span className='dashModuleIcon' aria-hidden='true'>
                <Icon name={item.icon} size={18} />
              </span>
              <span className='dashModuleCopy'>
                <strong className='dashModuleTitle'>{item.title}</strong>
              </span>
            </button>
          )
        })}
      </nav>
    )
  }
}

ControlNavigation.defaultProps = {
  counts: {},
  current: 'overview',
  replace: false
}

export default ControlNavigation
