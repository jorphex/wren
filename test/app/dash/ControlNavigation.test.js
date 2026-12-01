import { ControlNavigation, primaryDashboardItems } from '../../../app/dash/ControlNavigation'
import link from '../../../resources/link'
import { act, fireEvent, render, screen } from '../../componentSetup'

jest.mock('../../../resources/link', () => ({ send: jest.fn(), invoke: jest.fn() }))

beforeEach(() => {
  link.send.mockReset()
  link.invoke.mockReset()
})

it('owns the stable Control destination order and replaces top-level routes', () => {
  render(<ControlNavigation current='chains' counts={{ accounts: 3, networks: 8, dapps: 12 }} replace />)

  expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(
    primaryDashboardItems.map((item) => item.title)
  )

  expect(primaryDashboardItems.map((item) => item.title)).toEqual([
    'Home',
    'Earn',
    'Accounts',
    'Networks',
    'Connected apps',
    'Settings'
  ])

  fireEvent.click(screen.getByRole('button', { name: 'Home' }))
  fireEvent.click(screen.getByRole('button', { name: 'Accounts' }))

  expect(link.send.mock.calls).toEqual([
    ['tray:action', 'navReplace', 'dash', []],
    ['tray:action', 'navReplace', 'dash', [{ view: 'accounts', data: {} }]]
  ])
})

it('keeps the selected destination stable and allows keyboard navigation', async () => {
  const { user } = render(<ControlNavigation current='overview' replace />)
  const home = screen.getByRole('button', { name: 'Home' })
  expect(home.getAttribute('aria-current')).toBe('page')
  await user.click(home)
  expect(link.send).not.toHaveBeenCalled()
  await user.tab()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Earn' }))
  await user.keyboard('{Enter}')
  expect(link.send).toHaveBeenCalledWith('tray:action', 'navReplace', 'dash', [{ view: 'earn', data: {} }])
})

it.each([false, true])(
  'with Yearn off, enables Earn only for a confirmed position (%s)',
  async (hasPosition) => {
    let completeCheck
    link.invoke.mockReturnValue(
      new Promise((resolve) => {
        completeCheck = resolve
      })
    )
    render(<ControlNavigation earnEnabled={false} earnPositionKey='selected-rpc' replace />)
    await act(async () => {
      completeCheck(hasPosition)
    })
    expect(screen.getByRole('button', { name: 'Earn' }).disabled).toBe(!hasPosition)
    expect(link.invoke).toHaveBeenCalledWith('yearn:hasPositions')
  }
)

it('enables Earn when a tracked share balance arrives without fetching positions again', async () => {
  let completeCheck
  link.invoke.mockReturnValue(
    new Promise((resolve) => {
      completeCheck = resolve
    })
  )
  const { rerender } = render(<ControlNavigation earnEnabled={false} earnPositionKey='same-account' />)
  await act(async () => {
    completeCheck(false)
  })
  expect(screen.getByRole('button', { name: 'Earn' }).disabled).toBe(true)

  rerender(<ControlNavigation earnEnabled={false} earnAvailable />)
  expect(screen.getByRole('button', { name: 'Earn' }).disabled).toBe(false)
  expect(link.invoke.mock.calls).toEqual([['yearn:hasPositions']])
})
