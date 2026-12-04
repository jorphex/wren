# Desktop and Companion release qualification checklist

Use this checklist for a paired Wren desktop and Companion release candidate.
Complete the manual checks as well as the automated tests.

Use disposable accounts on Ethereum Sepolia (`0xaa36a7`) or Base Sepolia
(`0x14a34`) for testnet checks. For Earn and Privacy Pools, use minimal live funds
on supported mainnets.

Never publish seeds, keys, PINs, passphrases, pairing responses, full addresses,
signatures, transaction hashes, device IDs, or profile contents.

Use the [release procedure](RELEASE.md) for packaging and publication;
use the [signer and platform support reference](HARDWARE_SUPPORT.md) for current
device and platform boundaries. The unsigned Windows preview has a separate
[release checklist](WINDOWS_RELEASE_QUALIFICATION.md). Windows DPAPI signer
protection has an additional
[native VM checklist](WINDOWS_SIGNER_PROTECTION_QUALIFICATION.md). Ad-hoc-signed,
unnotarized macOS releases have a separate
[architecture-specific checklist](MACOS_UNNOTARIZED_QUALIFICATION.md).

## Trezor Suite client candidate

- 26 November 2026. Trezor Suite connection, signing, and reconnect passed on the 0.1.13 candidate.
- 28 November 2026. The maintainer reported several successful Trezor transactions.

The follow-up build, device models, firmware, and Suite version are pending.

Run `npm run test:trezor-suite` for simulated checks and a JSON report. See
[Trezor Suite verification](TREZOR_SUITE.md#verification) for device tests.

## 0.1.14 release record

Built from `d7297746b26196818e84cfc6a96b3d3aa5acdede`. All seven release
files passed checksum checks. Ten attestations verified.
[Release build](https://github.com/jorphex/wren/actions/runs/46394007031)

Both Linux x64 packages started successfully. The deb passed a 0.1.13
upgrade, a Frame profile import, and Companion 0.1.3 pairing in Chrome
and Firefox. The maintainer confirmed the earlier Linux deb from `2067a6da`.
Physical Windows and macOS checks remain pending, including Keychain
access after a macOS app update.

## 0.1.13 release record

Published 28 November 2026 from `537b03dd3841471b7a2c421638dbef8bec7f14dc`.
All seven public downloads matched their checksums. The 359-component SBOM
and ten attestations passed verification.
[Release files](https://github.com/jorphex/wren/releases/tag/v0.1.13)

The build passed 5,431 unit tests, 157 isolated end-to-end tests, 41 simulated
Trezor scenarios, and 10 Ledger adapter checks. All 119 desktop UI scenarios
passed. [Build results](https://github.com/jorphex/wren/actions/runs/46117003414/attempts/2)

Both Linux x64 packages started in disposable profiles. The deb passed an
upgrade from 0.1.12, a Frame import, and Companion 0.1.3 pairing in Chrome and
Firefox. Wren 0.1.12 found the new release through its update check. Two Linux
builds matched at the application payload level. AppImage container bytes and
their update and checksum metadata varied.

The maintainer confirmed the earlier `9a601f88` deb upgrade. See the Trezor
test record above. Windows and macOS remain previews without physical
qualification.

<a name="0112-preparation-record"></a>

## 0.1.12 release record

Published 7 November 2026 from `cb772162ae0bb84090cf41bd7612e464072b28b7`.
The [release](https://github.com/jorphex/wren/releases/tag/v0.1.12) has seven files.
[Quality and native package checks](https://github.com/jorphex/wren/actions/runs/42362055080),
[CodeQL](https://github.com/jorphex/wren/actions/runs/42362055086) and the
[release build](https://github.com/jorphex/wren/actions/runs/42362171541) passed.

Checks passed: 5,478 unit tests, 123 isolated E2E cases, 10 Ledger adapter checks
and 114 renderer scenarios. The audit had no high or critical findings;
12 low and 34 moderate findings remain.

All release checksums, the 491-component source-bound SBOM and ten build/SBOM
attestations were verified. Anonymous public downloads match the tested files.
Linux application payloads and 22 native modules matched in two independent
builds. Only the permitted AppImage container, update and checksum bytes varied.

User testing covered startup, Trezor signing and reconnect with the published
Linux deb. The model and firmware were not recorded. Windows and macOS remain
previews without physical qualification.

On 7 November 2026, [the issue #105 reporter](https://github.com/jorphex/wren/issues/105#issuecomment-6710042533)
confirmed 0.1.12 on a physical GridPlus Lattice with a local Erigon node as the
sole RPC. ETH sends and CowSwap ERC-20 approvals signed and broadcast.
Hyperliquid agent approval signed. Balance scans no longer timed out, and
network monitoring found no unexpected external calls. The firmware version
and detailed device-display results were not reported. The reported 21-hour
balance-worker heartbeat failure remains under observation.

Nested namespaced structs are rejected in signing and Inspector. Flat Hyperliquid
V3/V4 requests and ordinary nested messages retain their signed fields.
Software signatures and Ledger request hashes passed independent encoder checks.
Ledger testing used APDU replay, without a physical device.

The obsolete September 30 draft was archived and replaced. SDK license
clarification, metadata cancellation and firmware-format work remain in the
[Trezor investigation](TREZOR_CLEAR_SIGNING.md#sdk-license-prerequisite).

## Historical 0.1.11 candidate record

Candidate source: `18561d2379db38a08a430f3a126681d4be5561fc`.
[Quality and native checks](https://github.com/jorphex/wren/actions/runs/36840386513)
and [CodeQL](https://github.com/jorphex/wren/actions/runs/36840386590) passed.
The [release build](https://github.com/jorphex/wren/actions/runs/36840460713)
passed its quality gate and four platform package jobs. Draft assembly stopped
because 0.1.11 already had a draft; the verified assets were attached separately.
Current device testing is recorded in [signer support](HARDWARE_SUPPORT.md).

## Checklist navigation

- [1. Record the candidate and automated evidence](#1-record-the-candidate-and-automated-evidence)
- [2. Run the required operator checks](#2-run-the-required-operator-checks)
- [3. Qualify EIP-5792 and EIP-7702 boundaries](#3-qualify-eip-5792-and-eip-7702-boundaries)
- [4. Qualify contract source verification](#4-qualify-contract-source-verification)
- [5. Run Earn-only qualification](#5-run-earn-only-qualification)
- [6. Decide pass or fail and retain evidence](#6-decide-pass-or-fail-and-retain-evidence)
- [Historical 0.8.0 Linux x64 evidence](#historical-080-linux-x64-evidence)

## 1. Record the candidate and automated evidence

Record desktop and Companion version/commit, Companion minimum desktop commit,
AppImage/deb/unsigned Windows installer/unnotarized macOS DMG/Chrome ZIP/Firefox
ZIP SHA-256, and OS/kernel/browser versions.
Verify both artifact-directory `SHA256SUMS` files; Companion compatibility must
name the candidate branch and an ancestor desktop commit. Record exact workflow
URLs (or equivalent local evidence) for desktop and Companion quality/package,
CodeQL, and release verifier runs from these exact commits. The desktop verifier
must cover both packages, checksums, source-bound SBOM, embedded source identity,
and native hardware modules; the Companion verifier must cover both archives,
checksums, compatibility metadata, and source-bound SBOM.

The isolated desktop `npm run test:e2e` suite covers permission denial/revocation,
review rejection, sequential EIP-5792 success and partial failure, restart recovery,
and origin/account status scoping without using live Wren ports or public networks.
It also covers single-call simulation fallbacks, snapshot-bound trace events,
provider errors, and partial evidence. Retain the Jest result and
`compiled/simulation-fallback-e2e.json` before the next compile clears that folder.
Set `WREN_E2E_EVIDENCE_DIR` to retain typed-data, Lattice and balance-flow reports,
as shown in the release procedure.
The native smoke matrix builds real unsigned Linux arm64 and Windows x64 packages
plus ad-hoc-signed macOS x64/arm64 previews on matching runners, then compares
packaged runtime evidence
from the unpacked application and each extracted archive. These jobs verify source
identity, runtime architecture, resources, native modules, and existing runtime
invariants. macOS additionally requires valid ad-hoc code seals, no Apple
authority or Team ID, and Gatekeeper rejection. Retained smoke artifacts are not
installer, GUI, hardware, or platform-qualification evidence. The separate draft
workflow repeats the Windows and macOS package checks, verifies their exact
signature states, and stages the clearly named previews.
`npm run qualify:ui` loads production renderer bundles in an isolated Xvfb display.
It checks full, short, and capped-width windows at 100%, 125%, and 150%.
Checks cover delegation entry, revocation review, and uncertain monitoring states.
They also cover focus, reachable controls, text, and pointer targets.
For the current UI, also verify the following in the disposable profile:

- Receive opens on click, displays the correct full account address,
  blurs the wallet, and dismisses with Escape or outside interaction.
- Setup labels and inputs share a horizontal center. Contact and network editors
  have one scrolling body, with reachable final fields and stationary actions.
- Send keeps its account and asset identities separate; resolved recipient text
  and copy controls do not touch the input. Sweep details scroll above its actions.
- Request action shelves reserve their rendered height and use a 114px minimum
  at the standard width. Status text does not displace controls.
- Signing reviews show the app, network, action and full identities before
  advanced details. Nonce, gas and raw data stay reachable there. Fee and amount
  editors preserve their values and signing checks.
- Required acknowledgements leave Sign disabled until the reviewed evidence is
  accepted. Accepting a warning never signs; changed evidence needs a new review.
- Known signatures show exact limits and deadlines. Unknown or incomplete
  summaries keep all signed fields visible. Token amounts use valid decimals
  from the same chain and contract; missing decimals keep exact base units.
- Contract spender names retain their source and full address. Unavailable
  metadata does not delay signing or change its checks.
- Open Approvals below the account balance card. Refresh a known allowance,
  then use Revoke to review `approve(spender, 0)`. Test rejection and confirmation.
  Forgetting the local list must not change the on-chain allowance.
- Exact funding values replace rounded rows, and privacy mode hides both forms.
- Earn positions and guardrail identity remain visible. Active cooldown actions
  are reachable before opening Deposit; the opened form still supports Max.

Record full and short-window evidence and the tested interface scales. Native
renderer checks establish layout and synthetic interaction behavior, not live
signing or physical-device qualification.

Permission dialogs can disable and dim only the wallet panel. The joined
dashboard uses a separate WebContents and stays visually unchanged.
The dialogs’ `aria-modal` and focus containment apply only to the wallet panel.

When testing joined windows, check that the dialog stays inside the panel
and keeps focus there. Do not use the dashboard until the dialog is closed.
Wren does not provide a modal overlay across both windows.

Companion's `npm run qualify:browser` uses disposable temporary builds and profiles
to exercise exact protocol 3 mutual authentication, EIP-6963, provider
requests, and top/frame origin isolation
in real Chrome and Firefox. These automated checks do not replace the candidate-
archive and active-desktop checks below.

## 2. Run the required operator checks

1. Back up the closed Wren profile and confirm the backup is readable. Close all
   Wren and other hardware-wallet apps. For testnet checks, use new disposable
   software or hardware accounts with only test funds. Run the AppImage and deb
   separately. Preserve logs for diagnosis and scan them before sharing.
2. Launch the AppImage in a new mode-`0700` profile:

   ```bash
   profile=$(mktemp -d)
   chmod 700 "$profile"
   ./Wren-<version>.AppImage --user-data-dir="$profile"
   ```

   Check startup, tray/dashboard placement, restart persistence, dark-native
   rendering, clean shutdown, coupled pane movement, no unexpected updater, and
   no second instance or port takeover (`1248`). On X11, check Glide on
   both selected/unselected edges of every display: only the selected edge reveals
   Wren without focus or a stranded edge window. Native Wayland Glide is not
   qualified.

3. With both apps closed, import a compatible disposable Frame backup into a
   nonexistent temporary target using `--import-frame-profile` and
   `--import-frame-profile-from=<source>`:

   ```bash
   source_profile=/absolute/path/to/disposable-frame-backup
   target_parent=$(mktemp -d)
   target_profile="$target_parent/wren"
   ./Wren-<version>.AppImage --user-data-dir="$target_profile" \
     --import-frame-profile \
     --import-frame-profile-from="$source_profile"
   ```

   Confirm the source is byte-identical; target is `0700`; copied files are
   `0600`; cache, logs, Chromium data, and secrets are absent from
   `frame-profile-import.json`; and a restart preserves accounts/names, custom chains/RPCs,
   permissions, contacts, tokens, Earn activity, and encrypted signers. A locked
   source or existing target must fail without partial data. Install the deb next
   to the separately named Frame package and repeat startup/port checks. Profile
   migration failures block release.

4. In clean Chrome and Firefox profiles, load their own extracted Companion
   archives (never interchange them). Run `npm run qualify:serve` in the
   Companion repository, open `http://127.0.0.1:8765/` (a local page that stores
   nothing and makes no network request itself), and require EIP-6963
   discovery as Wren / `io.github.jorphex.wren` even if another provider owns
   `window.ethereum`. In each browser, compare and approve the initial six-digit code. Reject, then
   approve, one account. Check that account and chain events occur once in all
   tabs. Request results and signing payloads must stay in their source tab.
   Check reconnect after restart, revocation, re-pairing, and reset. Rejected or
   malformed requests must leave no spinner, stale approval, or reconnect loop.
   With Companion 0.1.3, delay the first connection reply until a retry starts.
   Confirm the old reply cannot cancel the retry or change its network.
   `npm run qualify:browser` uses an isolated desktop mock and does not satisfy
   the revoke check: record the real Wren permission-row removal and one
   `accountsChanged` event with an empty account list in every affected tab.
5. Complete each signer row through a qualified browser; private-key signing must
   run in Chrome and seed signing in Firefox. Reject each request once before
   approving personal message, EIP-712 v4, and a zero-value testnet self-transfer.
   Record address discovery, cancel/reject, and lock/reconnect results for Trezor
   Safe 7 USB, Trezor Model One USB, disposable private key, and disposable seed.
   On devices record firmware and compare full address, chain, recipient, value,
   calldata, and fees. Safe 7 pairing must reconnect without a reload loop.
   For Trezor, open Suite Desktop and allow Wren. Complete PIN, passphrase and
   pairing there. Cancel a Wren request, close Suite during a request, and reconnect.
   Late replies must not complete a later request. On Model One, compare the
   displayed EIP-712 hashes with the fixture. For software signers test wrong password, unlock, relock, restart, and
   removal. Generate one 12-word wallet and one private-key wallet. Confirm each
   secret is shown only for backup, its backup check is required, and it is not
   shown again. Confirm the eight-character minimum and that an easy-to-guess
   password keeps Continue disabled until its consent box is checked. Remove each
   signer and confirm accounts that depend only on it disappear while accounts
   shared with another signer remain. Production logs must not contain any secret,
   request payload, or pairing response. The transfer action must remain unavailable
   unless the expected testnet and disposable-account confirmation are active; check its
   hash privately on the matching explorer.
6. Exercise Activity from both the four-entry wallet preview and complete history.
   Require every row to open with pointer and keyboard input, expose a clear
   hover/focus state, and identify its activity type and app accessibly. Open a
   transaction, Wallet Calls batch, signature, and connection entry. Confirm the
   detail route shows the applicable type, outcome, app, network, account, and
   exact timestamps; Back must restore the history without losing the selected
   row, and a detail route for cleared history must report that the activity is no
   longer available. Signature and connection details must not request on-chain
   action evidence.

   For a transaction whose 90-day Activity row is still retained, compare every
   displayed hash, nonce, block, result, contract, and replacement field that its
   currently retained evidence supports with the independently recorded transaction.
   Opening the detail may make one explicit configured-RPC transaction lookup for
   each retained hash. Require Wren to derive those hashes, the account, chain, and
   optional canonical block from its authoritative main-process ledgers; reject a
   mismatched hash, sender, or retained canonical block. Compare the displayed
   native value, recipient or contract, method or unknown selector, and bounded
   standard-ABI address/integer/boolean arguments with the independently decoded
   transaction. Raw calldata and opaque byte arguments must not cross the Activity
   detail boundary. Copy must return the exact hash, and an explorer action may
   appear only when the matching network has an explorer. For Wallet Calls, compare
   the call, submitted, confirmed, and reverted counts plus each transaction state
   and every recoverable action; only submitted transactions may open in an explorer.
   If only part of a batch can be recovered, the view must identify the result as
   partial rather than filling the missing calls.
   Repeat after the 30-day operation lifecycle expires and, for Wallet Calls, after
   the 24-hour execution batch expires while the Activity row remains. The semantic
   action, exact hash, Copy, and eligible explorer action must remain available from
   the compact 90-day reference; lifecycle-only nonce, block, result, and batch state
   may disappear. If that compact reference is absent, invalid, expired, or cannot
   be recovered from the configured RPC, a transaction-like entry must say
   **On-chain evidence unavailable.** and provide no invented hash or explorer
   action. Signature and connection entries must not show that warning.

   Scan Activity history, renderer bootstrap/state updates, logs, and backup without
   printing the fixtures. They must not disclose request payloads, calldata,
   recipients, amounts, signed messages, contract source, local paths, API keys,
   credentials, or credential-bearing URLs. Main-process state may retain only the
   bounded Activity identity, account, origin, chain, submitted hash, and optional
   canonical block reference for 90 days; Clear Activity must remove that ledger and
   profile backup must exclude it. The explicitly opened detail may transiently show
   its validated semantic recipient, amount, and call fields, but must not log or
   store the fetched transaction body.

   Clear Activity while a retained transaction is pending, then replay its unchanged
   submitted, confirming, replacement, and terminal lifecycle observations across at
   least one projection interval. None may recreate the cleared row or notification.
   Apply a later authoritative lifecycle update and confirm that only this newer
   evidence may create a fresh row. Restart Wren after both cases and confirm the
   clear boundary persists without entering renderer state or profile backup.

7. Test Privacy Pools with ETH and USDC on both Ethereum mainnet and Base mainnet.
   Use disposable software wallets and minimal live funds. For each asset on each
   network, shield funds and wait for screening to clear. Test **Private Send**
   and **Unshield**. Confirm both payouts reach the selected addresses.

## 3. Qualify EIP-5792 and EIP-7702 boundaries

Use a new isolated `0700` desktop profile, disposable testnet accounts, a controlled
local page, the candidate desktop, its configured testnet RPC, and the exact Chrome
and Firefox candidate archives.

1. Submit a non-atomic `wallet_sendCalls` request with at least two harmless calls.
   Check ordered targets, values, calldata, simulation, and fee evidence. Reject
   once, then approve once. Confirm sequential execution, status lookup after
   restart, truthful partial-failure status, and no advertised atomic or optional
   capability.
2. Repeat one successful and one rejected batch through each Companion archive in
   a clean browser profile. Confirm tab-local results, native Wren review, ordered
   calls, status lookup, and no stale request after rejection, reload, reconnect,
   or restart.
3. With controlled code fixtures or independently recorded testnet state, check a
   delegated sender, transaction recipient, and wallet-call target. Record the
   first delegate and code hash. Confirm nested delegation is shown as one hop,
   empty delegate bytecode is identified, and unavailable lookups are not presented
   as delegation evidence.
4. Change or make unavailable the reviewed delegation or delegate code before
   approval. Confirm the final recheck blocks signing and names the address. Confirm
   delegated senders cannot submit a sequential batch, ordinary outbound
   transactions are not described as running the sender's delegate, and type-4 or
   authorization-list requests are rejected before approval.
5. With a disposable Ring or Seed account already delegated on the testnet, open
   Accounts, choose the exact account and network, and review the revocation.
   Verify the authority, delegate, code hash, nonce, and EIP-1559 fees before
   signing. Confirm Wren monitors only the locally inspected transaction hash,
   survives a restart or temporary RPC failure, and reports clearance only after
   block-bound code evidence and 12 confirmations. Exercise **Stop monitoring** and
   confirm it does not claim to cancel the transaction or clear the delegation.

This qualifies only the exercised desktop, RPC, testnet state, and exact browser
archives. It does not audit delegate code, qualify every chain/RPC, qualify atomic
EIP-5792, create or replace delegation, or qualify EIP-7702 hardware signing.

## 4. Qualify contract source verification

Use a disposable testnet contract and source that may be published permanently.
Never use private or embargoed source. Confirm an exact managed deployment shows
**Verify source** alongside Close for thirty seconds while an ordinary confirmed
transaction retains its four-second handoff. Confirm its Activity entry opens only
the standard privacy-safe Activity detail route: it must gain no **Verify source**
action and expose no source, compiler input, local path, API key, credential, or
credential-bearing URL.

From both the confirmed-deployment continuation and Control Center Tools, inspect
Solidity and Vyper standard JSON, Vyper `solc_json`, and applicable
Foundry/Hardhat build-info. For Vyper `solc_json`, alter its compiler version,
integrity value, and one source checksum in turn; each must fail before
publication. Also test cancel, malformed JSON, symlink/FIFO/directory, oversize
input, ambiguous contract selection, wrong compiler, wrong chain/address, empty
code, mismatched runtime, RPC disconnect, and a target changing during inspection.
For formats without compiler output, require the UI to say matching is completed
by Sourcify rather than claiming a local compiler match.

On the exact disposable source, compare the frozen chain, full address, runtime
hash, compiler, contract identifier, and deployment finality. The permanent-public
notice and acknowledgement must sit immediately above the single Publish action.
Cancel or edit any field and confirm the checked evidence is invalidated. Publish
once to Sourcify; confirm restart resumes only accepted status polling and never
submits the source twice. Record Sourcify, Etherscan, Blockscout, and Routescan
results independently—forwarding failure must not turn a Sourcify match into
failure.

Where supported, exercise direct Etherscan fallback only after forwarding is
unavailable or unsuccessful. Test absent, invalid, replaced, and removed API keys;
test explicit ABI-encoded constructor arguments and the separate no-arguments
confirmation, and reject malformed or implicit-empty values before any request;
an accepted GUID with a bad key must resume GET status after replacement, never a
second source POST. Confirm unsupported OS credential protection stores no key,
profile backup excludes the key and source, and restore requires re-entry. Scan
state, backup, Activity, logs, and rendered navigation for source text, file paths,
API keys, and credential-bearing URLs without printing those fixtures.

## 5. Run Earn-only qualification

Run this only when [`YEARN_EARN.md`](YEARN_EARN.md) is present. Use an isolated
`0700` profile, four disposable accounts (private key, seed, Safe 7, Model One),
minimum funds, independently verified Ethereum and Base RPC chain IDs, and
independently verify each displayed product/route and on-chain `asset()` before
continuing. Stop on a mismatch.

Check these states:

- With no account selected, Earn shows two chain sections and five products.
  Transaction controls are inactive.
- Watch-only positions appear before opportunities and cannot transact.
- A disconnected chain affects only its own section and offers a settings action.
- Stale Kong data keeps products and exits visible but disables deposits.
  Missing APY must not appear as zero.
- Malformed Kong data, altered decimals, or mismatched `asset()` or `decimals()`
  must block the request before it enters the account queue.

For each transaction, compare chain, account, target, asset, amount/share meaning,
exact approval, receiver/owner, zero native value, simulation, and device display.
Use the minimum practical amount and withdraw after the required transition:

| Account     | Required flow                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------- |
| Private key | Base yvUSDC-H exact deposit, partial underlying withdrawal, Max redeem                                              |
| Seed        | Ethereum USDS-1 exact deposit and Max redeem                                                                        |
| Safe 7      | Ethereum flexible yvUSD deposit and Max redeem; clear-signing and reconnect                                         |
| Model One   | Ethereum yBOLD pinned-zap deposit, Stake with an existing yBOLD position when available, then zero-loss staked exit |

Test a mismatched nonzero allowance: reset-to-zero, exact approval, and deposit
must be separate reviews; reject each once and ensure retry has no duplicate hash.
After approval, restart and test Resume plus separate Revoke cleanup. Interrupt a
pre-hash request and an approval-cleanup request: recovery must report unknown,
never requeue automatically, recheck allowance first, queue nothing at zero, and
require a new explicit Revoke for nonzero allowance. For locked yvUSD, test
deposit, persisted cooldown timestamps, Cancel during cooldown, partial and Max
window exits using separate locked-to-yvUSD and yvUSD-to-USDC reviews and exact
`redeem`, expired-window failure, and no leftover approval. Any yBOLD
`maxLoss = 0` failure must stop without raising tolerance; no preference may alter
Yearn loss tolerance.

For every flow, require normal review/simulation/sign/broadcast/monitor evidence
and matching explorer link; compare receipt amounts with independently decoded
allowlisted Transfer logs and never guess missing evidence. Controlled changes to
target, chain, native value, receiver, owner, spender, token, method, or loss
tolerance must remove Yearn labels; a changed decoded amount may remain shown,
but a changed persisted step amount must not queue. A hidden-confirmation
notification may contain only Wren's shortened hash. Restart after completed
flows: positions refresh, terminal workflows stay bounded, broadcasts do not
duplicate, and approvals never exceed the request.

## 6. Decide pass or fail and retain evidence

After each signer run, relock/disconnect/quit, ensure no pending request after
restart, scan the isolated profile/logs for exact disposable fixtures without
printing them, remove accounts/signers in Wren, confirm signer files are gone,
then remove test profiles only after recording the result. Public address metadata
is non-secret and does not prove the scan passed.

A Linux pass requires an explicit result for every applicable cell, both browser
flows, AppImage/deb/profile checks, no secret in logs, and each anomaly fixed/retested or
documented as intentionally unsupported. The Windows preview additionally requires
its separate checklist. Crashes, cross-tab data, wrong device
display, unexplained signer reload, stale approval, blind signing, profile loss,
wrong updater target, wrong target/amount, cross-chain request, stale deposit,
duplicate broadcast, unrecoverable workflow, or unrevokable approval block a
release. Report only versions, checksums, pass/fail, sanitized errors, and steps.

### 0.1.13 dependency audit

The 28 November 2026 release audit reported 11 low and 27 moderate findings.
`npm run audit:release` passed at the high severity threshold.
[Release gate](https://github.com/jorphex/wren/actions/runs/46117003414/attempts/2)

### Historical 0.8.0 Linux x64 evidence

The pre-separation manual run used desktop `0.8.0` commit `3963a014` and Companion
`0.13.1` commit `88ca5b2f` (protocol 2), on Pop!_OS 22.04 / Linux
`7.0.11-76070011-generic` / X11 GNOME, Chrome for Testing `151.0.7922.76`, and
Firefox `151.0.4`. Its artifact hashes were:

| Artifact    | SHA-256                                                            |
| ----------- | ------------------------------------------------------------------ |
| AppImage    | `7dce2601f138e06310dd42bf30995ed64b1764a410b4877502592de53779c715` |
| deb         | `2407fb420b969369e197491eb185c151caa350d0ccb4d480c2f11da0b5a316e6` |
| Chrome ZIP  | `0706701a2f4390edff1ff4c6c663050e7e1a9373e6550353b9e3036c8acf2bdd` |
| Firefox ZIP | `48e5b0d7fff5adea087f68778034b6c6e51aa313edb440c3edffd04930244b77` |

Desktop quality/package and CodeQL runs were `30971856638` and `30971856630`;
Companion runs were `30870559679` and `30870559678`. The AppImage was physically
exercised for fresh/migrated profiles, tray/dash, loopback/single instance,
restart, X11 Glide, and no upstream update/renderer exception; exact Companion
archives passed pairing, access, tab isolation, events, restart, revocation,
reset, and re-pairing. Disposable private-key/seed signers passed wrong-password,
personal/EIP-712 rejection and approval, Base Sepolia zero-value self-transfer
(`0x1`, 21,000 gas, self-recipient, empty calldata), restart/relock/removal, and
fixture scanning. Safe 7 `2.12.0` had prior pairing, address, personal-signing, and clear-EIP-712
evidence. At `3963a014`, it passed address verification, two Base Sepolia funding
transfers, and USB recovery. Model One `1.13.1` passed address, personal-signing,
hash-only EIP-712, and USB checks. It rejected Base Sepolia because the signed
network coin type was 1 while Ethereum derivation used 60. Eight
Yearn products, watch-only gating, and allowlisted review were observed; the
earlier packaged Base yvUSDC-H deposit/partial-withdraw/Max-redeem physical Trezor
evidence remains in [`YEARN_EARN.md`](YEARN_EARN.md), not evidence for all flows.

Post-record commit `8fe2ed17` restored per-origin omnichain switching: authorized
Ethereum Mainnet/Sepolia switches took 1–3 ms without approval; untouched prior-
chain requests ended with `4901`; unknown, disabled, and unauthorized targets
failed closed. The then-current automated gate passed 216 suites / 2,909 tests;
a fresh AppImage rendered tray/dash/onboarding, detected Trezor, and exited
cleanly. Its exercised hashes were AppImage
`e2b6be573c4f887950d0f9c1acb4ff72064e0aac531d190f7de9aa6f1b4775b5` and deb
`527f376790c9757b1fa5203e0c3cd8225ae6ea18c494f438e88890c2b4d9e34d`; signer
implementations did not change. These historical hashes identify only their
artifact sets; rebuilt candidates need their own identity and `SHA256SUMS` check.

That historical run did not assess reproducibility; its evidence is embedded
clean-source identity, SHA-256, SBOM, and GitHub provenance. It qualifies Linux
x64 only—not macOS, Windows, Linux arm64, native-Wayland Glide, Bluetooth,
unlisted hardware, or unexercised Yearn product/signer combinations.
