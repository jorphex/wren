/** @jest-environment jsdom */

import Restore from 'react-restore'

import { NativeControls } from '../../../resources/Native'
import link from '../../../resources/link'
import { render, screen } from '../../componentSetup'

jest.mock('../../../resources/link', () => ({ send: jest.fn() }))

const renderControls = (platform) => {
  const store = Restore.create({ platform }, {})

  class TestNativeControls extends NativeControls {
    constructor(props) {
      super(props, { store })
      this.store = store
    }
  }

  return render(<TestNativeControls />)
}

it.each(['linux', 'win32'])(
  'exposes named window controls and preserves IPC events on %s',
  async (platform) => {
    const { user } = renderControls(platform)

    await user.click(screen.getByRole('button', { name: 'Minimize window' }))
    await user.click(screen.getByRole('button', { name: 'Maximize window' }))
    await user.click(screen.getByRole('button', { name: 'Close window' }))

    expect(link.send.mock.calls).toEqual([['frame:min'], ['frame:max'], ['frame:close']])
  }
)

it('leaves macOS window chrome to the native traffic-light controls', () => {
  renderControls('darwin')

  expect(screen.queryAllByRole('button')).toHaveLength(0)
  expect(document.querySelector('.macGrab')).toBeTruthy()
  expect(document.querySelector('.macControls')).toBeTruthy()
})
