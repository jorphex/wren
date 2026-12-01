import { Interface, id, keccak256, zeroPadValue } from 'ethers'

import actions from '../../main/store/actions'
import { createAccountActivityRPC } from '../../main/accountActivity/rpc'
import {
  createChainEvidenceRequest,
  createWalletCallEvidenceRPC
} from '../../main/provider/walletCallEvidenceRPC'
import { TokenApprovalRevocations } from '../../main/tokenApprovals/revocations'
import { createAccountActivityScanner } from '../../main/accountActivity/scanner'
import { createTokenDiscovery } from '../../main/tokenDiscovery'
import TokenLoader from '../../main/externalData/inventory/tokens'
import { TokenApprovalsService } from '../../main/tokenApprovals/service'
import { PERMIT2_ADDRESS } from '../../main/signatures/permit2'
import { ACCOUNT, TARGET, createDappClient, profileStorage, startJsonRpcFixture } from './support/harness'

jest.mock('ethers', () => {
  const ethers = jest.requireActual('ethers')
  return {
    ...ethers,
    // Use local fixture bytecode for the verified deployment. Other code still hashes normally.
    keccak256: (value) =>
      value === '0x600160005500'
        ? '0xc67d1657868aa5146eaf24fb879fb1fdec3d2d493b3683a61c9c2f4fb2851131'
        : ethers.keccak256(value)
  }
})

const spender = '0x3333333333333333333333333333333333333333'
const outside = '0x4444444444444444444444444444444444444444'
const hex = (value) => `0x${value.toString(16)}`
const hash = (value) => `0x${value.toString(16).padStart(64, '0')}`
const abi = new Interface([
  'function approve(address spender, uint256 amount)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function balanceOf(address) view returns (uint256)',
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)'
])
const nft = new Interface([
  'function ownerOf(uint256) view returns (address)',
  'function getApproved(uint256) view returns (address)',
  'function isApprovedForAll(address,address) view returns (bool)',
  'function setApprovalForAll(address,bool)',
  'event Approval(address indexed owner, address indexed spender, uint256 indexed tokenId)',
  'event ApprovalForAll(address indexed owner, address indexed operator, bool approved)'
])
const erc20Approval = new Interface([
  'event Approval(address indexed owner, address indexed spender, uint256 value)'
])
const permit2 = new Interface([
  'event Permit(address indexed owner, address indexed token, address indexed spender, uint160 amount, uint48 expiration, uint48 nonce)',
  'event Lockdown(address indexed owner, address token, address spender)',
  'function allowance(address,address,address) view returns (uint160,uint48,uint48)',
  'function lockdown(tuple(address token, address spender)[] approvals)'
])
const permit2Runtime = '0x600160005500'
const maxPermit2 = (1n << 160n) - 1n
const permit2Log = (name, ...args) => ({ address: PERMIT2_ADDRESS, ...permit2.encodeEventLog(name, args) })
const zero = '0x' + '0'.repeat(40)
const blockBloom = (...values) => {
  let result = 0n
  for (const value of values) {
    const hash = keccak256(value).slice(2)
    for (const offset of [0, 4, 8])
      result |= 1n << BigInt(parseInt(hash.slice(offset, offset + 4), 16) & 2047)
  }
  return `0x${result.toString(16).padStart(512, '0')}`
}
const event = (contract, name, values) => ({ address: TARGET, ...contract.encodeEventLog(name, values) })
let fixtureSequence = 0
let f

async function fixture() {
  const storage = profileStorage(`external-approvals-${++fixtureSequence}.json`)
  storage.save({ main: { activity: [], observedTokenApprovals: [], accountActivityCursors: {} } })
  let head = 2
  let finalized = 0
  let allowBulk = false
  let corruptBulk = false
  let clearedAt = 0
  const blooms = new Map()
  let nftOwner = ACCOUNT
  let nftSpender = spender
  let operatorApproved = true
  let active = true
  let accounts = [ACCOUNT]
  let amount = 125n
  let permit2State
  let refusePermit2LogQuery = false
  let tokenBalance = 500n
  let failCommit = false
  let receiptTransform = (receipt) => receipt
  let beforeHeader = () => {}
  let beforeAllowance = () => {}
  const branches = new Map()
  const transactions = new Map()
  const receipts = new Map()
  const notifications = []
  const blockTime = Math.floor(Date.now() / 1000) - 30
  const blockHash = (number) => hash(number + (branches.get(number) || 1000))
  const upstream = await startJsonRpcFixture(async ({ method, params }) => {
    if (method === 'eth_blockNumber') return { result: hex(head) }
    if (method === 'eth_getBlockByNumber') {
      const number =
        params[0] === 'finalized' ? finalized : params[0] === 'latest' ? head : Number(BigInt(params[0]))
      await beforeHeader(number, params[1], params[0])
      return {
        result: {
          number: hex(number),
          hash: blockHash(number),
          parentHash: blockHash(number - 1),
          timestamp: hex(blockTime + Math.min(number, 20)),
          logsBloom: blooms.get(number) || blockBloom(),
          transactions: transactions.get(number) || []
        }
      }
    }
    if (method === 'eth_getLogs') {
      const [filter] = params
      if (!filter.address) return { error: { code: -32701, message: 'Please specify an address' } }
      if (filter.address === PERMIT2_ADDRESS && refusePermit2LogQuery)
        return { error: { code: -32601, message: 'Method unavailable' } }
      const entries = []
      for (const receipt of receipts.values()) {
        const height = BigInt(receipt.blockNumber)
        if (height < BigInt(filter.fromBlock) || height > BigInt(filter.toBlock)) continue
        for (const log of receipt.logs) {
          if (
            filter.address === log.address &&
            filter.topics[0].includes(log.topics[0]) &&
            (Array.isArray(filter.topics[1])
              ? filter.topics[1].includes(log.topics[1])
              : filter.topics[1] === log.topics[1]) &&
            (!filter.topics[2] || filter.topics[2] === log.topics[2])
          ) {
            entries.push({
              transactionHash: receipt.transactionHash,
              blockHash: receipt.blockHash,
              blockNumber: receipt.blockNumber
            })
          }
        }
      }
      return { result: entries }
    }
    if (method === 'eth_getBlockReceipts') {
      if (!allowBulk) return { error: { code: -32601, message: 'Method unavailable' } }
      const result = [...receipts.values()].filter((receipt) => receipt.blockNumber === params[0])
      return { result: corruptBulk ? result.slice(1) : result }
    }
    if (method === 'eth_getTransactionReceipt') return { result: receiptTransform(receipts.get(params[0])) }
    if (method === 'eth_getCode') {
      if (params[0] === PERMIT2_ADDRESS && permit2State) {
        expect(params[1]).toEqual({ blockHash: blockHash(head), requireCanonical: true })
        return { result: permit2State.code ?? permit2Runtime }
      }
      return { result: '0x6000' }
    }
    if (method === 'eth_call') {
      const selector = params[0].data.slice(0, 10)
      if (params[0].to === PERMIT2_ADDRESS && permit2State) {
        expect(params[1]).toEqual({ blockHash: blockHash(head), requireCanonical: true })
        expect(
          [...permit2.decodeFunctionData('allowance', params[0].data)].map((value) => value.toLowerCase())
        ).toEqual([ACCOUNT, TARGET, spender])
        return {
          result: permit2.encodeFunctionResult('allowance', [permit2State.amount, permit2State.expiration, 1])
        }
      }
      const nftCall = nft.getFunction(selector)
      if (nftCall) {
        if (nftCall.name !== 'isApprovedForAll') {
          expect(params[1]).toEqual({ blockHash: blockHash(head), requireCanonical: true })
          expect(nft.decodeFunctionData(nftCall, params[0].data)[0]).toBe(42n)
        }
        const values = { ownerOf: nftOwner, getApproved: nftSpender, isApprovedForAll: operatorApproved }
        return { result: nft.encodeFunctionResult(nftCall, [values[nftCall.name]]) }
      }
      const call = abi.getFunction(selector)
      if (call?.name === 'balanceOf') {
        expect(abi.decodeFunctionData('balanceOf', params[0].data)[0].toLowerCase()).toBe(ACCOUNT)
        return { result: abi.encodeFunctionResult('balanceOf', [tokenBalance]) }
      }
      const values = { name: 'Receipt Token', symbol: 'RCT', decimals: 2n, totalSupply: 1000n }
      if (call?.name in values) return { result: abi.encodeFunctionResult(call.name, [values[call.name]]) }
      const snapshot = amount
      await beforeAllowance()
      expect(params[0].to).toBe(TARGET)
      const decoded = abi.decodeFunctionData('allowance', params[0].data)
      expect(decoded.owner.toLowerCase()).toBe(ACCOUNT)
      if (decoded.spender.toLowerCase() === PERMIT2_ADDRESS && permit2State) {
        expect(params[1]).toEqual({ blockHash: blockHash(head), requireCanonical: true })
        return { result: abi.encodeFunctionResult('allowance', [permit2State.backing]) }
      }
      expect(params[1]).toBe('latest')
      expect(decoded.spender.toLowerCase()).toBe(spender)
      return { result: abi.encodeFunctionResult('allowance', [snapshot]) }
    }
    throw new Error(`Unexpected RPC method ${method}`)
  })
  const rpc = createDappClient(upstream.url, 'https://wren-test.invalid')
  const approvalDependencies = {
    load: () => storage.load().main.observedTokenApprovals,
    save: (entries) => {
      const state = storage.load()
      state.main.observedTokenApprovals = entries
      storage.save(state)
    },
    accounts: () => accounts,
    chainEnabled: (chainId) => chainId === 1,
    rpc: (chainId, method, params) => {
      expect(chainId).toBe(1)
      return rpc.request(method, params)
    }
  }
  const service = new TokenApprovalsService(approvalDependencies)
  const connection = {
    send(payload, done, targetChain) {
      expect(targetChain).toEqual({ type: 'ethereum', id: 1 })
      void rpc.request(payload.method, payload.params).then(
        (result) => done({ id: payload.id, jsonrpc: '2.0', result }),
        (error) =>
          done({ id: payload.id, jsonrpc: '2.0', error: { code: error.code, message: error.message } })
      )
    }
  }
  const persistAction = (action, ...args) => {
    const state = storage.load()
    actions[action](
      (path, update) => {
        const keys = path.split('.')
        const key = keys.pop()
        const parent = keys.reduce((object, item) => object[item], state)
        parent[key] = update(parent[key])
      },
      ...args
    )
    storage.save(state)
  }
  const deps = {
    rpc: createAccountActivityRPC(connection),
    accounts: () => accounts,
    active: () => active,
    cursor: (chainId) => storage.load().main.accountActivityCursors[chainId],
    clearedAt: () => clearedAt,
    localActivity: () => undefined,
    tokenApprovals: service,
    commit: (chainId, cursor, entries, reorgAfter, approvals) => {
      if (failCommit && entries.length) throw new Error('Simulated commit failure')
      persistAction('commitAccountActivity', chainId, cursor, entries, reorgAfter, approvals)
    },
    commitHistory: (chainId, entries, approvals) => {
      expect(chainId).toBe(1)
      if (failCommit) throw new Error('Simulated commit failure')
      persistAction('commitHistoricalActivity', entries, approvals)
    },
    notify: (entry) => notifications.push(entry)
  }
  const scanner = createAccountActivityScanner(deps)
  function tx(number, overrides = {}, status = '0x1') {
    const transaction = {
      hash: hash(9000 + number + (transactions.get(number)?.length || 0)),
      from: ACCOUNT,
      to: TARGET,
      value: '0x0',
      input: abi.encodeFunctionData('approve', [spender, 999n]),
      ...overrides
    }
    transactions.set(number, [...(transactions.get(number) || []), transaction])
    receipts.set(transaction.hash, {
      transactionHash: transaction.hash,
      blockHash: blockHash(number),
      blockNumber: hex(number),
      status,
      logs: []
    })
    return transaction
  }
  return {
    scanner,
    service,
    storage,
    tx,
    branches,
    transactions,
    receipts,
    notifications,
    upstream,
    deps,
    restartApprovals: () => {
      const restarted = new TokenApprovalsService(approvalDependencies)
      deps.tokenApprovals = restarted
      return restarted
    },
    head: (value) => (head = value),
    finalized: (value) => (finalized = value),
    clear: () => {
      clearedAt = Date.now()
      persistAction('clearActivity')
    },
    bulk: (value, corrupt = false) => {
      allowBulk = value
      corruptBulk = corrupt
    },
    bloom: (height, ...logs) =>
      blooms.set(height, blockBloom(...logs.flatMap(({ address, topics }) => [address, ...topics]))),
    nftAuthority: ({ owner = ACCOUNT, approved = spender, operator = true }) => {
      nftOwner = owner
      nftSpender = approved
      operatorApproved = operator
    },
    connection,
    discoveryRpc: createChainEvidenceRequest(connection),
    amount: (value) => (amount = value),
    permit2: (value) => (permit2State = value),
    refusePermit2LogQuery: () => (refusePermit2LogQuery = true),
    tokenBalance: (value) => (tokenBalance = value),
    accounts: (value) => (accounts = value),
    active: (value) => (active = value),
    failCommit: (value) => (failCommit = value),
    receiptTransform: (value) => (receiptTransform = value),
    beforeHeader: (value) => (beforeHeader = value),
    beforeAllowance: (value) => (beforeAllowance = value)
  }
}

beforeEach(async () => {
  f = await fixture()
  await f.scanner.scan(1)
})
afterEach(async () => {
  await f.upstream.close()
})

it('commits an external approve with Activity, then reads the current allowance and prepares reviewed revocation', async () => {
  const tx = f.tx(3)
  f.head(5)
  await f.scanner.scan(1)
  const [entry] = f.service.list(ACCOUNT)
  expect(entry).toMatchObject({ account: ACCOUNT, chainId: 1, token: TARGET, spender, status: 'unchecked' })
  expect(f.storage.load().main.activity).toMatchObject([
    { outcome: 'confirmed', observed: { hash: tx.hash, source: 'external', action: 'approve' } }
  ])
  expect(f.notifications).toHaveLength(1)
  expect(f.upstream.requests.filter(({ payload }) => payload.method === 'eth_call')).toHaveLength(0)
  const [checked] = await f.service.refresh(ACCOUNT, [entry.id])
  expect(checked).toMatchObject({ status: 'current', amount: '125' })
  const revoke = await f.service.prepareRevocation(ACCOUNT, entry.id)
  expect(abi.decodeFunctionData('approve', revoke.data).amount).toBe(0n)
  expect(JSON.stringify(f.storage.load().main.observedTokenApprovals)).not.toMatch(/input|data|amount|999/)
  expect(f.upstream.requests.some(({ payload }) => payload.method === 'eth_sendRawTransaction')).toBe(false)
})

it('skips failed, incoming, malformed, and unrelated calls without scanning old approvals', async () => {
  f.tx(1)
  f.tx(3, {}, '0x0')
  f.tx(3, { from: outside, to: ACCOUNT })
  f.tx(3, { input: '0x095ea7b3' })
  f.tx(3, { input: '0x' })
  f.tx(3, { from: outside })
  f.head(5)
  await f.scanner.scan(1)
  expect(f.service.list(ACCOUNT)).toEqual([])
  expect(f.storage.load().main.accountActivityCursors[1].number).toBe(3)
})

it('finds a relayed Permit2 grant, checks both limits at one block and refreshes a reviewed lockdown', async () => {
  const expiration = Math.floor(Date.now() / 1000) + 1000
  const grant = permit2Log('Permit', ACCOUNT, TARGET, spender, maxPermit2, expiration, 0n)
  const relayed = f.tx(3, { from: outside, to: outside, input: '0x' })
  f.receipts.get(relayed.hash).logs = [grant]
  f.bloom(3, grant)
  f.head(5)
  f.permit2({ amount: maxPermit2, expiration, backing: 75n })
  await f.scanner.scan(1)
  const [entry] = f.service.list(ACCOUNT)
  expect(entry).toMatchObject({ token: TARGET, spender, kind: 'permit2', status: 'unchecked' })
  expect(f.storage.load().main.activity).toMatchObject([
    { outcome: 'confirmed', observed: { hash: relayed.hash, action: 'approve' } }
  ])
  expect(await f.service.refresh(ACCOUNT, [entry.id])).toMatchObject([
    {
      status: 'current',
      amount: maxPermit2.toString(),
      permit2: { availableAmount: '75', expiration, expired: false }
    }
  ])
  const queue = jest.fn().mockResolvedValue('permit2-review')
  const requests = new TokenApprovalRevocations({ service: f.service, canReview: () => true, queue })
  await expect(requests.request(ACCOUNT, entry.id)).resolves.toMatchObject({ handlerId: 'permit2-review' })
  const [[transaction, scope]] = queue.mock.calls
  expect(transaction).toMatchObject({ from: ACCOUNT, to: PERMIT2_ADDRESS, value: '0x0', chainId: '0x1' })
  const [pairs] = permit2.decodeFunctionData('lockdown', transaction.data)
  expect(pairs.map(({ token, spender }) => [token.toLowerCase(), spender.toLowerCase()])).toEqual([
    [TARGET, spender]
  ])
  expect(scope).toEqual({ kind: 'permit2', token: TARGET, spender })
  expect(f.upstream.requests.some(({ payload }) => payload.method === 'eth_sendRawTransaction')).toBe(false)

  const submitted = hash(807)
  f.service.observeSubmitted(transaction, submitted)
  f.permit2({ amount: 0n, expiration, backing: 75n })
  await f.service.afterExecution(1, submitted, 'confirmed', {
    transactionHash: submitted,
    status: '0x1',
    logs: [permit2Log('Lockdown', ACCOUNT, TARGET, spender)]
  })
  expect(f.service.list(ACCOUNT)).toMatchObject([{ status: 'current', amount: '0' }])
})

it('finds older Permit2 grants within one token search and withholds expiry-stale or unverified authority', async () => {
  const grant = permit2Log('Permit', ACCOUNT, TARGET, spender, 100n, 1, 0n)
  const relayed = f.tx(3, { from: outside, to: outside, input: '0x' })
  f.receipts.get(relayed.hash).logs = [grant]
  f.finalized(8)
  f.head(10)
  await expect(
    f.scanner.approvalHistory({ account: ACCOUNT, chainId: 1, token: TARGET })
  ).resolves.toMatchObject({ status: 'complete', matches: 1 })
  expect(f.notifications).toEqual([])
  const [entry] = f.service.list(ACCOUNT)
  f.permit2({ amount: 100n, expiration: 1, backing: 200n })
  await expect(f.service.refresh(ACCOUNT, [entry.id])).resolves.toMatchObject([
    { amount: '100', permit2: { availableAmount: '0', expired: true } }
  ])
  await expect(f.service.prepareRevocation(ACCOUNT, entry.id)).rejects.toThrow('No allowance to revoke')
  f.permit2({ amount: 100n, expiration: 2 ** 48 - 1, backing: 200n, code: '0x6000' })
  await expect(f.service.refresh(ACCOUNT, [entry.id])).resolves.toMatchObject([{ status: 'unavailable' }])
  await expect(f.service.prepareRevocation(ACCOUNT, entry.id)).rejects.toThrow('Allowance unavailable')
})

it('preserves standard approval results if the Permit2 history source is unavailable', async () => {
  const approved = f.tx(3)
  f.receipts.get(approved.hash).logs = [event(erc20Approval, 'Approval', [ACCOUNT, spender, 125n])]
  f.refusePermit2LogQuery()
  f.finalized(8)
  await expect(
    f.scanner.approvalHistory({ account: ACCOUNT, chainId: 1, token: TARGET })
  ).resolves.toMatchObject({ status: 'partial', matches: 1 })
  expect(f.service.list(ACCOUNT)).toMatchObject([{ token: TARGET, spender }])
})

it('finds older approvals across contracts without adding Activity or depending on an address index', async () => {
  const standardCall = f.tx(12, { from: outside, to: TARGET, input: '0x' })
  const permitCall = f.tx(13, { from: outside, to: outside, input: '0x' })
  const standard = event(erc20Approval, 'Approval', [ACCOUNT, spender, 125n])
  const operator = { ...event(nft, 'ApprovalForAll', [ACCOUNT, spender, true]), address: outside }
  const foreign = event(erc20Approval, 'Approval', [outside, spender, 125n])
  const relayed = permit2Log('Permit', ACCOUNT, TARGET, spender, 100n, 2000000000, 0n)
  const standardLogs = [standard, standard, operator, foreign]
  f.receipts.get(standardCall.hash).logs = standardLogs
  f.receipts.get(permitCall.hash).logs = [relayed]
  f.bloom(12, ...standardLogs)
  f.bloom(13, relayed)
  f.finalized(30)

  const lookup = { account: ACCOUNT, chainId: 1 }
  await expect(f.scanner.approvalHistory(lookup)).resolves.toEqual({
    status: 'partial',
    from: 11,
    to: 30,
    blocks: 20,
    matches: 1
  })
  f.bulk(true)
  await expect(f.scanner.approvalHistory(lookup)).resolves.toEqual({
    status: 'complete',
    from: 11,
    to: 30,
    blocks: 20,
    matches: 3
  })
  expect(f.service.list(ACCOUNT)).toHaveLength(3)
  expect(f.service.list(ACCOUNT)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ token: TARGET, spender, kind: 'permit2' }),
      expect.objectContaining({ token: outside, spender, kind: 'nft-operator' })
    ])
  )
  expect(f.service.list(ACCOUNT).find(({ kind }) => !kind)).toMatchObject({ token: TARGET, spender })
  expect(f.storage.load().main.activity).toEqual([])
  expect(f.notifications).toEqual([])
  const filters = f.upstream.requests
    .filter(({ payload }) => payload.method === 'eth_getLogs')
    .map(({ payload }) => payload.params[0])
  expect(filters).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ address: PERMIT2_ADDRESS, fromBlock: '0xb', toBlock: '0x1e' })
    ])
  )
  expect(filters.flatMap(({ topics }) => topics[0])).not.toContain(id('Transfer(address,address,uint256)'))
})

it('does not save an approval when a receipt or final block check is inconsistent, and retries it', async () => {
  f.tx(3)
  f.head(5)
  f.receiptTransform((receipt) => ({ ...receipt, blockHash: hash(99999) }))
  await expect(f.scanner.scan(1)).rejects.toThrow('receipt block mismatch')
  expect(f.service.list(ACCOUNT)).toEqual([])
  f.receiptTransform((receipt) => receipt)
  f.beforeHeader((number, full) => {
    if (number === 3 && !full) f.branches.set(3, 2000)
  })
  await expect(f.scanner.scan(1)).rejects.toThrow('block changed during scan')
  expect(f.service.list(ACCOUNT)).toEqual([])
  const state = f.storage.load().main
  expect(state.accountActivityCursors[1].number).toBe(2)
  expect(state.activity).toEqual([])
  expect(f.notifications).toHaveLength(0)
  f.beforeHeader(() => {})
  f.branches.delete(3)
  await f.scanner.scan(1)
  expect(f.service.list(ACCOUNT)).toHaveLength(1)
})

it('keeps approval and cursor writes together when the profile commit fails', async () => {
  f.tx(3)
  f.head(5)
  f.failCommit(true)
  await expect(f.scanner.scan(1)).rejects.toThrow('Simulated commit failure')
  expect(f.service.list(ACCOUNT)).toEqual([])
  expect(f.storage.load().main.accountActivityCursors[1].number).toBe(2)
  expect(f.notifications).toHaveLength(0)
  f.failCommit(false)
  await f.scanner.scan(1)
  expect(f.service.list(ACCOUNT)).toHaveLength(1)
  expect(f.notifications).toHaveLength(1)
})

it('invalidates current allowances on a reorg and keeps a replayed approval as one pair', async () => {
  const tx = f.tx(3)
  f.head(5)
  await f.scanner.scan(1)
  const [{ id }] = f.service.list(ACCOUNT)
  await f.service.refresh(ACCOUNT, [id])
  f.branches.set(3, 2000)
  f.transactions.set(3, [])
  await f.scanner.scan(1)
  expect(f.service.list(ACCOUNT)[0].status).toBe('unchecked')
  expect(f.storage.load().main.activity[0].outcome).toBe('reorged')
  f.branches.set(3, 3000)
  f.transactions.set(3, [tx])
  f.receipts.set(tx.hash, { ...f.receipts.get(tx.hash), blockHash: hash(3003) })
  await f.scanner.scan(1)
  expect(f.service.list(ACCOUNT)).toHaveLength(1)
  expect(f.storage.load().main.activity).toMatchObject([
    { outcome: 'confirmed', observed: { hash: tx.hash, blockHash: hash(3003) } }
  ])
  await f.service.refresh(ACCOUNT, [id])
  const state = f.storage.load()
  const saved = state.main.observedTokenApprovals
  state.main.accountActivityCursors[1] = {
    ...state.main.accountActivityCursors[1],
    number: 2,
    hash: hash(1002),
    history: []
  }
  f.storage.save(state)
  await createAccountActivityScanner(f.deps).scan(1)
  expect(f.storage.load().main.observedTokenApprovals).toEqual(saved)
  expect(f.service.list(ACCOUNT)[0].status).toBe('current')
  expect(f.notifications).toHaveLength(1)
})

it('does not let a pre-update allowance read overwrite a newly observed external change', async () => {
  f.tx(3)
  f.head(5)
  await f.scanner.scan(1)
  const [{ id }] = f.service.list(ACCOUNT)
  let release
  let started
  const waiting = new Promise((resolve) => (started = resolve))
  f.beforeAllowance(
    () =>
      new Promise((resolve) => {
        release = resolve
        started()
      })
  )
  const old = f.service.refresh(ACCOUNT, [id])
  await waiting
  try {
    f.tx(4)
    f.amount(0n)
    f.head(6)
    await f.scanner.scan(1)
    f.beforeAllowance(() => {})
    await f.service.refresh(ACCOUNT, [id])
  } finally {
    release()
  }
  await old
  expect(f.service.list(ACCOUNT)[0]).toMatchObject({ status: 'current', amount: '0' })
})

it.each([false, true])(
  'refreshes a Wren submission after older external activity for the same pair (restart: %s)',
  async (restart) => {
    const submittedHash = hash(80000)
    f.service.observeSubmitted(
      { from: ACCOUNT, to: TARGET, chainId: '0x1', data: abi.encodeFunctionData('approve', [spender, 0]) },
      submittedHash
    )
    f.tx(3)
    f.head(5)
    await f.scanner.scan(1)
    const service = restart ? f.restartApprovals() : f.service
    const [{ id }] = service.list(ACCOUNT)
    await service.refresh(ACCOUNT, [id])
    expect(service.list(ACCOUNT)[0]).toMatchObject({ status: 'current', amount: '125' })

    f.amount(0n)
    await service.afterExecution(1, submittedHash, 'canonical receipt')
    expect(service.list(ACCOUNT)[0]).toMatchObject({ status: 'current', amount: '0' })
    expect(service.list(ACCOUNT)[0]).not.toHaveProperty('submittedTransactionHash')
    const reads = f.upstream.requests.filter(({ payload }) => payload.method === 'eth_call').length
    await service.afterExecution(1, submittedHash, 'canonical receipt')
    expect(f.upstream.requests.filter(({ payload }) => payload.method === 'eth_call')).toHaveLength(reads)
  }
)

it.each(['clear', 'remove', 'stop'])('honors %s during receipt collection', async (change) => {
  f.tx(3)
  f.head(5)
  f.beforeHeader((number, full) => {
    if (number !== 3 || full) return
    if (change === 'clear') f.service.clear(ACCOUNT)
    if (change === 'remove') f.accounts([])
    if (change === 'stop') f.active(false)
  })
  if (change === 'stop') await expect(f.scanner.scan(1)).rejects.toThrow('stopped')
  else await f.scanner.scan(1)
  expect(f.storage.load().main.observedTokenApprovals).toEqual([])
})

it('previews canonical incoming tokens after restart and tracks only a selected current balance', async () => {
  const tx = f.tx(3, { input: '0x' })
  const receipt = f.receipts.get(tx.hash)
  receipt.logs = [{ address: TARGET, ...abi.encodeEventLog('Transfer', [outside, ACCOUNT, 500n]) }]
  f.head(5)
  f.failCommit(true)
  await expect(f.scanner.scan(1)).rejects.toThrow('Simulated commit failure')
  expect(f.storage.load().main.accountActivityCursors[1].incomingTokens).toBeUndefined()
  f.failCommit(false)
  await createAccountActivityScanner(f.deps).scan(1)

  let routes = 'first RPC'
  const track = jest.fn()
  const network = () => ({
    routes,
    known: new Set(),
    incoming: f.storage.load().main.accountActivityCursors[1].incomingTokens || []
  })
  const discovery = createTokenDiscovery({ rpc: f.discoveryRpc, getNetwork: network, track })
  const scope = { account: ACCOUNT, chainId: 1, source: 'activity' }
  const result = await discovery.preview(scope, 0)
  expect(result.matches).toEqual([
    { address: TARGET, chainId: 1, name: 'Receipt Token', symbol: 'RCT', decimals: 2, balance: '0x1f4' }
  ])
  expect(track).not.toHaveBeenCalled()
  f.tokenBalance(0n)
  await expect(discovery.add(scope, TARGET)).rejects.toThrow('no longer available')
  f.tokenBalance(501n)
  await discovery.add(scope, TARGET)
  expect(track).toHaveBeenCalledTimes(1)
  expect(track).toHaveBeenCalledWith(ACCOUNT, expect.objectContaining({ address: TARGET, decimals: 2 }), {
    balance: '0x1f5',
    displayBalance: '5.01'
  })

  const originalRpc = f.deps.rpc
  const changedRoute = createTokenDiscovery({
    rpc: (...args) => {
      routes = 'new RPC'
      return originalRpc(...args)
    },
    getNetwork: network,
    track
  })
  await expect(changedRoute.preview(scope, 0)).rejects.toThrow('lookup changed')

  f.branches.set(3, 3000)
  f.transactions.delete(3)
  await f.scanner.scan(1)
  expect((await discovery.preview(scope, 0)).matches).toEqual([])
  await expect(discovery.add(scope, TARGET)).rejects.toThrow('no longer discoverable')
})

it('paginates catalog checks and keeps exclusions and tracked tokens out of the preview', async () => {
  const tokens = Array.from({ length: 20 }, (_, index) => ({
    address: `0x${(index + 1).toString(16).padStart(40, '0')}`,
    chainId: 1,
    name: 'Catalog token',
    symbol: 'CAT',
    decimals: 2
  }))
  tokens[0].extensions = { omitFromDiscovery: true }
  tokens[1].extensions = { omit: true }
  const known = new Set([`1:${tokens[2].address}`])
  const track = jest.fn()
  const discovery = createTokenDiscovery({
    rpc: f.discoveryRpc,
    getNetwork: () => ({ routes: 'first RPC', incoming: [], known }),
    catalog: new TokenLoader(tokens),
    track
  })
  const scope = { account: ACCOUNT, chainId: 1, source: 'catalog' }
  const first = await discovery.preview(scope, 0)
  expect(first.matches).toHaveLength(15)
  expect(first.next).toBe(16)
  expect(first.matches[0].address).toBe(tokens[3].address)
  const second = await discovery.preview(scope, first.next)
  expect(second.matches.map(({ address }) => address)).toEqual(tokens.slice(18).map(({ address }) => address))
  expect(second.next).toBeNull()
  expect(track).not.toHaveBeenCalled()
})

const scope = { account: ACCOUNT, chainId: 1 }
const wrappedTransfer = () => event(abi, 'Transfer', [outside, ACCOUNT, 25n])

it('uses the configured-chain adapter and preserves live cursor and notifications during historical replay', async () => {
  const walletCalls = createWalletCallEvidenceRPC(f.connection)
  await expect(walletCalls.rpc(1, 'eth_blockNumber')).rejects.toThrow(
    'Invalid wallet-call evidence RPC request'
  )
  const direct = f.tx(4, { value: '0x1', input: '0x' }, '0x0')
  const incoming = f.tx(5, { from: outside, to: TARGET })
  const transfer = wrappedTransfer()
  f.receipts.get(incoming.hash).logs = [transfer]
  f.bloom(5, transfer)
  f.head(32)
  f.finalized(23)
  const cursor = f.storage.load().main.accountActivityCursors
  expect(await f.scanner.history(scope)).toEqual({
    status: 'partial',
    from: 4,
    to: 23,
    blocks: 20,
    matches: 1
  })
  expect(f.storage.load().main.activity).toMatchObject([
    { outcome: 'failed', observed: { hash: direct.hash } }
  ])

  f.bulk(true)
  f.failCommit(true)
  expect(await f.scanner.history(scope)).toEqual({ status: 'unavailable' })
  expect(f.storage.load().main.activity).toHaveLength(1)
  f.failCommit(false)
  for (const scanner of [f.scanner, createAccountActivityScanner(f.deps)]) {
    expect(await scanner.history(scope)).toEqual({
      status: 'complete',
      from: 4,
      to: 23,
      blocks: 20,
      matches: 2
    })
  }
  expect(f.storage.load().main.activity.map(({ observed }) => observed.hash)).toEqual([
    incoming.hash,
    direct.hash
  ])
  expect(f.storage.load().main.accountActivityCursors).toEqual(cursor)
  expect(f.notifications).toHaveLength(0)
  expect(f.upstream.requests.some(({ payload }) => payload.method === 'eth_getBlockReceipts')).toBe(true)
  expect(f.upstream.requests.some(({ payload }) => payload.method.includes('trace'))).toBe(false)
  expect(await f.scanner.history({ ...scope, before: 4 })).toEqual({
    status: 'complete',
    from: 0,
    to: 3,
    blocks: 4,
    matches: 0
  })
})

it('rejects a finalized anchor change and fences Activity clearing during a history lookup', async () => {
  f.tx(4)
  f.finalized(6)
  f.beforeHeader((number, full, tag) => {
    if (number === 6 && !full && tag !== 'finalized') f.branches.set(6, 3000)
  })
  expect(await f.scanner.history(scope)).toEqual({ status: 'unavailable' })
  expect(f.storage.load().main.activity).toEqual([])
  f.beforeHeader((number, full) => {
    if (number === 1 && full) f.clear()
  })
  expect(await f.scanner.history(scope)).toEqual({ status: 'cleared' })
  expect(f.storage.load().main.activity).toEqual([])
})

it('leaves the live cursor at the last proved block when bulk receipts are incomplete and retries without duplicate alerts', async () => {
  f.tx(3, { value: '0x1', input: '0x' })
  const tx = f.tx(4, { from: outside, to: TARGET })
  const transfer = wrappedTransfer()
  f.receipts.get(tx.hash).logs = [transfer]
  f.bloom(4, transfer)
  f.head(6)
  f.bulk(true, true)
  await expect(f.scanner.scan(1)).rejects.toThrow('Activity event evidence unavailable')
  expect(f.storage.load().main.accountActivityCursors[1].number).toBe(3)
  expect(f.notifications).toHaveLength(1)
  f.bulk(true)
  await f.scanner.scan(1)
  await f.scanner.scan(1)
  const cursor = f.storage.load().main.accountActivityCursors[1]
  expect(cursor.number).toBe(4)
  expect(cursor.incomingTokens).toMatchObject([{ token: TARGET, account: ACCOUNT, blockNumber: 4 }])
  expect(f.notifications).toHaveLength(1)
})

it('discovers relayed onchain approval events during the live scan without treating signatures as allowances', async () => {
  const tx = f.tx(3, { from: outside, to: TARGET })
  const approval = event(erc20Approval, 'Approval', [ACCOUNT, spender, 9999n])
  f.receipts.get(tx.hash).logs = [approval, approval]
  f.bloom(3, approval)
  f.bulk(true)
  f.head(5)
  await f.scanner.scan(1)
  const [candidate] = f.service.list(ACCOUNT)
  expect(candidate).toMatchObject({ status: 'unchecked', spender })
  expect(candidate.amount).toBeUndefined()
  expect(f.storage.load().main.activity).toMatchObject([{ observed: { action: 'approve', hash: tx.hash } }])
  expect(await f.service.refresh(ACCOUNT, [candidate.id])).toMatchObject([
    { status: 'current', amount: '125' }
  ])
  expect(f.service.list(ACCOUNT)).toHaveLength(1)
  expect(f.notifications).toHaveLength(0)
  expect(
    f.upstream.requests.some(
      ({ payload }) =>
        payload.method === 'eth_getLogs' &&
        payload.params[0].topics[0].includes(id('Approval(address,address,uint256)')) &&
        payload.params[0].topics[1].includes(zeroPadValue(ACCOUNT, 32))
    )
  ).toBe(true)
})

it('looks up older contract-scoped events, checks current NFT authority and queues both revocations for review', async () => {
  f.finalized(2000)
  f.head(2002)
  const tx = f.tx(350, { from: outside, to: TARGET })
  const allowanceLog = event(erc20Approval, 'Approval', [ACCOUNT, spender, 0n])
  const tokenLog = event(nft, 'Approval', [ACCOUNT, outside, 42n])
  const operatorLog = event(nft, 'ApprovalForAll', [ACCOUNT, spender, true])
  f.receipts.get(tx.hash).logs = [allowanceLog, tokenLog, operatorLog, tokenLog]
  const unavailable = f.tx(364, { from: outside, to: TARGET })
  f.receipts.get(unavailable.hash).logs = [operatorLog]
  f.receiptTransform((receipt) => (receipt?.transactionHash === unavailable.hash ? null : receipt))
  const lookup = { ...scope, token: TARGET, before: 501 }
  expect(await f.scanner.approvalHistory(lookup)).toEqual({
    status: 'partial',
    from: 0,
    to: 500,
    blocks: 501,
    matches: 3
  })
  expect(f.storage.load().main.activity).toEqual([])
  const entries = f.service.list(ACCOUNT)
  expect(entries).toHaveLength(3)
  const checked = await f.service.refresh(
    ACCOUNT,
    entries.map(({ id }) => id)
  )
  expect(checked).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ status: 'current', amount: '125', spender }),
      expect.objectContaining({ kind: 'nft-token', tokenId: '42', status: 'current', amount: '1', spender }),
      expect.objectContaining({ kind: 'nft-operator', status: 'current', amount: '1', spender })
    ])
  )
  const queued = jest.fn(async () => 'standard-review')
  const revocations = new TokenApprovalRevocations({
    service: f.service,
    canReview: () => true,
    queue: queued
  })
  const tokenApproval = entries.find(({ kind }) => kind === 'nft-token')
  const operator = entries.find(({ kind }) => kind === 'nft-operator')
  for (const { id } of [tokenApproval, operator]) {
    expect(await revocations.request(ACCOUNT, id)).toEqual({
      type: 'transaction',
      account: ACCOUNT,
      handlerId: 'standard-review'
    })
  }
  const [[tokenRevoke, tokenReview], [operatorRevoke, operatorReview]] = queued.mock.calls
  expect(tokenReview).toEqual({ kind: 'nft-token', token: TARGET, tokenId: '42' })
  expect(operatorReview).toEqual({ kind: 'nft-operator', token: TARGET, spender })
  expect(tokenRevoke).toMatchObject({ to: TARGET, from: ACCOUNT, value: '0x0' })
  expect(abi.decodeFunctionData('approve', tokenRevoke.data).toArray()).toEqual([zero, 42n])
  expect(nft.decodeFunctionData('setApprovalForAll', operatorRevoke.data).toArray()).toEqual([spender, false])

  f.service.observeSubmitted(tokenRevoke, hash(100))
  f.service.observeSubmitted(operatorRevoke, hash(101))
  f.nftAuthority({ approved: zero, operator: false })
  await f.service.afterExecution(1, hash(100), 'confirmed')
  await f.service.afterExecution(1, hash(101), 'confirmed')
  expect(f.service.list(ACCOUNT)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'nft-token', status: 'current', amount: '0' }),
      expect.objectContaining({ kind: 'nft-operator', status: 'current', amount: '0' })
    ])
  )
  expect(f.service.list(ACCOUNT)).toHaveLength(3)
  f.nftAuthority({ owner: outside, approved: spender, operator: false })
  await expect(revocations.request(ACCOUNT, tokenApproval.id)).rejects.toThrow('No allowance to revoke')
})

it('does not reintroduce forgotten approvals from an in-flight historical lookup', async () => {
  f.finalized(5)
  const tx = f.tx(3, { from: outside, to: TARGET })
  f.receipts.get(tx.hash).logs = [event(erc20Approval, 'Approval', [ACCOUNT, spender, 100n])]
  f.beforeHeader((number) => {
    if (number === 3) f.service.clear(ACCOUNT)
  })
  expect(await f.scanner.approvalHistory({ ...scope, token: TARGET })).toEqual({ status: 'cleared' })
  expect(f.service.list(ACCOUNT)).toEqual([])
})
