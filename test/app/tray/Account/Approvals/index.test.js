import { Approvals } from '../../../../../app/tray/Account/Approvals'
import link from '../../../../../resources/link'
import { act, fireEvent, render, screen, within } from '../../../../componentSetup'

jest.mock('../../../../../resources/link', () => ({ invoke: jest.fn(), rpc: jest.fn(), send: jest.fn() }))

const account = '0x1111111111111111111111111111111111111111'
const token = '0x2222222222222222222222222222222222222222'
const spender = '0x3333333333333333333333333333333333333333'
const approval = { account, token, spender, chainId: 1, status: 'current', amount: '1' }
const entries = [
  { ...approval, id: 'token', kind: 'nft-token', tokenId: '42' },
  { ...approval, id: 'operator', kind: 'nft-operator' }
]

class ApprovalsHarness extends Approvals {
  store(...path) {
    const key = path.join('.')
    if (key === 'main.networks.ethereum') return { 1: { id: 1, name: 'Ethereum', on: true } }
    if (key === 'main.networks.ethereum.1.name') return 'Ethereum'
    if (key === `main.accounts.${account}`) return { signer: 'test' }
    if (key === 'main.signers.test.type') return this.props.watch ? 'watch' : 'seed'
    if (key === 'selected.hideBalances') return this.props.hidden
  }
}

beforeEach(() => {
  link.invoke.mockReset()
  link.send.mockReset()
  link.rpc.mockReset().mockImplementation((method, ...args) => {
    const done = args.pop()
    if (method === 'revokeTokenApproval') done(null, { account, handlerId: 'review' })
    else done(null, entries)
  })
})

it('labels NFT token and operator authority and opens the ordinary transaction review', async () => {
  render(<ApprovalsHarness account={account} />)

  const [single, operator] = await screen.findAllByRole('listitem')
  expect(within(single).getByText('42')).toBeTruthy()
  expect(within(single).getByText('Current permission')).toBeTruthy()
  expect(within(operator).getByRole('button', { name: 'Copy operator address' })).toBeTruthy()

  fireEvent.click(within(operator).getByRole('button', { name: 'Revoke NFT operator approval' }))
  await screen.findByRole('button', { name: 'Revoke NFT operator approval' })
  expect(link.rpc).toHaveBeenCalledWith('revokeTokenApproval', account, 'operator', expect.any(Function))
  expect(link.send).toHaveBeenCalledWith('nav:forward', 'panel', {
    view: 'requestView',
    data: { accountId: account, requestId: 'review', step: 'confirm' }
  })
})

it('shows bounded partial searches and refreshes current permissions for a watch-only account', async () => {
  let complete
  link.invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve
      })
  )
  render(<ApprovalsHarness account={account} watch />)

  expect((await screen.findByRole('button', { name: 'Revoke NFT token approval' })).disabled).toBe(true)
  fireEvent.click(screen.getByText('Find older approvals'))
  fireEvent.change(screen.getByLabelText('Token or NFT contract (optional)'), { target: { value: token } })
  fireEvent.change(screen.getByLabelText('End at block (optional)'), { target: { value: '1500' } })
  fireEvent.click(screen.getByRole('button', { name: 'Scan blocks' }))
  expect(screen.getByText('Scanning up to 1,000 finalized blocks…')).toBeTruthy()
  expect(link.invoke).toHaveBeenCalledWith('approvals:history', { account, chainId: 1, token, before: 1501 })
  const before = link.rpc.mock.calls.length
  await act(async () => complete({ status: 'partial', from: 501, to: 1500, blocks: 1000, matches: 2 }))
  expect(screen.getByText(/Blocks 501–1,500.*Partial results/)).toBeTruthy()
  expect(link.rpc.mock.calls.slice(before).map(([method]) => method)).toEqual([
    'getTokenApprovals',
    'refreshTokenApprovals'
  ])
  fireEvent.click(screen.getByRole('button', { name: 'Scan older blocks' }))
  expect(link.invoke).toHaveBeenLastCalledWith('approvals:history', {
    account,
    chainId: 1,
    token,
    before: 501
  })
  await act(async () => complete({ status: 'unavailable' }))
  fireEvent.click(screen.getByRole('button', { name: 'Retry scan' }))
  expect(link.invoke).toHaveBeenLastCalledWith('approvals:history', {
    account,
    chainId: 1,
    token,
    before: 501
  })
})

it('searches approvals across contracts when the contract field is empty', async () => {
  link.invoke.mockResolvedValue({ status: 'complete', from: 1481, to: 1500, blocks: 20, matches: 2 })
  render(<ApprovalsHarness account={account} />)

  fireEvent.click(screen.getByText('Find older approvals'))
  fireEvent.click(screen.getByRole('button', { name: 'Scan recent blocks' }))
  expect(link.invoke).toHaveBeenCalledWith('approvals:history', { account, chainId: 1 })
  expect(await screen.findByText('Blocks 1,481–1,500. 2 approval events.')).toBeTruthy()
})
