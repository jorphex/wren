import { EvmPayoutRoutingCodec, NoteStatus, type Note } from '@0xbow/privacy-pools-v2-sdk'
import { Interface, parseEther } from 'ethers'
import { yieldRoutes } from '../../../main/privacyPools/deployments'
import { createPoolOperations } from '../../../main/privacyPools/operations'
import type { PoolSession } from '../../../main/privacyPools/session'

it('rejects a fee-inclusive quote when the final signed debit exceeds the entered amount', async () => {
  const owner = `0x${'11'.repeat(20)}` as const
  const recipient = `0x${'22'.repeat(20)}` as const
  const budget = parseEther('1')
  const asset = yieldRoutes[1].ETH.share
  const codec = new EvmPayoutRoutingCodec()
  const abi = new Interface([
    'function convertToShares(uint256) view returns (uint256)',
    'function assets(address) view returns (bool,uint256,uint256,uint256)'
  ])
  const read = async (_method: string, params: unknown[]) => {
    const tx = abi.parseTransaction(params[0] as { data: string })
    if (tx?.name === 'convertToShares') return abi.encodeFunctionResult(tx.name, [tx.args[0]])
    if (tx?.name === 'assets') return abi.encodeFunctionResult(tx.name, [true, 0n, 0n, 0n])
    throw new Error('Unexpected RPC call')
  }
  const feeEstimate = jest.fn(async () => ({
    amountReceived: budget.toString(),
    amountSent: (budget + 10n).toString(),
    feeAmount: '10'
  }))
  const quote = jest.fn(async (_route: unknown, params: { amount: string }) => {
    const fee = quote.mock.calls.length === 1 ? 12n : 14n
    const amounts = {
      amountReceived: params.amount,
      amountSent: (BigInt(params.amount) + fee).toString(),
      feeAmount: fee.toString()
    }
    return {
      ...amounts,
      feeCommitment: {
        ...amounts,
        asset,
        recipient,
        expiration: Date.now() + 60_000,
        extraGas: false,
        data: codec.encode({ recipient, feeRecipient: owner, feeAmount: fee, nativeGas: 0n })
      }
    }
  })
  const relayWithdrawal = jest.fn()
  const submit = jest.fn()
  const operation = createPoolOperations(
    1,
    owner,
    {
      rpc: {},
      artifacts: {
        getWasm: jest.fn(),
        getProvingKey: jest.fn(),
        getVerificationKey: jest.fn()
      },
      httpClient: { post: feeEstimate },
      relayer: { getWithdrawalQuote: quote, relayWithdrawal }
    } as unknown as PoolSession,
    read,
    submit
  )
  const note = {
    tokenId: asset,
    isOwned: true,
    ownerAddress: owner,
    status: NoteStatus.ACTIVE,
    value: parseEther('2').toString()
  } as Note

  await expect(
    operation.preparePayment(
      { asset: 'ETH', purpose: 'send', recipient, amount: '1', addFeeOnTop: false },
      [note],
      'fee-test'
    )
  ).rejects.toThrow('The fee changed. Review a fresh quote')
  expect(feeEstimate).toHaveBeenCalledTimes(1)
  expect(quote.mock.calls.map(([, { amount }]) => BigInt(amount))).toEqual([budget - 10n, budget - 12n])
  expect(relayWithdrawal).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})
