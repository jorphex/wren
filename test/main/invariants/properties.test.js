import { FeeMarketEIP1559Transaction, Transaction } from '@ethereumjs/tx'
import { Common } from '@ethereumjs/common'
import { addHexPrefix, privateToAddress } from '@ethereumjs/util'

import { MAX_UINT256, parseRpcQuantity, toRpcQuantity } from '../../../resources/domain/transaction/quantity'
import {
  transactionSigningIntent,
  verifySignedTransaction
} from '../../../main/transaction/signedTransaction'
import { calculateNativeMax, sameNativeMaxEvidence } from '../../../resources/domain/send/max'
import {
  assertTransactionFunding,
  transactionFundingEvidence
} from '../../../resources/domain/transaction/funding'
import { assessOutboundAddresses, recordOutboundAddresses } from '../../../main/addressSafety'
import { getPermit2Authority } from '../../../main/signatures/permit2'
import { parseErc20ApprovalIntent } from '../../../resources/domain/transaction/allowance'
import { shieldAmountError } from '../../../resources/domain/privacyPoolAmounts'

// Deterministic seeded PRNG (Mulberry32) so property tests are fast and 100% reproducible.
const createRng = (seed) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const randomHex = (rng, nibbles) => {
  const chars = '0123456789abcdef'
  let out = ''
  for (let i = 0; i < nibbles; i++) out += chars[Math.floor(rng() * 16)]
  return out
}

const randomBigInt = (rng, maxBits) => {
  const bits = Math.max(1, Math.floor(rng() * maxBits) + 1)
  const nibbles = Math.ceil(bits / 4)
  const raw = BigInt(`0x${randomHex(rng, nibbles)}`)
  const mask = (1n << BigInt(bits)) - 1n
  return raw & mask
}

const randomAddress = (rng) => `0x${randomHex(rng, 40)}`

const randomizeHexCase = (rng, hex) =>
  `0x${hex
    .slice(2)
    .split('')
    .map((ch) => (rng() < 0.5 ? ch.toUpperCase() : ch.toLowerCase()))
    .join('')}`

describe('Security & domain property tests', () => {
  test('RPC quantity round-trips bijectively on [0, MAX_UINT256] and rejects non-canonical inputs', () => {
    const rng = createRng(0x51a70001)
    const boundaries = [0n, 1n, 15n, 16n, (1n << 48n) - 1n, (1n << 160n) - 1n, MAX_UINT256 - 1n, MAX_UINT256]

    for (const value of boundaries) {
      const encoded = toRpcQuantity(value)
      expect(parseRpcQuantity(encoded)).toBe(value)
      expect(parseRpcQuantity(randomizeHexCase(rng, encoded))).toBe(value)
    }

    for (let i = 0; i < 250; i++) {
      const value = randomBigInt(rng, 256)
      const encoded = toRpcQuantity(value)
      expect(encoded).toMatch(/^0x(0|[1-9a-f][0-9a-f]*)$/)
      expect(parseRpcQuantity(encoded)).toBe(value)
      expect(parseRpcQuantity(randomizeHexCase(rng, encoded))).toBe(value)
      // Leading zero padding on any non-zero quantity must be rejected.
      if (value > 0n) {
        expect(parseRpcQuantity(`0x0${encoded.slice(2)}`)).toBeUndefined()
      }
    }

    expect(parseRpcQuantity('0x00')).toBeUndefined()
    expect(parseRpcQuantity('0x')).toBeUndefined()
    expect(parseRpcQuantity('-0x1')).toBeUndefined()
    expect(parseRpcQuantity(`0x${(MAX_UINT256 + 1n).toString(16)}`)).toBeUndefined()
  })

  test('verifySignedTransaction accepts matching signed txs and rejects any field or RLP tampering', () => {
    const rng = createRng(0x51a70002)
    const privateKey = Buffer.from('11'.repeat(32), 'hex')
    const from = addHexPrefix(Buffer.from(privateToAddress(privateKey)).toString('hex')).toLowerCase()

    for (let i = 0; i < 30; i++) {
      const chainId = [1, 10, 137, 8453, 42161][i % 5]
      const nonce = toRpcQuantity(BigInt(Math.floor(rng() * 1000)))
      const gasLimit = toRpcQuantity(21000n + BigInt(Math.floor(rng() * 100000)))
      const maxPriorityFeePerGas = toRpcQuantity(1_000_000_000n + BigInt(Math.floor(rng() * 5_000_000_000)))
      const maxFeePerGas = toRpcQuantity(
        BigInt(maxPriorityFeePerGas) + BigInt(Math.floor(rng() * 20_000_000_000))
      )
      const value = toRpcQuantity(randomBigInt(rng, 64))
      const to = randomAddress(rng)
      const txData = {
        from,
        to,
        chainId: toRpcQuantity(BigInt(chainId)),
        type: '0x2',
        nonce,
        gasLimit,
        maxPriorityFeePerGas,
        maxFeePerGas,
        value,
        data: '0x'
      }

      const intent = transactionSigningIntent(txData)
      const common = Common.custom({ chainId })
      const signed = FeeMarketEIP1559Transaction.fromTxData(
        {
          chainId,
          nonce: BigInt(nonce),
          gasLimit: BigInt(gasLimit),
          maxPriorityFeePerGas: BigInt(maxPriorityFeePerGas),
          maxFeePerGas: BigInt(maxFeePerGas),
          to,
          value: BigInt(value),
          data: '0x'
        },
        { common }
      ).sign(privateKey)
      const raw = addHexPrefix(Buffer.from(signed.serialize()).toString('hex'))

      expect(verifySignedTransaction(raw, intent)).toBe(raw.toLowerCase())

      // Trailing byte (non-canonical RLP) must be rejected.
      expect(() => verifySignedTransaction(`${raw}00`, intent)).toThrow()

      // Mutated value must fail intent digest verification.
      const tampered = FeeMarketEIP1559Transaction.fromTxData(
        {
          chainId,
          nonce: BigInt(nonce),
          gasLimit: BigInt(gasLimit),
          maxPriorityFeePerGas: BigInt(maxPriorityFeePerGas),
          maxFeePerGas: BigInt(maxFeePerGas),
          to,
          value: BigInt(value) + 1n,
          data: '0x'
        },
        { common }
      ).sign(privateKey)
      expect(() =>
        verifySignedTransaction(addHexPrefix(Buffer.from(tampered.serialize()).toString('hex')), intent)
      ).toThrow()
    }

    // Legacy non-EIP-155 (no replay protection) must be rejected.
    const legacyCommon = Common.custom({ chainId: 1 }, { hardfork: 'homestead' })
    const legacyTx = {
      from,
      to: randomAddress(rng),
      chainId: '0x1',
      type: '0x0',
      nonce: '0x0',
      gasLimit: '0x5208',
      gasPrice: '0x3b9aca00',
      value: '0x1',
      data: '0x'
    }
    const legacyIntent = transactionSigningIntent(legacyTx)
    const unprotected = Transaction.fromTxData(
      { nonce: 0n, gasLimit: 21000n, gasPrice: 1_000_000_000n, to: legacyTx.to, value: 1n, data: '0x' },
      { common: legacyCommon }
    ).sign(privateKey)
    expect(() =>
      verifySignedTransaction(
        addHexPrefix(Buffer.from(unprotected.serialize()).toString('hex')),
        legacyIntent
      )
    ).toThrow()
  })

  test('calculateNativeMax conserves balance exactly and sameNativeMaxEvidence is case-insensitive', () => {
    const rng = createRng(0x51a70003)

    for (let i = 0; i < 200; i++) {
      const gasLimit = 21000n + randomBigInt(rng, 20)
      const feePerGas = 1n + randomBigInt(rng, 40)
      const priorityFee = rng() < 0.5 ? feePerGas : randomBigInt(rng, 40) % (feePerGas + 1n)
      const l1Fee = rng() < 0.4 ? 0n : randomBigInt(rng, 48)
      const executionFee = gasLimit * feePerGas
      const total = executionFee + l1Fee
      const extra = 1n + randomBigInt(rng, 64)
      const balance = total + extra
      const isLegacy = i % 2 === 0

      const evidence = {
        balance: toRpcQuantity(balance),
        gasLimit: toRpcQuantity(gasLimit),
        l1Fee: toRpcQuantity(l1Fee),
        nonce: toRpcQuantity(BigInt(i)),
        fee: isLegacy
          ? { feeModel: 'legacy', gasPrice: toRpcQuantity(feePerGas) }
          : {
              feeModel: 'eip1559',
              maxFeePerGas: toRpcQuantity(feePerGas),
              maxPriorityFeePerGas: toRpcQuantity(priorityFee)
            }
      }

      const result = calculateNativeMax(evidence)
      expect(BigInt(result.amount)).toBe(extra)
      expect(BigInt(result.amount) + BigInt(result.reserve.total)).toBe(balance)
      expect(BigInt(result.reserve.executionFee) + BigInt(result.reserve.l1Fee)).toBe(
        BigInt(result.reserve.total)
      )
      expect(BigInt(result.amount) > 0n).toBe(true)

      // Hex casing differences in evidence must compare equal.
      const mixedCase = {
        balance: randomizeHexCase(rng, evidence.balance),
        gasLimit: randomizeHexCase(rng, evidence.gasLimit),
        l1Fee: randomizeHexCase(rng, evidence.l1Fee),
        nonce: randomizeHexCase(rng, evidence.nonce),
        fee: isLegacy
          ? { feeModel: 'legacy', gasPrice: randomizeHexCase(rng, evidence.fee.gasPrice) }
          : {
              feeModel: 'eip1559',
              maxFeePerGas: randomizeHexCase(rng, evidence.fee.maxFeePerGas),
              maxPriorityFeePerGas: randomizeHexCase(rng, evidence.fee.maxPriorityFeePerGas)
            }
      }
      expect(sameNativeMaxEvidence(evidence, mixedCase)).toBe(true)
      expect(sameNativeMaxEvidence(mixedCase, evidence)).toBe(true)

      // Insufficient balance (balance <= total) must throw.
      expect(() => calculateNativeMax({ ...evidence, balance: toRpcQuantity(total) })).toThrow()

      // Funding invariant: assertTransactionFunding passes iff available >= value + total.
      const tx = {
        type: isLegacy ? '0x0' : '0x2',
        value: toRpcQuantity(extra),
        gasLimit: evidence.gasLimit,
        ...(isLegacy
          ? { gasPrice: evidence.fee.gasPrice }
          : {
              maxFeePerGas: evidence.fee.maxFeePerGas,
              maxPriorityFeePerGas: evidence.fee.maxPriorityFeePerGas
            })
      }
      const exact = assertTransactionFunding(tx, toRpcQuantity(balance), evidence.l1Fee)
      expect(exact.missing).toBe('0x0')
      const short = transactionFundingEvidence(tx, toRpcQuantity(balance - 1n), evidence.l1Fee)
      expect(short.missing).toBe('0x1')
      expect(() => assertTransactionFunding(tx, toRpcQuantity(balance - 1n), evidence.l1Fee)).toThrow()
    }
  })

  test('addressSafety preserves exact-match precedence, profile isolation, and lookalike boundaries', () => {
    const rng = createRng(0x51a70004)
    const profileA = '11111111-1111-4111-8111-111111111111'
    const profileB = '22222222-2222-4222-8222-222222222222'
    let memory = {}

    const recorded = []
    for (let i = 0; i < 40; i++) {
      const addr = randomAddress(rng)
      recorded.push(addr)
      memory = recordOutboundAddresses(memory, profileA, [addr], 1_700_000_000_000 + i)
    }

    // Exact-match precedence (case-insensitive) and profile isolation.
    for (const addr of recorded) {
      const mixed = randomizeHexCase(rng, addr)
      const resA = assessOutboundAddresses(memory, profileA, [mixed], 1_700_000_100_000)
      expect(resA.targets).toHaveLength(1)
      expect(resA.targets[0].state).toBe('previous')

      // Cross-profile exact digest isolation: same memory under another instanceId cannot confirm 'previous'.
      const resB = assessOutboundAddresses(memory, profileB, [mixed], 1_700_000_100_000)
      expect(resB.targets).toHaveLength(1)
      expect(resB.targets[0].state).not.toBe('previous')

      // Contiguous 4-prefix + 3-suffix lookalike of a recorded address must flag 'lookalike'.
      const raw = addr.slice(2)
      const flippedTail = ((parseInt(raw[36], 16) ^ 1) & 0xf).toString(16)
      const flippedMid = ((parseInt(raw[10], 16) ^ 1) & 0xf).toString(16)
      const lookalike = `0x${raw.slice(0, 4)}${raw.slice(4, 10)}${flippedMid}${raw.slice(11, 36)}${flippedTail}${raw.slice(37)}`
      if (lookalike.toLowerCase() !== addr.toLowerCase()) {
        const resLookalike = assessOutboundAddresses(memory, profileA, [lookalike], 1_700_000_100_000)
        expect(resLookalike.targets[0].state).toBe('lookalike')
      }
    }
  })

  test('ERC-20 approve calldata rejects dirty upper address bytes and Permit2 enforces uint160/uint48/uint256 bounds', () => {
    const rng = createRng(0x51a70005)
    const selector = '0x095ea7b3'

    for (let i = 0; i < 100; i++) {
      const spender = randomAddress(rng)
      const amount = randomBigInt(rng, 256)
      const cleanWord = `000000000000000000000000${spender.slice(2)}`
      const amountWord = amount.toString(16).padStart(64, '0')
      const parsed = parseErc20ApprovalIntent(`${selector}${cleanWord}${amountWord}`)
      expect(parsed).toEqual({
        spender: spender.toLowerCase(),
        amount: amount.toString(10)
      })

      // Dirty upper 12 bytes in spender slot must be rejected.
      const dirtyPrefix = `000000000000000000000001`
      expect(
        parseErc20ApprovalIntent(`${selector}${dirtyPrefix}${spender.slice(2)}${amountWord}`)
      ).toBeUndefined()
    }

    const basePermitSingle = (amount, expiration, sigDeadline = '1700000000') => ({
      version: 'V4',
      data: {
        domain: {
          name: 'Permit2',
          chainId: 1,
          verifyingContract: '0x000000000022d473030f116ddee9f6b43ac78ba3'
        },
        primaryType: 'PermitSingle',
        types: {
          EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' }
          ],
          PermitSingle: [
            { name: 'details', type: 'PermitDetails' },
            { name: 'spender', type: 'address' },
            { name: 'sigDeadline', type: 'uint256' }
          ],
          PermitDetails: [
            { name: 'token', type: 'address' },
            { name: 'amount', type: 'uint160' },
            { name: 'expiration', type: 'uint48' },
            { name: 'nonce', type: 'uint48' }
          ]
        },
        message: {
          details: {
            token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
            amount,
            expiration,
            nonce: '0'
          },
          spender: '0x1111111111111111111111111111111111111111',
          sigDeadline
        }
      }
    })

    const maxUint160 = (1n << 160n) - 1n
    const maxUint48 = (1n << 48n) - 1n
    expect(
      getPermit2Authority(basePermitSingle(maxUint160.toString(), maxUint48.toString()))?.maximumAmount
    ).toBe(true)
    expect(getPermit2Authority(basePermitSingle((maxUint160 + 1n).toString(), '100'))).toBeUndefined()
    expect(getPermit2Authority(basePermitSingle('100', (maxUint48 + 1n).toString()))).toBeUndefined()
    expect(getPermit2Authority(basePermitSingle('100', '100', (MAX_UINT256 + 1n).toString()))).toBeUndefined()
  })

  test('Privacy Pools shieldAmountError matches exact domain bounds across ETH and USDC', () => {
    const rng = createRng(0x51a70006)
    const maxUint128 = (1n << 128n) - 1n

    for (let i = 0; i < 200; i++) {
      const asset = i % 2 === 0 ? 'ETH' : 'USDC'
      const minimum = 1n + randomBigInt(rng, 24)
      const balance = randomBigInt(rng, 32)
      const hasGasBalance = rng() > 0.2
      const candidates = [0n, minimum - 1n, minimum, balance, balance + 1n, maxUint128, maxUint128 + 1n]
      const value = candidates[Math.floor(rng() * candidates.length)]

      const err = shieldAmountError(asset, value.toString(10), {
        balance: balance.toString(10),
        minimum: minimum.toString(10),
        hasGasBalance
      })

      const shouldBeValid =
        hasGasBalance &&
        value > 0n &&
        value <= maxUint128 &&
        value >= minimum &&
        (asset === 'ETH' ? value < balance : value <= balance)

      expect(err === undefined).toBe(shouldBeValid)
    }
  })
})
