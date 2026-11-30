# Transaction preview fallback

Single transactions use `eth_simulateV1` when the configured RPC supports it.
An explicit unsupported-method reply falls back to `eth_call`. Reverts, rate
limits, invalid parameters, and malformed replies remain errors.

## Trace events

After a successful fallback, Wren can collect token events from its existing
`callTracer` request. Execution stays labelled `eth_call`; token details show
**RPC trace** and the block number. The summary uses the existing Estimated
changes section. Broad-approval consent uses these events too.

Execution and traces use the same canonical block hash and reviewed call fields.
Each header lookup takes at most one second within the review deadline.
If headers or hash selectors are unsupported, basic execution can continue
without merged traces. A reorg or execution failure does not trigger a retry
against a different block.

Accepted logs require a matching sender, destination, value, calldata, and gas.
Wren excludes reverted subtrees and retains the execution address for delegate
calls. Ordering uses consistent global indices or validated child-call positions.
Mixed or ambiguous ordering leaves token evidence unavailable.

Collection is bounded to 512 frames, depth 32, 256 logs, 1 MiB of log payload,
and 100 displayed effects. Capped results are marked partial. Missing logs do
not establish that no assets can change. Events describe reported transfers or
approvals, not verified net balances. Existing `eth_simulateV1` effects remain
unchanged. Sequential Wallet Calls still require stateful simulation.
Contract-creation events stay unavailable in this fallback because `eth_call`
does not bind the reviewed creation nonce.

No dependency, injected code, compiler, indexer, or hosted service was added.
The [Geth callTracer reference](https://geth.ethereum.org/docs/developers/evm-tracing/built-in-tracers#calltracer)
describes log collection.

## ZKsync Era call traces

When the configured Era RPC rejects the canonical object selector for
`callTracer`, Wren can try the same block hash as a string for a zero-value
contract call. The HTTP transport can report this rejection as a generic
invalid-parameter error. The trace must still pass the same validation.
Wren checks the bootloader gas and the single matching application
call through the system forwarder. The sender, recipient, calldata, value, and
return data must match the reviewed execution. Wren checks the canonical hash
at that height again after tracing. The execution and trace share the review
deadline.

The Era response contributes application call details only. Token events,
native balance changes, and net proxy slot changes remain unavailable through
this path. Wren can also display a boolean-shaped `eth_call` result as execution
evidence. The return value by itself does not establish asset effects.

## Public endpoint checks

Checked 26 October 2026 with synthetic, zero-value read calls. Compiled Wren
completed a preview on all ten endpoints. These are endpoint measurements;
other providers on the same chain can differ.

| Network         | Endpoint                        | `eth_simulateV1` | Trace result                    |
| --------------- | ------------------------------- | ---------------- | ------------------------------- |
| Ethereum        | ethereum-rpc.publicnode.com     | Available        | Unavailable                     |
| Optimism        | optimism-rpc.publicnode.com     | Available        | Unavailable                     |
| Polygon         | polygon-bor-rpc.publicnode.com  | Available        | Unavailable                     |
| Base            | base-rpc.publicnode.com         | Available        | Unavailable                     |
| Arbitrum One    | arbitrum-one-rpc.publicnode.com | Available        | Unavailable                     |
| Robinhood       | rpc.mainnet.chain.robinhood.com | Available        | Unavailable                     |
| BNB Smart Chain | bsc-dataseed.bnbchain.org       | Available        | Unavailable                     |
| Avalanche C     | api.avax.network/ext/bc/C/rpc   | Unsupported      | Unavailable                     |
| ZKsync Era      | mainnet.era.zksync.io           | Unsupported      | Rejected hash selector          |
| Linea           | rpc.linea.build                 | Unsupported      | Available; uses child positions |

A separate read-only token approval on Linea produced the expected event through
Wren's fallback. No transaction was signed or broadcast. RPCs without usable
simulation or tracing retain limited previews.

Read-only approval calls on 29 November 2026 rechecked Linea, Avalanche,
ZKsync Era, and Ethereum. Linea returned a block-bound approval event.
Avalanche's public RPC supported `eth_call` and declined the simulation and
trace methods tested. The Era endpoint supported the hash-string call trace
format documented in the [Era Debug API](https://docs.zksync.io/zksync-protocol/api/debug-rpc).
Ethereum PublicNode completed `eth_simulateV1`. These results describe the
particular RPCs and requests tested.

### Avalanche and Era asset-effect fixtures

On 30 November 2026, read-only calls used deployed Avalanche USDC and Era WETH
with a synthetic sender. At each endpoint's sampled canonical block, an approval
for seven base units and a zero-amount transfer returned ABI `true`. An
over-balance transfer reverted. The calls went through the configured HTTP RPC
and used no state overrides, signing, or broadcast.

- Avalanche C at block `0x61101ec`. The public RPC returned method-not-found
  for `eth_simulateV1`, `debug_traceCall`, `eth_callDetailed`, `trace_call`, and
  `trace_callMany`. The block-bound execution result carries no asset effects.
- ZKsync Era at block `0x45c454b`. The hash-string call and flat tracers
  returned call frames without logs, even with `withLog: true`. The prestate
  tracer was rejected and there was no opcode or state-diff output. The
  hash-string call trace remains available for matched application calls.

The public previews remain partial. RPCs that supply canonical, validated trace
logs can still contribute reported token effects through the existing fallback.

### Review latency

For single-transaction Era reviews, Wren now starts the bounded header lookup
alongside `eth_simulateV1`. Only an explicit unsupported-method response uses
the header. A configured Era RPC that supports simulation may receive one extra
header read, and its primary result can publish while that read is pending.
Fallback execution and optional evidence retain the same canonical hash checks
and review deadline.

The comparison uses compiled baseline `8402e378` and the compiled change through
the HTTP provider, with seven alternating runs per build on each endpoint. Core
time ends at `onCoreResult`, after execution, allowance, and account-code
evidence. Settled time includes optional traces. The loopback replay uses the
public approval responses and holds each response for 120 ms.

| Endpoint and setup | Median core, baseline → change | Median settled, baseline → change |
| ------------------ | ------------------------------ | --------------------------------- |
| Avalanche replay   | 366 → 365 ms                   | 487 → 487 ms                      |
| Avalanche live     | 276 → 284 ms                   | 294 → 301 ms                      |
| Era replay         | 364 → 244 ms                   | 728 → 607 ms                      |
| Era live           | 635 → 422 ms                   | 1273 → 1059 ms                    |

Each approval review used the same number of RPC calls across builds. An
initial trial also overlapped the Avalanche header lookup and had mixed live
results. The final change applies the overlap only to Era.

To reproduce the read-only probe and timing comparison, compile both revisions
and run these commands from the candidate worktree. Pass `--live` to use the
public RPCs in the comparison.

```sh
node scripts/probe-simulation-rpcs.mjs > compiled/public-rpc.json
NODE_ENV=test node scripts/compare-simulation-fallback.mjs \
  compiled/public-rpc.json /path/to/baseline/compiled compiled
```

The focused run passed 66 HTTP E2E cases across fallback, provider review,
signed broadcast, approval broadcast, and Wallet Calls. It verified that the
Era header and simulation requests overlap, eligible traces remain bound to
the reviewed request, and a pending header cannot delay the primary result.
The four related main-process suites passed 568 cases. The build and lint also
passed. Local RPC transcripts, timing samples, and test logs are retained in
`.git/simulation-fallback/20261130-rpc-asset-effects/`.

## Verification

Run `npm run test:e2e` for isolated HTTP RPC integration cases. They cover method
errors, canonical snapshots, unchanged call fields, reverts, emitters, ordering,
missing evidence, caps, deadlines, canonical Era call traces, in-flight edits,
and the Wallet Calls boundary. The suite writes
`compiled/simulation-fallback-e2e.json`; retain its Jest result with that artifact.

Four additional cases ran compiled Wren against isolated Geth 1.17.10: nested
logs, child reverts, root reverts, and delegate-call emitters. Synthetic state
overrides supplied fixtures only; no deployment or broadcast was used. The image
was pinned to `ethereum/client-go@sha256:5015dcab74ec5c9ef6584ada930ea353264a1c4e72383f256802e3178e10918c`.
Renderer checks cover the summary and details at 100%, 125%, and 150%.
Local transcripts, source hashes, and screenshots are retained in
`.git/simulation-fallback/20261026/`.

## Why sender-code simulation was rejected

A relay inserted into the sender changes observable code and execution costs.
Our earlier EVM fixture sent 7 Wei directly and nothing through the relay because
the target inspected its caller's code. Balance measurements also warmed state
and changed gas behaviour. [State overrides](https://geth.ethereum.org/docs/interacting-with-geth/rpc/objects#state-override-set)
are useful for controlled fixtures, but altered execution cannot establish the
original transaction's effects. [Access lists](https://geth.ethereum.org/docs/interacting-with-geth/rpc/ns-eth#eth_createaccesslist)
report touched state, not complete asset changes.
