# Changelog

For release details and platform limits, see
[`release-notes`](release-notes) and the
[GitHub releases page](https://github.com/jorphex/wren/releases).

## Unreleased

## 0.1.16 - 2026-12-07

- Clarified desktop notifications with account, network, origin, and short transaction hash details; clicking opens Wren's Activity view.
- Kept the Send amount editable during Max quotes, auto-refreshed expired Max quotes, and polished Send and Sweep controls.
- Added automatic discovery for unknown incoming ERC-20 tokens from monitored activity and enabled Multicall3 discovery across verified catalog chains.
- Added signing progress status for signature requests and refined hardware hash-only and token approval review copy.
- Hardened Privacy Pools relay recovery, validation, and UI alignment.
- Added Wren empty-state illustrations for Activity, Approvals, and Privacy Pools, and cleaned up tray and dashboard styling.
- Enforced renderer/main security boundaries, workflow SHA pinning, and expanded log hygiene checks.

## 0.1.15 - 2026-12-04

- Added Privacy Pools for ETH and USDC on Ethereum and Base. Shield funds, send from your shielded balance, or unshield to a saved wallet.
- Added privacy settings to pause optional external services together or individually.
- Improved balance refresh, RPC recovery, transaction explorer links, and Activity notifications.
- Added direct BOLD withdrawals from unstaked yBOLD.

## 0.1.14 - 2026-11-30

- Added automatic catalog discovery and optional Alchemy lookups on Base and Robinhood Chain.
- Fixed **Find tokens** balance checks through your configured RPC.
- Added searches for earlier activity and approvals in block ranges.
- Added checks and revocation for observed NFT permissions and standing Permit2 allowances on supported networks.
- Expanded lookalike address checks and highlighted matching characters in signing review.
- Made incomplete transaction previews easier to spot.
- Sped up fallback previews on ZKsync Era.
- Improved recovery when balance updates stall.
- Added macOS Keychain support for Alchemy and Etherscan API keys.
- Added **Save name** to account settings. Refined Send and approval controls.
- Updated Ledger, icon, styling, archive, and development libraries.

## 0.1.13 - 2026-11-28

- Moved Trezor connection and signing to Trezor Suite Desktop.
- Verified signed transactions against the approved requests before sending.
- Grouped estimated asset changes. Kept each movement in **Advanced details**.
- Added a shortcut to save a reviewed contract address to Contacts.
- Added **Find tokens** to check recent activity and the token catalog.
- Updated the token catalog and removed three lookalikes from discovery.
- Asked for confirmation before turning off device protection or preparing a profile restore.
- Added **Try again** and **Reload dashboard** when the dashboard can't open.
- Moved Earn into the Control Center grid. Updated account setup and signing layouts.
- Fixed Earn rates and removed Katana vaults.
- Kept Earn actions visible in shorter windows. Hid the withdrawal form when you can't withdraw.
- Made selected options easier to see and matched button feedback across desktop.
- Updated Ledger and WebSocket libraries. Removed duplicate tests.

## 0.1.12 - 2026-11-07

- Added an Approvals list with RPC allowance checks and reviewed revocation. Included direct approvals found by Activity.
- Bound token-access consent to the reviewed request. Detected unlimited token and NFT operator approvals in call batches.
- Simplified signing reviews. Kept the account, fee and actions together, with separate acknowledgements and access to raw signed fields.
- Added spender contract names and readable token amounts to approval and permit reviews when matching metadata is available.
- Added token-event previews from compatible RPC traces.
- Fixed Lattice transaction request preparation and kept contract decoders local.
- Accepted flat Hyperliquid agent-approval messages without changing signed fields. Rejected unsupported nested namespaced structs before signing.
- Reduced balance-request batches and concurrency. Preserved successful reads, token edits and custom metadata.
- Aligned account setup, dashboard controls, Earn actions and transaction progress. Kept private-key creation visible under Advanced.
- Ended pending Trezor requests when Wren closes the bridge.
- Removed unused dependencies, UI code, fonts and artwork. Kept IPFS content hashes and endpoint settings.
- Updated Electron, Trezor, Ledger, WebSocket support and development tools. Patched redirect, validation and HTTP dependencies.

## 0.1.11 - 2026-10-01

- Fixed startup when saved RPC latency is invalid. Kept wallet and network settings.
- Measured RPC latency independently of system clock changes.
- Added recovery for failed or unresponsive wallet views.
- Set time limits for transaction checks and ignored late replies after cancellation.
- Prevented repeat Sign clicks during signer checks. Showed Submitting while sending.
- Used an enabled network for new site connections.
- Updated Trezor USB support to Connect 10. Kept existing accounts and signing features.
- Matched Trezor PIN, passphrase, and pairing replies to their active prompts.
- Updated Electron to 42.11.8 and Axios to 1.20.0 for security and stability fixes.
- Aligned Ledger dependencies and updated development tools.
- Removed redundant tests and kept behavioral regression coverage.

See [the 0.1.11 release notes](release-notes/v0.1.11.md) for testing and platform details.

## 0.1.10 - 2026-09-23

- Linked Firefox Companion buttons to the approved Firefox Add-ons listing.
- Updated Electron, React, Ledger libraries, validation, and development tools.
- Added background activity for direct transactions and standard token transfers
  across saved accounts. Calls outside Wren have a clear source label.
- Recognised common approvals, deposits, and withdrawals. Grouped external activity
  alerts and kept amounts and addresses out of notifications.
- Saved scan progress for reconnects and restarts, with reorg recovery and duplicate checks.

## 0.1.9 - 2026-09-09

- Updated Electron with browser and stability fixes, plus validation and test tools.
- Matched wallet and Control Center scrollbars with a thin, muted style.
- Used GeckoTerminal for Robinhood Chain token prices.
- Kept valid pool quotes when a later page fails and retried incomplete searches.
- Resumed queued token lookups after provider rate limits.
- Improved custom-token actions and kept token metadata visible.
- Removed network-list subtitles. Grouped network editor and Settings controls
  with a clear selected state.
- Updated the YAML parser to a patched release.
- Updated the IPFS importer while preserving content hashes.
- Reduced direct dependencies from 104 to 95. Removed unused packages and used
  built-in APIs for message decoding, Companion queries, network comparisons,
  and test cleanup.
- Excluded dependency source maps, type declarations, and reviewed SDK tests
  from desktop packages. This reduced the unpacked Linux test build by about 65 MiB.
- Added a token balance shortcut to approval and permit amount editors. Use balance
  sets the custom allowance to the displayed balance with full precision.
- Added tactile controls for approval amount options and the balance shortcut.
- Added GeckoTerminal prices for tokens that DefiLlama cannot price, including
  custom tokens on supported networks. Requests go directly from the desktop.
- Kept primary price updates running during token pool searches. Closed failed
  price responses to release their connections.
- Kept token prices separate by network and contract. Fixed token values in Send.
- Hid percentage changes when price history is unavailable.
- Removed all captions below the portfolio balance, including price and loading messages.
- Restored the original Control Center navigation rows without number counters.
- Made Receive open on click. Clicking outside closes the QR popover without
  activating a wallet control underneath.

See [the complete 0.1.9 release notes](release-notes/v0.1.9.md).

## 0.1.8 - 2026-09-05

### Changed

- Shortened UI text. Organized settings, account setup, app access, and
  technical details around the current task.
- Made Receive open a QR popover. Marked portfolio totals when prices or
  balances are incomplete.
- Separated the Send account and asset fields and clarified review, signer,
  broadcast, and confirmation states.
- Kept Earn positions and guardrail connection details visible. Aligned vault
  details and made cooldown actions easier to reach.
- Added readable funding summaries with exact values available in the same rows.

### Fixed

- Aligned setup fields and spaced recipient details and copy buttons.
  Fixed scrolling in contact forms and clipping in network action areas.
- Set a consistent minimum height for transaction action areas. Fixed status
  and recovery message placement in transaction, Sweep, and Wallet Calls reviews.
- Removed extra separators and Earn logo rings. Added space between actions
  and corrected the fee layout in compact windows.

### Maintenance

- Expanded component and isolated renderer tests for full, short, and scaled
  windows, open details, and recovery states.

See [the complete 0.1.8 release notes](release-notes/v0.1.8.md).

## 0.1.7 - 2026-09-04

### Fixed

- Kept transaction review stable while busy networks refresh fees and execution
  checks in the background.
- Accepted valid RPC quantities with leading zeroes by normalizing them before
  estimation, simulation, funding checks, and signing.
- Made funding retries refresh the request they belong to and reduced RPC
  failures to short, actionable messages without exposing raw provider errors.
- Kept token approval editors mounted through requested, custom, unlimited, and
  revoke updates, with the selected allowance shown immediately.
- Kept recognized approval reviews stable while simulation evidence refreshes.
- Accepted integrity-bearing Vyper 0.4.3 `solc_json` artifacts after validating
  their compiler metadata and source checksums.
- Accepted checksummed verification addresses, preserved specific artifact
  errors, and reopened matching saved jobs instead of repeating publication.
- Moved recent verification records below the active source-check flow and
  aligned them with Wren’s flat ledger design.

### Maintenance

- Expanded transaction, verification, and production-layout regression coverage
  and removed obsolete frontend code.
- Updated the transitive TOML and packaging XML parsers to patched releases.

See [the complete 0.1.7 release notes](release-notes/v0.1.7.md).

## 0.1.6 - 2026-09-03

### Changed

- Reworked transaction, approval, permit, delegation, deployment, batch, and
  signing reviews around one compact visual hierarchy.
- Grouped estimated asset changes into a clear ledger and simplified submitted,
  confirming, and confirmed transaction progress.
- Made requested, custom, unlimited, and revoke allowance adjustments easier to
  find while keeping the selected limit visible.
- Let a known app origin move to another enabled chain without a redundant
  network approval screen or account exposure.

### Fixed

- Restored account renaming in Account settings, including stable drafts during
  background refreshes and local-name display alongside ENS.
- Placed Rename and Remove in a balanced action row, sized empty and populated
  Activity to visible content, and clarified per-account app access management.
- Renamed the global app view to Connected apps and matched its badge to the apps visible there.
- Aligned wallet subviews to one 64px top bar and content grid.
- Made Accounts open the appropriate password, device PIN, passphrase, or
  reconnect flow when a selected signer is locked or unavailable.
- Kept decoded methods and supported transfer effects available in Activity,
  including wrapped-native deposits and withdrawals.
- Presented network fees and nonces consistently as editable controls where the
  transaction type supports them.
- Kept internal Wren fields out of the transaction review's Raw data view.
- Unified wallet and Control Center cards on one translucent surface treatment.

### Maintenance

- Patched the transitive `fast-uri` advisory, updated Electron from 42.8.0 to
  42.10.1, and refreshed other reviewed dependencies. Coordinated major upgrades
  remain deferred.

See [the complete 0.1.6 release notes](release-notes/v0.1.6.md).

## 0.1.5 - 2026-08-31

### Added

- Made Activity rows open detailed, keyboard-accessible views with exact timing,
  transaction hashes, explorer actions, native amounts, recipients, bounded
  contract-call context, and truthful partial Wallet Calls evidence.
- Kept on-demand transaction action details available for the full 90-day
  Activity window through a private, bounded main-process reference ledger.
- Added persistent Control Center navigation, clearer signing and watch-only
  account management, and direct create, import, watch, and network actions.
- Added a wallet portfolio summary, direct Send, address Copy and QR actions, and
  direct Chrome Web Store routing for Companion.
- Made the request summary identify the next review, its app, and pending or
  confirming state.

### Changed

- Made permit reviews state the account, token, amount, network, spender, expiry,
  signature type, and raw-data path more directly.
- Clarified token approval limits and warnings, Wallet Calls nonce and fee
  controls, and on-demand EIP-7702 revocation evidence.

### Fixed

- Reworked the desktop and wallet interface around one consistent visual hierarchy,
  including account selectors, Send and Sweep fields, request reviews, balances,
  Activity, navigation, empty states, spacing, and control alignment.
- Restored legacy Frame color palettes during profile migration and normalized
  mixed-case account keys without losing canonical account records.
- Kept Activity transaction references out of renderer state and profile backups;
  clearing Activity removes them with the visible history.
- Prevented unchanged retained transaction lifecycle evidence, including replacement
  observations, from recreating rows after Activity is cleared. A newer
  pending or terminal update may still appear.

### Distribution

- Kept Linux x64 as the qualified release target, Windows x64 explicitly unsigned,
  and macOS x64/arm64 explicitly ad-hoc-signed, unnotarized, and unqualified.
- Retained [Wren Companion 0.1.2](https://chromewebstore.google.com/detail/wren-companion/ifimccfajfbgligbhcgfapdagpnfkbhn)
  and authenticated protocol 3 as the paired browser boundary. Chrome store
  distribution is available; Firefox store review is pending.

See [the complete 0.1.5 release notes](release-notes/v0.1.5.md).

## 0.1.4 - 2026-08-24

### Fixed

- Restored native and ERC-20 sends on Base, Base Sepolia, Optimism, Optimism
  Sepolia, Zora, and recognized legacy OP Stack networks by encoding refreshed L1
  data fees as canonical JSON-RPC quantities.
- Made initial approval await fresh OP Stack fee evidence and made retained
  funding failures recoverable. Recheck refreshes failed gas estimates
  and current network fees before repeating the final fail-closed funding check.
- Kept FIFO transaction review moving after submission. Queued transactions are
  inspectable but read-only while Wren monitors earlier transactions for
  confirmation or reorganization without duplicating completion activity.
- Kept retry feedback from moving the warning and action controls, and restored a
  continuous Wren background across the Send panel and Review Send action.
- Bounded compiler-version validation so malformed source-verification input
  cannot trigger excessive regular-expression work.

### Distribution

- Added Intel and Apple Silicon macOS previews with attestations tied to the
  exact source commit.
  They are ad-hoc signed, unnotarized, have no Apple publisher identity, and are
  not physically qualified.
- Kept the Windows x64 installer explicitly unsigned and unqualified while the
  protected SignPath service is being provisioned.
- Made release SBOM identity portable across Linux, Windows, and macOS and
  consolidated qualified dependency updates.

See [the complete 0.1.4 release notes](release-notes/v0.1.4.md).

## Earlier releases

- [0.1.3](release-notes/v0.1.3.md)
- [0.1.2](release-notes/v0.1.2.md)
- [0.1.1](release-notes/v0.1.1.md)
- [0.1.0](release-notes/v0.1.0.md)
