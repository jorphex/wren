import { TransactionFactory } from '@ethereumjs/tx'
import { GasFeesSource } from '../../../../../resources/domain/transaction'
import type { SuiteDevice as TrezorDevice } from '../../../../../main/signers/trezor/bridge'

import { Derivation } from '../../../../../main/signers/Signer/derive'
import { USER_REJECTED_REQUEST } from '../../../../../main/signers/errors'
import Trezor, { Status } from '../../../../../main/signers/trezor/Trezor'
import TrezorBridge, { DeviceError } from '../../../../../main/signers/trezor/bridge'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: Error) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })

  return { promise, resolve, reject }
}

const device = { path: 'trezor-test-path', features: undefined } as TrezorDevice
const rawTransaction = {
  gasFeesSource: GasFeesSource.Frame,
  nonce: '0x1',
  gasPrice: '0x1',
  gasLimit: '0x5208',
  to: '0x2222222222222222222222222222222222222222',
  value: '0x0',
  data: '0x',
  chainId: '0x1',
  type: '0x0'
}
const signedFixture = TransactionFactory.fromTxData(rawTransaction).sign(Buffer.alloc(32, 1))
const transactionSignature = {
  v: signedFixture.v!.toString(16),
  r: signedFixture.r!.toString(16),
  s: signedFixture.s!.toString(16)
}

function createSigner() {
  const signer = new Trezor(device.path)
  signer.derivation = Derivation.standard
  signer.device = device
  signer.status = Status.OK
  return signer
}

describe('Trezor lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.restoreAllMocks()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('calls address verification back once when the device answers after the timeout', async () => {
    const address = deferred<string>()
    jest.spyOn(TrezorBridge, 'getAddress').mockReturnValue(address.promise)
    const signer = createSigner()
    const callback = jest.fn()

    const verification = signer.verifyAddress(0, '0xabc', true, callback)
    await Promise.resolve()

    jest.advanceTimersByTime(60_000)

    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback.mock.calls[0][0]).toEqual(new Error('Address verification timed out'))

    address.resolve('0xabc')
    await verification

    expect(callback).toHaveBeenCalledTimes(1)
    signer.close()
  })

  it('cancels an outstanding verification exactly once when the signer closes', async () => {
    const address = deferred<string>()
    jest.spyOn(TrezorBridge, 'getAddress').mockReturnValue(address.promise)
    const signer = createSigner()
    const callback = jest.fn()

    const verification = signer.verifyAddress(0, '0xabc', true, callback)
    await Promise.resolve()
    signer.close()

    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback.mock.calls[0][0]).toEqual(new Error('Trezor signer closed'))

    address.resolve('0xabc')
    await verification
    jest.advanceTimersByTime(60_000)

    expect(callback).toHaveBeenCalledTimes(1)
  })

  it('does not apply device metadata after close invalidates an open', async () => {
    const features = deferred<{
      model: string
      major_version: number
      minor_version: number
      patch_version: number
    }>()
    jest.spyOn(TrezorBridge, 'getFeatures').mockReturnValue(features.promise)
    const signer = new Trezor(device.path)
    signer.derivation = Derivation.standard
    const updates = jest.fn()
    signer.on('update', updates)

    const opening = signer.open(device)
    await Promise.resolve()
    signer.close()
    features.resolve({ model: 'T', major_version: 2, minor_version: 8, patch_version: 10 })
    await opening

    expect(signer.model).toBe('')
    expect(updates).toHaveBeenCalledTimes(1)
  })

  it('ignores duplicate account-derivation callbacks', async () => {
    jest.spyOn(TrezorBridge, 'getPublicKey').mockResolvedValue({
      publicKey: 'public-key',
      chainCode: 'chain-code'
    })
    jest.spyOn(TrezorBridge, 'getAddress').mockResolvedValue('0xabc')
    const signer = createSigner()
    signer.deriveHDAccounts = (_publicKey, _chainCode, callback) => {
      callback(null, ['0xabc'])
      callback(null, ['0xdef'])
    }

    await signer.deriveAddresses()

    expect(signer.addresses).toEqual(['0xabc'])
    expect(signer.status).toBe(Status.OK)
    signer.close()
  })

  it('publishes a recoverable derivation-failure state', async () => {
    jest
      .spyOn(TrezorBridge, 'getPublicKey')
      .mockRejectedValue(new DeviceError('Public key unavailable', 'Device_Disconnected'))
    const signer = createSigner()

    await signer.deriveAddresses()

    expect(signer.status).toBe(Status.DERIVATION_FAILED)
    signer.close()
  })

  it('publishes the strict-safety state for a forbidden derivation path', async () => {
    jest
      .spyOn(TrezorBridge, 'getPublicKey')
      .mockRejectedValue(new DeviceError('Forbidden key path requested by host', 'Failure_DataError'))
    const signer = createSigner()

    await signer.deriveAddresses()

    expect(signer.status).toBe(Status.SAFETY_CHECKS)
    signer.close()
  })

  it('does not apply a derivation result after the signer closes', async () => {
    const publicKey = deferred<{ publicKey: string; chainCode: string }>()
    jest.spyOn(TrezorBridge, 'getPublicKey').mockReturnValue(publicKey.promise)
    const signer = createSigner()
    const updates = jest.fn()
    signer.on('update', updates)

    const derivation = signer.deriveAddresses()
    await Promise.resolve()
    expect(updates).toHaveBeenCalledTimes(1)

    signer.close()
    publicKey.resolve({ publicKey: 'public-key', chainCode: 'chain-code' })
    await derivation

    expect(signer.addresses).toEqual([])
    expect(updates).toHaveBeenCalledTimes(1)
  })

  it('accepts a device session update for the same physical path during derivation', async () => {
    const publicKey = deferred<{ publicKey: string; chainCode: string }>()
    jest.spyOn(TrezorBridge, 'getPublicKey').mockReturnValue(publicKey.promise)
    jest.spyOn(TrezorBridge, 'getAddress').mockResolvedValue('0xabc')
    const signer = createSigner()
    signer.deriveHDAccounts = (_publicKey, _chainCode, callback) => callback(null, ['0xabc'])

    const derivation = signer.deriveAddresses()
    await Promise.resolve()
    signer.device = { ...device, state: 'updated-session' } as TrezorDevice
    publicKey.resolve({ publicKey: 'public-key', chainCode: 'chain-code' })
    await derivation

    expect(signer.addresses).toEqual(['0xabc'])
    expect(signer.status).toBe(Status.OK)
    signer.close()
  })

  it('restores the status after a foreground request completes', async () => {
    const signature = deferred<string>()
    jest.spyOn(TrezorBridge, 'signMessage').mockReturnValue(signature.promise)
    const signer = createSigner()
    const callback = jest.fn()

    const signing = signer.signMessage(0, '0x12', callback)
    await Promise.resolve()
    expect(signer.hasActiveSigningOperation()).toBe(true)
    signer.status = Status.LOADING

    signature.resolve('abcd')
    await signing

    expect(signer.status).toBe(Status.OK)
    expect(callback).toHaveBeenCalledTimes(1)
    expect(signer.hasActiveSigningOperation()).toBe(false)
    signer.close()
  })

  it('tracks typed-data signing for prompt-dismissal safety', async () => {
    const signature = deferred<string>()
    jest.spyOn(TrezorBridge, 'signTypedData').mockReturnValue(signature.promise)
    const signer = createSigner()
    const callback = jest.fn()
    const typedMessage = {
      version: 'V4',
      data: {
        types: { EIP712Domain: [], Message: [] },
        primaryType: 'Message',
        domain: {},
        message: {}
      }
    } as Parameters<Trezor['signTypedData']>[1]

    const signing = signer.signTypedData(0, typedMessage, callback)
    await Promise.resolve()
    expect(signer.hasActiveSigningOperation()).toBe(true)

    signature.resolve('abcd')
    await signing

    expect(callback).toHaveBeenCalledTimes(1)
    expect(signer.hasActiveSigningOperation()).toBe(false)
    signer.close()
  })

  it('maps a device rejection to the provider rejection code', async () => {
    jest
      .spyOn(TrezorBridge, 'signMessage')
      .mockRejectedValue(new DeviceError('Action cancelled by user', 'Failure_ActionCancelled'))
    const signer = createSigner()
    const callback = jest.fn()

    await signer.signMessage(0, '0x12', callback)

    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback.mock.calls[0][0]).toMatchObject({
      name: 'SignerUserRejectedError',
      code: USER_REJECTED_REQUEST
    })
    signer.close()
  })

  it('reports queued and device-waiting transaction phases from real dispatch boundaries', async () => {
    jest
      .spyOn(TrezorBridge, 'signTransaction')
      .mockImplementation(async (_device, _path, _tx, onDispatch) => {
        onDispatch?.()
        return transactionSignature
      })
    const signer = createSigner()
    signer.addresses = [signedFixture.getSenderAddress().toString()]
    const callback = jest.fn()
    const onPhase = jest.fn()

    await signer.signTransaction(0, rawTransaction, callback, onPhase)

    expect(onPhase.mock.calls.map(([phase]) => phase)).toEqual(['queued', 'waiting'])
    expect(callback).toHaveBeenCalledWith(null, expect.stringMatching(/^0x/))
    signer.close()
  })

  it('cancels a queued transaction without cancelling an unrelated active bridge request', async () => {
    const dispatchGate = deferred<void>()
    jest
      .spyOn(TrezorBridge, 'signTransaction')
      .mockImplementation(async (_device, _path, _tx, onDispatch) => {
        await dispatchGate.promise
        onDispatch?.()
        return transactionSignature
      })
    const cancel = jest.spyOn(TrezorBridge, 'cancelCurrentRequest').mockImplementation(() => undefined)
    const signer = createSigner()
    const callback = jest.fn()
    const onPhase = jest.fn()
    const controller = new AbortController()
    const signing = signer.signTransaction(0, rawTransaction, callback, onPhase, controller.signal)
    await Promise.resolve()
    await Promise.resolve()

    controller.abort()
    expect(cancel).not.toHaveBeenCalled()
    dispatchGate.resolve(undefined)
    await signing

    expect(onPhase).toHaveBeenCalledWith('queued')
    expect(onPhase).not.toHaveBeenCalledWith('waiting')
    expect(callback.mock.calls[0][0]).toMatchObject({ code: USER_REJECTED_REQUEST })
    signer.close()
  })

  it('cancels the active Trezor prompt and rejects a late signature result', async () => {
    const signature = deferred<typeof transactionSignature>()
    const aborted = jest.fn()
    jest
      .spyOn(TrezorBridge, 'signTransaction')
      .mockImplementation(async (_device, _path, _tx, onDispatch, signal) => {
        signal?.addEventListener('abort', aborted)
        onDispatch?.()
        return signature.promise
      })
    const signer = createSigner()
    const callback = jest.fn()
    const onPhase = jest.fn()
    const controller = new AbortController()
    const signing = signer.signTransaction(0, rawTransaction, callback, onPhase, controller.signal)
    await Promise.resolve()
    await Promise.resolve()

    expect(signer.hasActiveSigningOperation()).toBe(true)
    expect(onPhase).toHaveBeenCalledWith('waiting')
    controller.abort()
    expect(aborted).toHaveBeenCalledTimes(1)
    signature.resolve(transactionSignature)
    await signing

    expect(callback.mock.calls[0][0]).toMatchObject({ code: USER_REJECTED_REQUEST })
    expect(callback.mock.calls[0][1]).toBeUndefined()
    expect(signer.hasActiveSigningOperation()).toBe(false)
    signer.close()
  })

  it('declines the second account on a shared Trezor without interrupting the first prompt', async () => {
    const firstAnswer = deferred<typeof transactionSignature>()
    const first = new AbortController()
    const second = new AbortController()
    const signer = createSigner()
    signer.addresses = [signedFixture.getSenderAddress().toString(), rawTransaction.to]
    const firstDone = jest.fn()
    const secondDone = jest.fn()
    const firstInterrupted = jest.fn()
    jest
      .spyOn(TrezorBridge, 'signTransaction')
      .mockImplementationOnce(async (_device, _path, _tx, dispatch, signal) => {
        signal?.addEventListener('abort', firstInterrupted)
        dispatch?.()
        return firstAnswer.promise
      })
      .mockImplementationOnce(async (_device, _path, _tx, dispatch) => {
        await firstAnswer.promise
        dispatch?.()
        return transactionSignature
      })
    const active = signer.signTransaction(0, rawTransaction, firstDone, undefined, first.signal)
    const queued = signer.signTransaction(1, rawTransaction, secondDone, undefined, second.signal)
    second.abort()
    firstAnswer.resolve(transactionSignature)
    await Promise.all([active, queued])

    expect(firstInterrupted).not.toHaveBeenCalled()
    expect(firstDone).toHaveBeenCalledWith(null, expect.stringMatching(/^0x/))
    expect(secondDone.mock.calls[0][0]).toMatchObject({ code: USER_REJECTED_REQUEST })
    signer.close()
  })
})
