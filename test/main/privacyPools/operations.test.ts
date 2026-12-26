import { EvmPayoutRoutingCodec, NoteManager, NoteStatus, type Note } from '@0xbow/privacy-pools-v2-sdk'
import { Interface, ZeroHash, formatUnits, parseEther, toQuantity } from 'ethers'
import { shieldAmountError } from '../../../resources/domain/privacyPoolAmounts'
import { nativeAsset, yieldRoutes } from '../../../main/privacyPools/deployments'
import { createPoolOperations } from '../../../main/privacyPools/operations'
import type { PoolSession } from '../../../main/privacyPools/session'

it('uses the finalized block number when eth_call rejects the finalized tag', async () => {
  const owner = `0x${'11'.repeat(20)}` as const
  const reservation = { nullifier: `0x${'22'.repeat(32)}` }
  const abi = new Interface(['function spentNullifiers(uint256) view returns (uint256)'])
  const block = jest.fn()
  const read = jest.fn(async (_method: string, [, at]: unknown[]) => {
    if (at === '0x10') return abi.encodeFunctionResult('spentNullifiers', [1n])
    throw new Error('Unsupported block tag')
  })
  const operation = createPoolOperations(
    1,
    owner,
    { rpc: { getFinalizedBlockNumber: block } } as unknown as PoolSession,
    read,
    jest.fn()
  )

  block.mockResolvedValueOnce({ status: 'finalized', blockNumber: '0x0010' })
  await expect(operation.finalizedSpend(reservation)).resolves.toBe(true)
  expect(read.mock.calls.map(([, params]) => params[1])).toEqual(['finalized', '0x10'])

  block.mockResolvedValueOnce({ status: 'unsupported' })
  await expect(operation.finalizedSpend(reservation)).resolves.toBeUndefined()
  expect(read.mock.calls.map(([, params]) => params[1])).toEqual(['finalized', '0x10', 'finalized'])
})

describe('journaled Privacy Pools spends', () => {
  const owner = `0x${'11'.repeat(20)}` as const
  const commitment = `0x${'01'.repeat(32)}` as const
  const abi = new Interface(['function spentNullifiers(uint256) view returns (uint256)'])

  function fixture(finalized: string, consumed = false) {
    let saved: Record<string, string> = { [commitment]: '0x7' }
    const journal = {
      readObservedSpends: jest.fn(async () => ({ ...saved })),
      writeObservedSpends: jest.fn(async (entries: Record<string, string>) => {
        saved = entries
      })
    }
    const read = jest.fn(async () => abi.encodeFunctionResult('spentNullifiers', [consumed ? 1n : 0n]))
    const reopen = () => {
      const notes = new NoteManager({})
      notes.addNote({
        tokenId: nativeAsset,
        ownerAddress: owner,
        commitment,
        label: '0x01',
        isOwned: true,
        status: NoteStatus.ACTIVE,
        value: '0x3e8',
        createdAtBlock: '0x01',
        spentAtBlock: null,
        noteAddressHash: commitment,
        noteSecret: '0x06',
        txHash: `0x${'11'.repeat(32)}`
      })
      notes.updateNoteStatus(commitment, NoteStatus.SPENT, '0x7')
      const importAccount = jest.fn(notes.importState.bind(notes))
      const exportAccount = jest.fn(async () => notes.exportState())
      const payments: { eventName: string; blockNumber: string; args: object }[] = []
      const operation = createPoolOperations(
        1,
        owner,
        {
          keys: { privateNullifyingKey: '0x06' },
          hash: { hash: (inputs: string[]) => inputs[inputs.length - 1] },
          aspClient: { getAssociationSetLeaves: async () => ['0x01'] },
          session: {
            discoverNotes: jest.fn(),
            exportAccount,
            importAccount
          },
          rpc: {
            getFinalizedBlockNumber: async () => ({ status: 'finalized', blockNumber: finalized }),
            getBlockNumber: async () => '0xa',
            getLogsPaginated: async ({ events }: { events: { name: string }[] }) =>
              payments.filter((log) => log.eventName === events[0]?.name),
            readContract: async () => 1n
          }
        } as unknown as PoolSession,
        read,
        jest.fn(),
        journal
      )
      return { operation, importAccount, exportAccount, payments }
    }
    return { reopen, journal, read }
  }

  it.each(['0x8', '0xa'])(
    'restores an orphan across repeated restarts with stale discovery and finality at %s',
    async (finalized) => {
      const { reopen } = fixture(finalized)
      for (let restart = 0; restart < 2; restart++) {
        const { operation } = reopen()
        expect(await operation.sync()).toMatchObject([{ status: NoteStatus.ACTIVE, spentAtBlock: null }])
      }
    }
  )

  it('keeps a replacement mined before the new finality boundary spent', async () => {
    const { reopen, read, journal } = fixture('0x8', true)
    const { operation } = reopen()
    read.mockRejectedValueOnce(new Error('RPC unavailable'))
    await expect(operation.sync()).rejects.toThrow('RPC unavailable')
    expect(await journal.readObservedSpends()).toEqual({ [commitment]: '0x7' })
    expect(await operation.sync()).toMatchObject([{ status: NoteStatus.SPENT }])
    expect(read).toHaveBeenCalledWith('eth_call', [expect.any(Object), '0x8'])
    expect(await journal.readObservedSpends()).toEqual({})
  })

  it('retries a failed restoration without losing the observed spend', async () => {
    const { reopen, journal } = fixture('0x6')
    const { operation, importAccount } = reopen()
    importAccount.mockRejectedValueOnce(new Error('Import failed'))
    await expect(operation.sync()).rejects.toThrow('Import failed')
    expect(journal.writeObservedSpends).not.toHaveBeenCalled()
    expect(await operation.sync()).toMatchObject([{ status: NoteStatus.ACTIVE, spentAtBlock: null }])
    expect(importAccount).toHaveBeenCalledTimes(2)
  })

  it('retains a newly verified replacement if importing its block fails before a reorg', async () => {
    const { reopen, journal } = fixture('0x6')
    journal.readObservedSpends.mockResolvedValueOnce({})
    const { operation, importAccount, payments } = reopen()
    payments.push({
      eventName: 'Transacted',
      blockNumber: '0x8',
      args: {
        outputCommitments: [],
        nullifierHashes: [BigInt(commitment)],
        asset: nativeAsset,
        withdrawnValue: 1000n,
        caller: owner
      }
    })
    importAccount.mockRejectedValueOnce(new Error('Import failed'))
    await expect(operation.sync()).rejects.toThrow('Import failed')
    expect(await journal.readObservedSpends()).toEqual({ [commitment]: '0x8' })
    payments.pop()
    expect(await operation.sync()).toMatchObject([{ status: NoteStatus.ACTIVE, spentAtBlock: null }])
  })

  it('checks for earlier replacements when the journal first becomes readable on a later sync', async () => {
    const { reopen, journal } = fixture('0x6', true)
    journal.readObservedSpends.mockRejectedValueOnce(new Error('Temporarily unavailable'))
    const { operation } = reopen()
    expect(await operation.sync()).toMatchObject([{ status: NoteStatus.SPENT }])
    expect(await operation.sync()).toMatchObject([{ status: NoteStatus.SPENT }])
  })

  it('checks a journaled spend first discovered after the scan boundary advanced', async () => {
    const { reopen } = fixture('0x6', true)
    const { operation, exportAccount } = reopen()
    exportAccount.mockResolvedValueOnce({ ...(await exportAccount()), notes: [] })
    expect(await operation.sync()).toEqual([])
    expect(await operation.sync()).toMatchObject([{ status: NoteStatus.SPENT }])
  })

  it('keeps a finalized journaled spend out of the balance while SDK status lags', async () => {
    const { reopen } = fixture('0x8', true)
    const { operation, exportAccount } = reopen()
    const snapshot = await exportAccount()
    exportAccount.mockResolvedValueOnce({
      ...snapshot,
      notes: snapshot.notes.map((note) => ({ ...note, status: NoteStatus.ACTIVE, spentAtBlock: null }))
    })
    expect(await operation.sync()).toMatchObject([{ status: NoteStatus.SPENT }])
  })
})

it('reconciles recent spend logs before and after SDK discovery records the spends', async () => {
  const owner = `0x${'11'.repeat(20)}` as const
  const noteManager = new NoteManager({})
  const commitments = ['0x01', '0x02', '0x03', '0x04', '0x05', '0x06', '0x07'] as const
  for (const commitment of commitments) {
    noteManager.addNote({
      tokenId: nativeAsset,
      ownerAddress: owner,
      commitment,
      label: commitment,
      isOwned: true,
      status: NoteStatus.ACTIVE,
      value: '0x3e8',
      createdAtBlock: '0x01',
      spentAtBlock: null,
      noteAddressHash: `0x${'01'.repeat(32)}`,
      noteSecret: '0x06',
      txHash: `0x${'11'.repeat(32)}`
    })
  }
  const readCommitment = jest.fn(async ({ args }: { args: bigint[]; functionName: string }) =>
    args[0] === 3n ? 0n : 1n
  )
  const getAssociationSetLeaves = jest.fn(async () => ['0x01'])
  const importAccount = jest.fn(noteManager.importState.bind(noteManager))
  const transacted = (blockNumber: string, nullifierHashes: bigint[]) => ({
    eventName: 'Transacted',
    blockNumber,
    args: { outputCommitments: [], nullifierHashes, asset: nativeAsset, withdrawnValue: 1000n, caller: owner }
  })
  let logsAvailable = true
  let finalizedBlock = '0x5'
  let logs: { eventName: string; blockNumber: string; args: object }[] = [
    transacted('0x07', [1n, 2n, 3n, 5n, 6n])
  ]
  const operation = createPoolOperations(
    1,
    owner,
    {
      keys: { privateNullifyingKey: '0x06' },
      hash: { hash: (inputs: string[]) => inputs.at(-1) },
      aspClient: { getAssociationSetLeaves },
      session: {
        discoverNotes: jest.fn(),
        exportAccount: async () => noteManager.exportState(),
        importAccount
      },
      rpc: {
        getFinalizedBlockNumber: async () => ({ status: 'finalized', blockNumber: finalizedBlock }),
        getBlockNumber: async () => '0x8',
        getLogsPaginated: async ({ events, fromBlock }) => {
          if (!logsAvailable) throw new Error('RPC unavailable')
          return logs.filter(
            (log) => log.eventName === events[0].name && BigInt(log.blockNumber) >= fromBlock
          )
        },
        readContract: readCommitment
      }
    } as unknown as PoolSession,
    async () => ZeroHash,
    jest.fn()
  )
  noteManager.updateNoteStatus('0x04', NoteStatus.SPENT, '0x05')
  noteManager.updateNoteStatus('0x07', NoteStatus.SPENT, '0x07')
  expect((await operation.sync()).every((note) => !operation.recoverable(note))).toBe(true)
  expect(noteManager.getNote('0x01').status).toBe(NoteStatus.ACTIVE)
  for (const commitment of ['0x01', '0x02', '0x03', '0x05', '0x06'] as const) {
    noteManager.updateNoteStatus(commitment, NoteStatus.SPENT, '0x07')
  }
  logsAvailable = false
  await expect(operation.sync()).rejects.toThrow('RPC unavailable')
  expect(importAccount).not.toHaveBeenCalled()
  logsAvailable = true
  finalizedBlock = '0x6'
  logs = [
    transacted('0x06', [2n]),
    {
      eventName: 'Ragequit',
      blockNumber: '0x06',
      args: { ragequitter: owner, asset: nativeAsset, commitment: 6n, nullifierHash: 6n, label: 6n }
    }
  ]
  const notes = await operation.sync()
  expect(notes.map((note) => note.status)).toEqual([
    NoteStatus.ACTIVE,
    NoteStatus.SPENT,
    NoteStatus.SPENT,
    NoteStatus.SPENT,
    NoteStatus.PENDING,
    NoteStatus.EXIT_PENDING,
    NoteStatus.SPENT
  ])
  expect(notes[0].spentAtBlock).toBeNull()
  expect(notes[4].spentAtBlock).toBeNull()
  expect(noteManager.getNotes()).toEqual(notes)
  expect(await operation.sync()).toEqual(notes)
  expect(readCommitment.mock.calls.map(([call]) => call.args[0])).toEqual([1n, 3n, 5n, 3n])
  expect(readCommitment.mock.calls.every(([call]) => call.functionName === 'commitments')).toBe(true)
})

it.each([1, 8453] as const)(
  'checks live Shield limits before preparing a deposit on chain %i',
  async (chainId) => {
    const owner = `0x${'11'.repeat(20)}` as const
    const route = yieldRoutes[chainId].USDC
    const abi = new Interface([
      'function assets(address) view returns (bool,uint256,uint256,uint256)',
      'function quote(uint256) view returns (uint256,uint256)',
      'function getL1FeeUpperBound(uint256) view returns (uint256)',
      'function balanceOf(address) view returns (uint256)'
    ])
    let eth = parseEther('0.1')
    let usdc = 10_000_000n
    const gasPrice = 1_000_000_000n
    let pendingFee: Promise<string> | undefined
    const transaction = { to: owner, value: '0x0', data: '0x' }
    let registration = {
      keystoreCalldata: transaction as typeof transaction | null,
      viewingKeyCalldata: transaction as typeof transaction | null
    }
    const read = jest.fn(async (method: string, params: unknown[]) => {
      if (method === 'eth_getBalance') return toQuantity(eth)
      if (method === 'eth_gasPrice') return pendingFee ?? toQuantity(gasPrice)
      const call = params[0] as { to: string; data: string }
      const tx = abi.parseTransaction(call)
      switch (tx?.name) {
        case 'assets':
          return abi.encodeFunctionResult(tx.name, [true, 10n, 0n, 0n])
        case 'quote':
          expect(tx.args[0]).toBe(10n)
          return abi.encodeFunctionResult(tx.name, [
            call.to === route.router ? 2_000_000n : parseEther('0.01'),
            10n
          ])
        case 'balanceOf':
          expect(call.to).toBe(route.underlying)
          expect(params[1]).toBe('pending')
          return abi.encodeFunctionResult(tx.name, [usdc])
        case 'getL1FeeUpperBound':
          return abi.encodeFunctionResult(tx.name, [1000n])
        default:
          throw new Error('Unexpected RPC call')
      }
    })
    const prepare = jest.fn((share: string) => ({
      deposit: {
        sizeSharesForBudget: async () => ({ shares: 10n }),
        prepareYieldDeposit: async ({ maxUnderlyingIn }: { maxUnderlyingIn: bigint }) => ({
          depositTx:
            share === route.share
              ? { to: route.router, value: '0x0', data: '0x' }
              : { to: yieldRoutes[chainId].ETH.router, value: toQuantity(maxUnderlyingIn), data: '0x' },
          approvalTxs: []
        })
      }
    }))
    const submit = jest.fn().mockRejectedValue(new Error('Reached wallet review'))
    const operation = createPoolOperations(
      chainId,
      owner,
      {
        rpc: {},
        artifacts: { getWasm: jest.fn(), getProvingKey: jest.fn(), getVerificationKey: jest.fn() },
        session: { prepareRegisterKeystore: async () => registration, yieldFor: prepare }
      } as unknown as PoolSession,
      read,
      submit
    )

    const info = await operation.shieldLimits('ETH')
    expect(info.balance).toBe('0.1')
    expect(info.minimum).toBe('0.010000010000010001')
    expect(info.suggestedMaximum).toBeNull()
    expect(read).not.toHaveBeenCalledWith('eth_gasPrice', [])
    const suggestedMaximum = await operation.shieldMaximum(info)
    expect(suggestedMaximum).toBe(chainId === 1 ? '0.0958' : '0.095799999999994')
    expect(info.setupApprovals).toBe(2)
    registration = { ...registration, keystoreCalldata: null }
    const partialSetup = await operation.shieldLimits('ETH')
    expect(partialSetup.setupApprovals).toBe(1)
    const partialMaximum = await operation.shieldMaximum(partialSetup)
    expect(parseEther(partialMaximum!) - parseEther(suggestedMaximum!)).toBe(
      2n * (300_000n * gasPrice + (chainId === 1 ? 0n : 1000n))
    )
    await expect(operation.shield('ETH', '0.1')).rejects.toThrow('Leave ETH for network fees')
    await expect(operation.shield('USDC', '2')).rejects.toThrow('Minimum shield is 2.000003 USDC')
    usdc = 0n
    await expect(operation.shield('USDC', '10')).rejects.toThrow('Insufficient USDC balance')
    usdc = 10_000_000n
    eth = 0n
    await expect(operation.shield('USDC', '10')).rejects.toThrow('Insufficient ETH for network fees')
    expect(prepare).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()

    registration = { keystoreCalldata: null, viewingKeyCalldata: null }
    eth = parseEther('0.0111')
    const tightEth = await operation.shieldLimits('ETH')
    expect(await operation.shieldMaximum(tightEth)).toBeNull()
    expect(shieldAmountError('ETH', '0.0101', tightEth)).toBeUndefined()
    const fee = Promise.withResolvers<string>()
    pendingFee = fee.promise
    const pendingMaximum = operation.shieldMaximum(tightEth)
    read.mockClear()
    await expect(operation.shield('ETH', '0.0101')).rejects.toThrow('Reached wallet review')
    expect(submit).toHaveBeenLastCalledWith({
      to: yieldRoutes[chainId].ETH.router,
      value: toQuantity(parseEther('0.0101')),
      data: '0x'
    })
    expect(read).not.toHaveBeenCalledWith('eth_gasPrice', [])
    fee.resolve(toQuantity(gasPrice))
    await expect(pendingMaximum).resolves.toBeNull()

    eth = parseEther('0.001')
    const tightUsdc = await operation.shieldLimits('USDC')
    expect(tightUsdc.suggestedMaximum).toBe('10')
    expect(shieldAmountError('USDC', '10', tightUsdc)).toBeUndefined()
    await expect(operation.shield('USDC', '10')).rejects.toThrow('Reached wallet review')
    expect(submit).toHaveBeenLastCalledWith({ to: route.router, value: '0x0', data: '0x' })
    expect(read).not.toHaveBeenCalledWith('eth_gasPrice', [])
  }
)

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

it('quotes the full deposit on the largest enabled route with Use Max', async () => {
  const owner = `0x${'11'.repeat(20)}` as const
  const recipient = `0x${'22'.repeat(20)}` as const
  const asset = yieldRoutes[1].ETH.share
  const value = 1001n
  let yieldEnabled = true
  const underlying = (shares: bigint) => (shares * 4n) / 3n
  const amounts = (spend: bigint, fee: bigint) => ({
    amountReceived: spend.toString(),
    amountSent: (spend + fee).toString(),
    feeAmount: fee.toString()
  })
  const abi = new Interface([
    'function convertToShares(uint256) view returns (uint256)',
    'function previewRedeem(uint256) view returns (uint256)',
    'function quoteWithdraw(uint256) view returns (uint256)',
    'function assets(address) view returns (bool,uint256,uint256,uint256)'
  ])
  const read = async (_method: string, params: unknown[]) => {
    const tx = abi.parseTransaction(params[0] as { data: string })
    if (tx?.name === 'convertToShares') return abi.encodeFunctionResult(tx.name, [(tx.args[0] * 3n) / 4n])
    if (tx?.name === 'quoteWithdraw' || tx?.name === 'previewRedeem')
      return abi.encodeFunctionResult(tx.name, [underlying(tx.args[0])])
    if (tx?.name === 'assets')
      return abi.encodeFunctionResult(tx.name, [
        yieldEnabled || tx.args[0].toLowerCase() === nativeAsset,
        0n,
        0n,
        0n
      ])
    throw new Error('Unexpected RPC call')
  }
  const codec = new EvmPayoutRoutingCodec()
  const quote = jest.fn(async (_route: unknown, params: { amount: string; asset: string }) => {
    const spend = BigInt(params.amount)
    const fee = spend >= 994n ? 10n : 7n
    return {
      ...amounts(spend, fee),
      feeCommitment: {
        ...amounts(spend, fee),
        asset: params.asset,
        recipient,
        expiration: Date.now() + 60_000,
        extraGas: false,
        data: codec.encode({ recipient, feeRecipient: owner, feeAmount: fee, nativeGas: 0n })
      }
    }
  })
  const operation = createPoolOperations(
    1,
    owner,
    {
      rpc: {},
      keys: { privateNullifyingKey: '0x1' },
      hash: { hash: () => '0x2' },
      artifacts: {
        getWasm: jest.fn(),
        getProvingKey: jest.fn(),
        getVerificationKey: jest.fn()
      },
      httpClient: {
        post: async (_url: string, params: { amount: string }) => amounts(BigInt(params.amount), 10n)
      },
      relayer: { getWithdrawalQuote: quote }
    } as unknown as PoolSession,
    read,
    jest.fn()
  )
  const note = {
    tokenId: asset,
    isOwned: true,
    ownerAddress: owner,
    status: NoteStatus.ACTIVE,
    value: value.toString(),
    commitment: '0x1',
    createdAtBlock: '0x1'
  } as Note
  const intent = {
    asset: 'ETH',
    purpose: 'unshield',
    recipient,
    amount: formatUnits(underlying(value)),
    addFeeOnTop: false
  } as const
  const partial = await operation.preparePayment(intent, [note], 'manual')
  expect(BigInt(partial.quote.amountSent)).toBe(997n)
  expect(partial.view.publicLinkRisk).toBe(true)
  const maxIntent = { ...intent, useMax: true } as const
  await expect(operation.preparePayment(maxIntent, [note], 'max')).rejects.toThrow(
    'Couldn’t quote the full deposit'
  )
  const maximum = { ...note, value: '1000' } as Note
  const full = await operation.preparePayment(maxIntent, [maximum], 'max')
  expect(BigInt(full.quote.amountSent)).toBe(BigInt(maximum.value))
  expect(full.reservation.useMax).toBe(true)

  const nativeNote = { ...note, tokenId: nativeAsset, commitment: '0x2', value: '900' } as Note
  const notes = [maximum, nativeNote]
  expect(await operation.paymentMaximum('ETH', notes)).toBe(formatUnits(underlying(1000n)))
  yieldEnabled = false
  expect(await operation.paymentMaximum('ETH', notes)).toBe(formatUnits(900n))
  const fallback = await operation.preparePayment(maxIntent, notes, 'max')
  expect(fallback.view).toMatchObject({ legacyNativeEth: true, total: formatUnits(900n) })
  expect(fallback.reservation).toMatchObject({ tokenId: nativeAsset, useMax: true })
  quote.mockClear()
  await expect(operation.preparePayment(maxIntent, notes, 'max', full.reservation)).rejects.toThrow(
    'No approved deposit covers the payment and fee'
  )
  expect(quote).not.toHaveBeenCalled()
})
