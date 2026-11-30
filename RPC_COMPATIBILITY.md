# RPC Compatibility Reference

This reference describes Wren’s local JSON-RPC and EIP-1193 provider for app
developers. The [browser companion](https://github.com/jorphex/wren-companion)
is documented separately.

## Navigation

- [Scope and routes](#scope-and-routes)
- [Wallet-owned methods](#wallet-owned-methods)
- [Activity and approval evidence](#activity-and-approval-evidence)
- [Forwarded methods](#forwarded-methods)
- [Routing and errors](#routing-and-errors)
- [Events and subscriptions](#events-and-subscriptions)
- [Transport and origin boundaries](#transport-and-origin-boundaries)

## Scope and routes

Wren serves browser-compatible JSON-RPC on:

```text
http://127.0.0.1:1248/
ws://127.0.0.1:1248/
```

Root routes require a canonical HTTP(S), WS(S), or browser-extension `Origin`.
The asserted origin is compatibility metadata, not process authentication.
Originless native and CLI clients must use the authenticated protocol-3 routes
described in [Transport and origin boundaries](#transport-and-origin-boundaries).
Unknown routes, malformed origins, reserved internal labels, and protocol-version
mismatches fail before provider dispatch or consent UI. See the [Threat Model](THREAT_MODEL.md).

Wren either owns a method listed below or forwards it to the configured RPC for
the selected chain.

## Wallet-owned methods

| Area         | Methods                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| Accounts     | `eth_accounts`, `eth_requestAccounts`, `eth_coinbase`                                                        |
| Permissions  | `wallet_getPermissions`, `wallet_requestPermissions`                                                         |
| Transactions | `eth_sendTransaction`                                                                                        |
| Signing      | `personal_sign`, `eth_sign`, `personal_ecRecover`, `eth_signTypedData`, `eth_signTypedData_v1`, `_v3`, `_v4` |
| Chains       | `wallet_addEthereumChain`, `wallet_switchEthereumChain`, `wallet_getEthereumChains`                          |
| Assets       | `wallet_watchAsset`, `wallet_getAssets`                                                                      |
| Wallet calls | `wallet_sendCalls`, `wallet_getCallsStatus`, `wallet_showCallsStatus`, `wallet_getCapabilities`              |
| Identity     | `eth_chainId`, `net_version`, `web3_clientVersion`                                                           |

### Accounts

`eth_accounts` and `eth_coinbase` do not prompt. Before permission they return
`[]` and `null`. `eth_requestAccounts` requests access. After permission, all
expose only the selected Wren account. Watch-only accounts can read but cannot
sign.

### Permissions

EIP-2255 `eth_accounts` with a Wren-issued finite caveat that binds the
selected account, permitted wallet methods, enabled-chain snapshot, invoker
identity, and 30-day expiry. A bounded `requiredMethods` hint checks signer
compatibility before prompting. It does not widen the persisted grant. Users
may separately configure local account/invoker/chain guardrails; these never
widen the EIP-2255 grant and are not disclosed as a dapp capability.

### Transactions

For transaction preview fallbacks and tested RPC support, see
[Simulation fallback](SIMULATION_FALLBACK.md).

Normalizes, decodes, checks, simulates, reviews, signs, and broadcasts legacy,
type-1, and type-2 transactions. Immediately before invoking a signer, Wren
checks the configured RPC's pending native balance against value plus the
reviewed worst-case execution fee and any available Optimism L1 data fee. A
shortfall retains the original request with exact evidence, funding-address
copy/QR actions, and an explicit fee/balance/simulation recheck. Dashboard
native Max is not an RPC extension.

Its opaque quote can be used once and expires after 60 seconds. The quote
binds the account, chain, recipient, pending nonce and balance, gas, and
Optimism fee evidence. Wren checks it again before queueing and signing. Speed
Up and Cancel open a new review and keep the saved gas preference unchanged.
Wren rejects them if the original receipt, nonce, or minimum replacement fee
has changed.

Type 3+, EIP-7702 authorization lists, and unknown fields are rejected.

### Signing

Normalizes standard and legacy `personal_sign`, reviews UTF-8 or opaque bytes,
and recognizes SIWE. Raw `eth_sign` requires separate consent. Typed data is
validated and reviewed; unsupported method names are rejected.

The flat Hyperliquid `ApproveAgent` message is tested with its type name unchanged.
Namespaced types support atomic fields and V4 atomic arrays. Nested structs with
namespaced types are rejected before review or signing. Inspector uses the same rules.

### Chains

Adds a chain after metadata validation and confirmation. A known origin can
switch its own route to a known enabled chain without approval or account
exposure; untouched requests on the old route are cancelled. Unknown origins
return `4100`, unknown chains return `4902`, and disabled chains return
`4901`. The non-standard getter returns enabled Wren chains.

### Assets

Supports legacy ERC-20 and bounded ERC-1046 ERC-20 suggestions. Parameterized
`wallet_getAssets` implements the ERC-7811 Draft response for selected-account
native/ERC-20 assets, including explicit-asset, asset-type, and chain filters;
all results are restricted to the invoker's granted chains. The historical
no-parameter response is preserved. The passive getter does not prompt and
returns `4100` before permission. Wren does not index NFTs or arbitrary asset
types. ERC-1046 accepts inline JSON and IPFS metadata only and never fetches
HTTP(S) metadata or images.

### Wallet calls

Supports EIP-5792 `2.0.0` non-atomic sequential calls only. Before returning a
batch ID or invoking any signer, Wren repeats configured-RPC nonce,
account-code/stateful-simulation, pending-balance, worst-case execution-fee,
and Optimism L1 data-fee checks. A funding shortfall keeps the transient
authorized review open with aggregate available/required/missing evidence and
explicit Reject/Recheck actions; it never signs, broadcasts, funds, bridges,
sponsors, or auto-retries. Dashboard Sweep uses the same lifecycle through a
narrowly validated managed Wren Send origin; it does not create a dapp
permission or change the public EIP-5792 capability.

Only explicitly selected positive ERC-20 balances are transferred, followed by
an optional fixed native maximum. Every remaining call is rechecked before
signing and no unsent suffix is retried. Status is persisted and scoped to
origin/account, but payload and recovery evidence are not. If restart loses an
unsigned transient review, its empty admission becomes failed instead of
remaining resumable. `atomic.status` is `"unsupported"`.

Signed or submitted prefixes resume evidence-only receipt and finality checks
after restart and are never automatically rebroadcast.

### Identity

Return Wren's target-chain and client identity. Wren does not blindly forward
these values.

### Shared permission checks

Account, signing, transaction, chain-mutation, asset, and wallet-call methods
require an active capability that covers the exact invoker, selected account,
method, and routed chain. Passive account, asset, and capability probes do not
open UI. Without permission, they return empty results or `4100`.

Optional guardrails are enforced at admission, when queued review resumes, and
immediately before every signer invocation. Block mode returns `4100`; warn
mode adds a fingerprint-bound acknowledgement to the ordinary review. Opaque
calldata or signing context fails closed only for configured restrictions that
require the missing field. Wallet Calls use aggregate native/token intent and
recheck before each sequential signature. The final signer boundary also
revalidates the exact current permission, method, chain, origin provenance,
and Companion/native credential.

User-initiated Cancel remains available as a recovery action; Speed Up retains
the original dapp intent. These signer checks apply to requests that Wren
signs. For already signed transactions, see [Forwarded
methods](#forwarded-methods).

### Dashboard tools

The Control Center's read-only inspector is not a provider route or dapp capability.
Its dashboard-only IPC accepts bounded unsigned transaction JSON, calldata with
explicit optional context, EIP-712 V3/V4 data, and only `eth_sendTransaction`,
`eth_call`, `eth_estimateGas`, or typed-data V3/V4 JSON-RPC wrappers. A pasted method
is mapped to an inspection subject and is never forwarded. Local standard-ABI decode
and typed-data risks are labeled as local evidence; simulation and trace evidence run
through Wren's current configured-RPC review path only when sender and chain context
are sufficient. Missing context remains explicit, and inspected payloads are neither
queued nor persisted.

The Control Center's prepared deployment tool is also dashboard-only and is
not a provider method or dapp capability. It accepts at most 49,152 bytes of
complete, even-length hexadecimal EVM deployment data (initcode), including
any encoded constructor data, plus an exact decimal native value. Preparation
uses only the selected configured RPC for gas estimation, simulation, and
pending-nonce lookup. Evidence is short-lived and one-use; it is bound to the
exact account, chain, creation-data hash and length, and value.

Queueing creates a no-destination `eth_sendTransaction` under Wren's distinct
managed Deploy principal, then uses the ordinary native review, permission
recheck, signer, single-attempt broadcast, and reconciliation lifecycle. The
provisional CREATE address can change when the pending nonce changes. The tool
does not compile, decode constructor arguments, verify
source/compiler/bytecode, or guarantee safety or deployment.

Contract source verification is also a dashboard-only Wren tool, not a
JSON-RPC provider method or dapp capability. It accepts bounded Solidity/Vyper
standard JSON, checksum-validated Vyper `solc_json`, full Foundry/Hardhat 2
build info, or paired Hardhat 3 build-info/output files through a main-process
file chooser. Build-info runtime output is matched locally; standard JSON and
Vyper `solc_json` have no compiler output and are matched by Sourcify only
after explicit consent to permanent public publication.

The target is revalidated through the configured RPC and bound to chain,
address, runtime-code hash, and confirmed Wren deployment evidence when
present. Source publication does not sign, broadcast, or change transaction
success. Sourcify and explorer calls are fixed external HTTPS services, not
forwarded through the selected RPC. Direct Etherscan fallback requires
explicit encoded constructor arguments or confirmation that there are none.

### Consent and legacy requests

Only `wallet_requestPermissions` and legacy `eth_requestAccounts` can open
account-access consent. A grant is replaced through fresh consent after expiry
or when newly enabled chains exceed its snapshot. Revocation deletes the grant.
Profiles upgraded from the former unscoped boolean model require fresh consent.
`wallet_getPermissions` returns an empty list when no grant exists.

The historical `caip_request` and `wallet_request` envelopes are removed and
always return `4200`. Send the inner EIP-1193 method directly and put a
canonical hexadecimal `chainId` at the top level. Wren does not claim current
CAIP-27 `wallet_invokeMethod` session or scope support.

## Activity and approval evidence

Wren reads history over the configured RPC for a saved address and selected
network. Full block bodies identify top-level senders and recipients. Canonical
receipts give transaction status and committed events. Account-topic logs or a
complete, block-bound receipt set can find standard transfers and approvals
whose owner or recipient is absent from the transaction envelope. A receipt
without an event establishes no inner caller, callee or native value transfer. A
transaction trace can show nested calls for a known transaction. Discovering
unknown transactions requires block traces or an address-indexed trace query.
Supporting it would require validating coverage, failed subcalls, pagination
and canonicality for each provider response. See the [Geth tracing guide] and
[call tracer].

### Representative RPC probes

Read-only probes on November 29, 2026 used preset PublicNode URLs and
Robinhood Chain's public mainnet URL. They used public contract identities or
the zero address and sent no wallet profile data. The numbers below identify
the sampled finalized blocks. These are point-in-time observations.

| Network and finalized block | `eth_getBlockReceipts` | Contract-scoped 1,000-block approval logs | Account topic without contract | Trace methods           |
| --------------------------- | ---------------------: | ----------------------------------------- | ------------------------------ | ----------------------- |
| Ethereum 26,521,251         |           244 receipts | Served                                    | Required a contract            | Unavailable or HTTP 403 |
| Base 63,842,929             |           104 receipts | Served                                    | Required a contract            | Unavailable or HTTP 403 |
| Arbitrum One 528,567,861    |             4 receipts | HTTP 403 in this probe                    | HTTP 403 in this probe         | Unavailable or HTTP 403 |
| Robinhood Chain 125,779,363 |             2 receipts | Served                                    | Served                         | Unavailable             |

For each row, `eth_getBlockByNumber("finalized", false)` returned the anchor,
and the block's receipt set matched its transaction hashes. A follow-up
contract-scoped 20-block query matched a receipt's approval log on Ethereum
and Base. The 1,000-block log filter covered that height and the preceding 999 blocks, using
`Approval` and the indexed owner topic. Contract-scoped probes used USDC on
Ethereum, Base and Arbitrum and the public NUKE contract on Robinhood Chain.
Ethereum and Base also supplied full bodies and individual receipts at
sampled heights around 100,000 blocks below head. The sampled endpoints
accepted a canonical-block-hash `eth_call`. The trace probe used `trace_filter`
over 20 blocks, `trace_block` at the anchor, and `debug_traceBlockByHash` with
`callTracer`. An HTTP 403 establishes that the probe did not obtain data,
including when a gateway may have returned the refusal.

### Coverage and provider decision

- **Activity.** Live monitoring verifies a checkpoint and commits complete
  evidence in order. Manual history scans up to 20 finalized blocks and 100
  matching transaction candidates per request. Verified matches enter the
  normal ledger. A partial scan reports the requested range and retains the
  evidence Wren could verify. An unavailable live block is retried from the
  last committed checkpoint.
- **Approvals.** Live receipts identify standard ERC-20 and NFT permission
  candidates. Older approval searches cover up to 20 finalized blocks
  across contracts on one network, or 1,000 blocks for a specified contract.
  Both verify up to 100 receipt candidates per request.
  Current ERC-20 allowance, ERC-721 ownership and token approval, and
  ERC-721/1155 operator status come from RPC reads. A mined ERC-2612 or
  ERC-4494 permit can be found through its standard approval event. Offchain
  signatures signed in Wren belong to local Activity history. Contract-specific
  permits and undisclosed signatures fall outside the standard lookup.
  [ERC-20], [ERC-721], [ERC-1155], [ERC-2612], [ERC-4494].
- **Permit2.** Wren observes standing allowance events and includes them in
  approval history scans. On Ethereum, Optimism, BNB Smart Chain,
  Polygon, Robinhood Chain, Base, Arbitrum One, and Avalanche C-Chain, Wren
  checks the deployment code, app allowance, expiry, and token approval at
  the same canonical block. The revocation review clears the selected token
  and spender pair through Permit2 lockdown. An unused signed permit follows
  its own nonce and expiry rules. [Uniswap Permit2 allowance reference].
- **Wider coverage.** Deep wallet-wide activity and approval history, and
  internal native transfers, require an explicit provider decision for
  supported trace and address-history methods and acceptable
  retention, rate limits, and address disclosure. Standard RPC has no general
  owner-to-permissions enumeration. Broad search on a self-hosted tracing
  node is another provider choice.
- **Shared token-discovery research.** Chat 1 qualified configured RPC for
  validating known holdings and shortlisted Blockscout PRO for optional
  unknown-contract portfolio discovery. Its Base and Robinhood portfolio
  routes returned HTTP 402 anonymously. Legacy explorer requests returned
  HTTP 403 in the probe environment. A keyed two-chain trial is still required
  to qualify coverage and terms. Alchemy's Robinhood portfolio coverage
  remains unverified. A portfolio response can identify candidate contracts.
  Address history, traces and spender discovery require their own capability
  and privacy review. An optional service would learn the queried wallet
  address and chain and may associate them with an API key. See
  [Blockscout Base], [Blockscout Robinhood], and [Alchemy Portfolio].

[Geth tracing guide]: https://geth.ethereum.org/docs/developers/evm-tracing
[call tracer]: https://geth.ethereum.org/docs/developers/evm-tracing/built-in-tracers
[ERC-20]: https://eips.ethereum.org/EIPS/eip-20
[ERC-721]: https://eips.ethereum.org/EIPS/eip-721
[ERC-1155]: https://eips.ethereum.org/EIPS/eip-1155
[ERC-2612]: https://eips.ethereum.org/EIPS/eip-2612
[ERC-4494]: https://eips.ethereum.org/EIPS/eip-4494
[Uniswap Permit2 allowance reference]: https://developers.uniswap.org/docs/protocols/permit2/concepts/allowance-transfer
[Blockscout Base]: https://docs.blockscout.com/base-api
[Blockscout Robinhood]: https://docs.blockscout.com/robinhood-api
[Alchemy Portfolio]: https://www.alchemy.com/docs/how-to-get-crosschain-token-balances

## Forwarded methods

Other names, including ordinary reads such as `eth_call`, `eth_getBalance`, and
`eth_getBlockByNumber`, are forwarded to the configured connection after Wren
removes internal origin and routing fields. Read-only trace extensions can also
be forwarded.

Wren never forwards unknown `wallet_*`, `personal_*`, `account_*`, or
`eth_sign*` methods. It blocks `admin_*`, `engine_*`, and `miner_*`. Only a
fixed set of raw-inspection and trace `debug_*` methods is forwarded. Other
debug methods fail closed with EIP-1193 `4200`.

`eth_sendRawTransaction` is permission-gated and then forwarded unchanged for
supported transaction families. Wren cannot review or sign an already signed
transaction. It rejects type-3 and type-4 payloads. Forwarding a method does
not imply Wren wallet support.

## Routing and errors

- A top-level `chainId` must be a canonical hexadecimal quantity and must
  route to an enabled Wren chain. If it is omitted, Wren uses the requesting
  origin's assigned chain.
- An unknown or disconnected chain returns `4901`. An unauthorized wallet
  method returns `4100`. User rejection returns `4001`.
- An unsupported capability or type returns `4200` or the method-specific
  EIP-5792 error. Invalid JSON-RPC or parameters return `-32600`, `-32601`, or
  `-32602`. Internal failures return `-32603`.
- After transport disconnect, the JavaScript EIP-1193 wrapper rejects pending
  and future requests with `4900` and normalizes errors to `ProviderRpcError`.

## Events and subscriptions

The EIP-1193 wrapper emits `connect`, `disconnect`, `chainChanged`,
`accountsChanged`, and `message` only for actual state changes. Account
compatibility properties update before listeners run. Legacy or custom Wren
events include `networkChanged`, `chainsChanged`, and `assetsChanged`.

Wren owns subscriptions named `accountsChanged`, `chainChanged`,
`chainsChanged`, `networkChanged`, and `assetsChanged`. Delivery requires
account permission. Other `eth_subscribe` requests are forwarded.

Wren returns a transport-generated opaque subscription ID and rewrites
notifications to it. It translates `eth_unsubscribe` only for the owning
socket or HTTP origin and original chain. HTTP clients can use non-standard
`eth_pollSubscriptions` with a bounded `pollId` scoped to the canonical origin.
The poll token is not process authentication.

## Transport and origin boundaries

- JSON-RPC requests are limited to 1 MiB.
- HTTP accepts only `POST` and `OPTIONS`. It bounds headers, body time,
  connections, request rate, subscriptions, events, and poll state. CORS
  allows any origin. Overflow closes affected subscriptions.
- WebSocket bounds payloads, clients, message rate, subscriptions, and
  buffered deliveries. Per-message compression is disabled.
- Originless native protocol-v3 clients use signed P-256 challenge/ack
  handshakes. HTTP requests bind a short-lived session, nonce, expiry, path,
  and body hash. WebSocket authentication is additionally bound to the exact
  socket, and every message is signed. New keys require six-digit comparison.
  Settings can revoke their source-bound grants and active work.
- HTTP(S), WS(S), and extension origins keep scheme, host, and non-default
  port. Existing host-only browser grants are not assigned an invented scheme.
  Browser dapps need a new full-URI approval.
- Direct browser-compatible clients and authenticated Companion installations
  have separate permission identities even when they claim the same web
  origin. Different Companion credentials are separate as well.
- Originless, opaque, malformed, schemeless, and reserved-origin root clients
  receive `4100`. They must pair through native protocol 3. They cannot create
  a permission identity or open access UI.
- A same-user malicious process can assert browser-like direct-origin
  metadata. Direct-client permission remains consent and capability scope, not
  process authentication. It cannot consume a grant issued through an
  authenticated Companion credential.
- Companion protocol v3 mutually authenticates Wren and the control/page key
  bundle with signed, role-bound, expiring transcripts. New keys require
  six-digit comparison. Browser/runtime identity fields are transport evidence
  only and are not stored as durable identity. Legacy v3 hellos must match the
  current extension origin. Page sessions cannot pair. Rotation keeps old
  trust until the new connection proves adoption. Revocation removes
  source-bound grants, requests, subscriptions, and transports. Protocol-v2
  clients must upgrade and cannot downgrade.

The [browser companion](https://github.com/jorphex/wren-companion) is a separate
project with its own compatibility artifact. Browser-wide injection and EIP-6963
discovery are qualified there. Wren's embedded-dapp injector announces EIP-6963
and keeps the same object as legacy `window.ethereum`.
