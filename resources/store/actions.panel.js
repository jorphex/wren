// Panel view actions

const { transitionNotification } = require('./notifications')

let trayInitial = true

module.exports = {
  updateAccountModule: (u, id, update) => {
    u('panel.account.modules', id, (module = {}) => {
      return Object.assign(module, update)
    })
  },
  stateSync: (u, _actions) => {
    try {
      const actions = JSON.parse(_actions)
      actions.forEach((action) => {
        action.updates.forEach((update) => {
          u(update.path, () => update.value)
        })
      })
    } catch (e) {
      console.error('State Syncing Error', e)
    }
  },
  notify: (u, type = '', data = {}, options = {}) => {
    u('view', (view) => transitionNotification(view, type, data, options))
  },
  updateBadge: (u, type, version) => u('view.badge', () => ({ type, version })),
  setPanelView: (u, view) => u('panel.view', () => view),
  trayOpen: (u, open) => {
    u('tray.open', () => open)
    if (open && trayInitial) {
      trayInitial = false
      setTimeout(() => {
        u('tray.initial', () => false)
      }, 30)
    }
  },
  setSignerView: (u, view) => {
    u('selected.showAccounts', () => false)
    u('selected.view', () => view)
  },
  toggleShowAccounts: (u, show) =>
    u('selected.showAccounts', (current) => (typeof show === 'boolean' ? show : !current)),
  toggleHideBalances: (u) => u('selected.hideBalances', (_) => !_),
  initialScrollPos: (u, pos) => u('selected.position.scrollTop', () => pos)
}
