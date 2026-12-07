import { Wallet, verifyTypedData } from 'ethers'
import accounts from '../../main/accounts'
import Account from '../../main/accounts/Account'
import chains from '../../main/chains'
import { onRendererRpc } from '../../main/ipc/renderer'
import { privacyPoolsAction, privacyPoolsView } from '../../main/privacyPools'
import { deploymentBlock } from '../../main/privacyPools/deployments'
import { poolKeyPayload } from '../../main/privacyPools/key'
import { createPoolSession } from '../../main/privacyPools/session'
import HotSignerWorker from '../../main/signers/hot/HotSigner/worker'
import store from '../../main/store'
import { initOrigin, switchOriginChain } from '../../main/store/actions'
import '../../main/rpc'

jest.mock('electron', () => ({ app: { getPath: () => process.env.WREN_E2E_PROFILE } }))
jest.mock('../../main/accounts', () => ({ __esModule: true, default: {} }))
jest.mock('../../main/chains', () =>
  Object.assign(new (require('events').EventEmitter)(), {
    send: jest.fn(),
    connections: { ethereum: { 1: { active: { connected: true } }, 8453: { active: { connected: true } } } }
  })
)
jest.mock('../../main/ipc/renderer', () => ({ onRendererRpc: jest.fn() }))
jest.mock('../../main/nebula', () => () => ({ ready: () => false, once() {} }))
jest.mock('../../main/provider/proxy', () => new (require('events').EventEmitter)())
jest.mock('../../main/reveal', () => ({}))
jest.mock('../../main/signers', () => ({ get: () => mockSigner }))
jest.mock('../../main/store', () => ({
  __esModule: true,
  default: jest.requireActual('../../main/store/__mocks__/index')
}))
jest.mock('../../main/store/persist', () => ({ commitMainState: jest.fn() }))
jest.mock('../../main/windows', () => ({}))
jest.mock('../../main/windows/nav', () => ({}))
jest.mock('../../main/windows/dialog', () => ({}))
jest.mock('../../main/privacyPools/session', () => {
  const session = jest.requireActual('../../main/privacyPools/session')
  return { ...session, createPoolSession: jest.fn(session.createPoolSession) }
})

const wallet = new Wallet(`0x${'4'.repeat(64)}`)
const address = wallet.address.toLowerCase()
const mockSigner = {
  type: 'ring',
  status: 'ok',
  addresses: [address],
  signTypedData: jest.fn((_index, message, callback) =>
    HotSignerWorker.prototype.signTypedData(Buffer.from(wallet.privateKey.slice(2), 'hex'), message, callback)
  )
}
const approveRpc = onRendererRpc.mock.calls.at(-1)[0]
const update = (...args) => {
  const change = args.pop()
  store.set(...args, change(store(...args)))
}
store.initOrigin = (...args) => initOrigin(update, ...args)
store.switchOriginChain = (...args) => switchOriginChain(update, ...args)

it('uses one reviewed unlock across Ethereum and Base and rechecks it after lock or signer change', async () => {
  let request
  const account = Object.assign(Object.create(Account.prototype), {
    id: address,
    address,
    signer: 'test-signer',
    requests: {},
    accounts,
    getSigner: () => mockSigner,
    getRequest: () => request
  })
  const addRequest = jest.fn((req, respond) => {
    request = { ...req, respond }
  })
  Object.assign(accounts, {
    current: () => account,
    get: () => account,
    addRequest,
    getRequestForAccount: () => request,
    getActiveRequestForAccount: () => request,
    rejectRequestForAccount: (_address, _handlerId, error) => request.respond({ error }),
    markRequestResponseSettled: jest.fn(),
    setRequestPending: jest.fn(),
    setRequestSuccess: jest.fn(),
    setRequestError: jest.fn(),
    signTypedData: (_address, message, callback, beforeSign) =>
      Account.prototype.signTypedData.call(account, message, callback, beforeSign)
  })
  store.set('main.networks.ethereum', { 1: { on: true }, 8453: { on: true } })
  store.set('main.permissions', {})
  store.set('main.externalServices', { enabled: false })

  const ethereum = { account: address, chainId: 1 }
  const base = { account: address, chainId: 8453 }
  const hash = `0x${'6'.repeat(64)}`
  const blockHash = `0x${'a'.repeat(64)}`
  const transactionBlock = (chainId) => `0x${(deploymentBlock[chainId] + 97).toString(16)}`
  const gas = { gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00' }
  const l1Fee = '0x1319718a5000'
  let canonicalHash = blockHash
  let headAtReceipt
  let headUnavailable = false
  let baseUnavailable = false
  chains.send.mockImplementation(({ id, method, params }, respond, { id: chainId }) => {
    const block = `0x${(deploymentBlock[chainId] + 100).toString(16)}`
    const receiptBlock = transactionBlock(chainId)
    const rpcResults = {
      eth_chainId: `0x${chainId.toString(16)}`,
      eth_call: `0x${'0'.repeat(64)}`,
      eth_blockNumber: block,
      eth_getBlockByNumber:
        params?.[0] === receiptBlock
          ? { number: receiptBlock, hash: canonicalHash }
          : { number: headAtReceipt ? receiptBlock : block, hash: headAtReceipt ?? `0x${'b'.repeat(64)}` },
      eth_getTransactionReceipt: {
        transactionHash: hash,
        blockNumber: receiptBlock,
        blockHash,
        status: '0x1',
        logs: [],
        ...gas,
        ...(chainId === base.chainId && { l1Fee })
      },
      eth_getLogs: []
    }
    expect(rpcResults).toHaveProperty(method)
    if (headUnavailable && method === 'eth_getBlockByNumber' && params?.[0] === 'latest') {
      respond({ id, jsonrpc: '2.0', error: { code: -32000, message: 'Head unavailable' } })
      return
    }
    if (baseUnavailable && method === 'eth_chainId' && chainId === base.chainId) {
      respond({ id, jsonrpc: '2.0', error: { code: -32000, message: 'RPC unavailable' } })
      return
    }
    respond({ id, jsonrpc: '2.0', result: rpcResults[method] })
  })
  const action = (name, scope) => privacyPoolsAction({ ...scope, action: name }, jest.fn())
  const approve = () => {
    expect(request?.context).toMatchObject({ privacyPoolsKey: true, risks: [] })
    const sender = { send: jest.fn() }
    approveRpc({ sender }, 'unlock', 'approveRequest', {
      type: request.type,
      account: address,
      handlerId: request.handlerId
    })
    expect(sender.send).toHaveBeenCalledWith('main:rpc', 'unlock', null)
  }
  const lastReceipt = async () => {
    const { rpc, receiptDetails } = await createPoolSession.mock.results.at(-1).value
    const receipt = await rpc.waitForTransactionReceipt(hash)
    return { receiptDetails, details: () => receiptDetails(receipt.txHash, receipt.blockNumber) }
  }

  await expect(action('refresh', ethereum)).resolves.toMatchObject({ success: false })
  expect(addRequest).not.toHaveBeenCalled()
  const opened = action('open', ethereum)
  approve()
  await expect(opened).resolves.toMatchObject({ success: true, view: { unlocked: true, synced: true } })
  const { derivation } = createPoolSession.mock.calls[0][0]
  const {
    domain,
    types: { SecretDerivation },
    message
  } = poolKeyPayload(address)
  expect(verifyTypedData(domain, { SecretDerivation }, message, derivation.signature)).toBe(wallet.address)
  const ethereumReceipt = await lastReceipt()
  await expect(ethereumReceipt.details()).resolves.toEqual({
    blockNumber: transactionBlock(ethereum.chainId),
    confirmations: 4,
    ...gas
  })

  expect(privacyPoolsView(base)).toMatchObject({ unlocked: true, synced: false })
  baseUnavailable = true
  await expect(action('refresh', base)).resolves.toMatchObject({ success: false })
  expect(privacyPoolsView(base)).toMatchObject({ unlocked: true, synced: false })
  baseUnavailable = false
  await expect(action('refresh', base)).resolves.toMatchObject({
    success: true,
    view: { unlocked: true, synced: true }
  })

  const { details, receiptDetails } = await lastReceipt()
  const baseReceipt = { blockNumber: transactionBlock(base.chainId), ...gas, l1Fee }
  await expect(details()).resolves.toEqual({ ...baseReceipt, confirmations: 4 })
  headAtReceipt = `0x${'b'.repeat(64)}`
  await expect(details()).rejects.toThrow('Payout receipt block was replaced')
  headAtReceipt = blockHash
  await expect(details()).resolves.toEqual({ ...baseReceipt, confirmations: 1 })
  await expect(receiptDetails(hash, '0x1')).resolves.toEqual({ blockNumber: '0x1' })
  headUnavailable = true
  await expect(details()).resolves.toEqual(baseReceipt)
  canonicalHash = `0x${'c'.repeat(64)}`
  await expect(details()).rejects.toThrow('Payout receipt block was replaced')
  canonicalHash = blockHash
  headAtReceipt = undefined
  headUnavailable = false

  await expect(action('refresh', ethereum)).resolves.toMatchObject({
    success: true,
    view: { unlocked: true, synced: true }
  })
  expect(addRequest).toHaveBeenCalledTimes(1)
  expect(mockSigner.signTypedData).toHaveBeenCalledTimes(1)

  await action('lock', base)
  expect(privacyPoolsView(ethereum).unlocked).toBe(false)
  expect(privacyPoolsView(base).unlocked).toBe(false)
  await expect(action('refresh', base)).resolves.toMatchObject({ success: false })
  expect(addRequest).toHaveBeenCalledTimes(1)

  const reopened = action('open', base)
  expect(addRequest).toHaveBeenCalledTimes(2)
  approve()
  await expect(reopened).resolves.toMatchObject({ success: true, view: { unlocked: true, synced: true } })
  const replacementSigner = { ...mockSigner }
  account.getSigner = () => replacementSigner
  expect(privacyPoolsView(base).unlocked).toBe(false)
  await expect(action('refresh', base)).resolves.toMatchObject({ success: false })
  expect(addRequest).toHaveBeenCalledTimes(2)
})
