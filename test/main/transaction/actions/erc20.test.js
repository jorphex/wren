import { erc20Interface } from '../../../../resources/contracts'
import { updateErc20ApprovalAmount } from '../../../../main/transaction/actions/erc20'

const spender = '0x2222222222222222222222222222222222222222'
const owner = '0x1111111111111111111111111111111111111111'
const token = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const data = () => ({
  amount: '0x1',
  decimals: 18,
  name: 'Token',
  symbol: 'TKN',
  spender: { address: spender, ens: '', type: 'external' },
  contract: { address: token, ens: '', type: 'contract' }
})
const request = () => ({
  type: 'transaction',
  data: { from: owner, to: token, data: erc20Interface.encodeFunctionData('approve', [spender, 1n]) },
  simulation: {
    status: 'succeeded',
    source: 'eth_simulateV1',
    allowance: { source: 'eth_call', owner, token, spender, requestedAmount: '1', currentAmount: '0' }
  },
  decodedData: { args: [{ value: spender }, { value: '1' }] }
})

it('leaves NFT and ambiguous approval arguments intact even with a stale ERC-20 action', () => {
  const actionData = data()
  const txRequest = request()
  const original = txRequest.data.data
  const effect = { type: 'approval', standard: 'erc721', token, owner, spender, tokenId: '1' }

  txRequest.simulation.effects = [effect]
  expect(updateErc20ApprovalAmount(txRequest, actionData, '42')).toBe(false)
  delete txRequest.simulation.allowance
  expect(updateErc20ApprovalAmount(txRequest, actionData, '42')).toBe(false)
  txRequest.simulation.effects = []
  expect(updateErc20ApprovalAmount(txRequest, actionData, '42')).toBe(false)
  expect(txRequest.data.data).toBe(original)
  expect(actionData.amount).toBe('0x1')
})

it.each(['42', (2n ** 256n - 1n).toString(10)])('encodes the exact approval amount %s', (amount) => {
  const actionData = data()
  const txRequest = request()

  expect(updateErc20ApprovalAmount(txRequest, actionData, amount)).toBe(true)

  const [encodedSpender, encodedAmount] = erc20Interface.decodeFunctionData('approve', txRequest.data.data)
  expect(encodedSpender.toLowerCase()).toBe(spender)
  expect(encodedAmount.toString()).toBe(amount)
  expect(actionData.amount).toBe(amount)
})

it.each(['', '-1', '1e2', (2n ** 256n).toString(10)])(
  'rejects invalid amount %p without partial mutation',
  (amount) => {
    const actionData = data()
    const txRequest = request()
    const original = JSON.parse(JSON.stringify({ actionData, txRequest }))

    expect(updateErc20ApprovalAmount(txRequest, actionData, amount)).toBe(false)
    expect({ actionData, txRequest }).toEqual(original)
  }
)
