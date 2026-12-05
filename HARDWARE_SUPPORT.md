# Signer and platform support reference

This reference records signer and platform tests. For each release candidate,
use the [qualification checklist](QUALIFICATION.md) and [release procedure](RELEASE.md).
See [OS-backed signer protection](OS_SIGNER_PROTECTION.md) for software-signer storage.

## Evidence labels

**Physical** means tested on a real device. **Automated** means covered by tests,
usually with simulated devices. **Implemented** means code exists but qualification
is incomplete. The runtime `signingCapabilities` profile controls available features;
it does not record physical testing.

## Current support matrix

| Signer or platform              | Transport/package                  | Evidence and release boundary                                                                                                                                                            |
| ------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trezor Safe 7                   | Suite Desktop / Connect web 10.0.1 | Automated Suite-client checks. Physical qualification of this path is pending; earlier direct USB tests are recorded below.                                                              |
| Trezor Model One                | Suite Desktop / Connect web 10.0.1 | Automated Suite-client checks. Previously user-tested with bundled Connect 10; the Suite path needs physical qualification.                                                              |
| Other Trezor models             | Suite Desktop / Connect web        | Shared client implementation; not physically qualified.                                                                                                                                  |
| Trezor Safe 7 Bluetooth         | Suite-managed                      | Not qualified. Wren has no direct Bluetooth transport.                                                                                                                                   |
| Ledger                          | USB HID                            | Automated adapter/device coverage; not physically requalified.                                                                                                                           |
| GridPlus Lattice1               | Vendor SDK/network                 | User-tested ETH sends, ERC-20 approvals and Hyperliquid agent approval in 0.1.12; automated adapter/device coverage. See the [release record](QUALIFICATION.md#0112-preparation-record). |
| Seed, private key, keystore     | Local encrypted signer worker      | Packaged import, unlock, signing, restart, removal, and automated signer coverage. Qualified on Linux x64; legacy limits apply.                                                          |
| Windows DPAPI signer protection | Electron `safeStorage`             | Implemented with unit, migration, backup, UI, and native package-probe coverage; native Windows VM checklist pending, so not platform-qualified.                                         |
| Linux x64 AppImage/deb          | Electron package                   | Package verification and live fresh, migrated AppImage, and deb-upgrade runs. Current release target.                                                                                    |
| Windows x64                     | Electron/NSIS package              | Unsigned preview. The release workflow checks runtime and unsigned state; Windows is not platform-qualified.                                                                             |
| macOS x64/arm64                 | Electron DMG                       | Unqualified previews. The release workflow checks runtime, ad-hoc seals, and no Apple identity; physical qualification remains separate.                                                 |
| Linux arm64 AppImage/tar.gz     | Electron package                   | Real unsigned native CI smoke packages pass archive/runtime verification; not released or platform-qualified.                                                                            |

Wren 0.1.13 connects to Trezor through Suite Desktop. See the
[Trezor connection guide](TREZOR_SUITE.md)
and the [0.1.13 test record](QUALIFICATION.md#trezor-suite-client-candidate).

## Trezor limitations

The following physical results cover the earlier direct USB integration. They
do not qualify the new Suite client. Model One and Safe 7 signing were tested
on those earlier Wren builds.

Wren 0.1.11 user testing covered Safe 7 mainnet signing, cancellation and USB
reconnect with Connect 10. Model One was also user-tested with Connect 10.
The full Safe 7 pairing, address, message and EIP-712 checks were not repeated.
For 0.1.12, user checks covered Linux startup, Trezor signing and reconnect.
The model and firmware were not recorded for those checks.

Connect 10 already handles firmware clear-signing definition requests. Trezor
lists Model T, Safe 3, Safe 5, and Safe 7 with Universal firmware 2.12.4 or later
for registered-contract clear signing; Model One does not support that display
feature. Wren-specific display qualification remains separate from the signing
tests above. See the [investigation and proposed checks](TREZOR_CLEAR_SIGNING.md)
and [vendor coverage](https://trezor.io/guides/sending-receiving-staking-funds/interacting-with-smart-contracts/clear-signing-on-trezor).

The earlier bundled Connect 10.0.1 sent v1 external metadata; Model One
firmware 1.14.2 requires v2. Suite now selects and fetches metadata. Wren does
not patch its loader. See the historical investigation above.

The pre-separation `0.8.0` qualification covered fresh Safe 7 pairing, full
address display, rejection, personal signing, and EIP-712 review. After
transaction-state and balance-rendering fixes, Wren repeated physical address
verification, Base Sepolia signing/broadcast, and USB reconnect without a
reload loop. Suite now handles pairing; Wren no longer renders the pairing prompt.

On Model One, EIP-712 displays domain and message hashes rather than
structured fields. Wren warns before typed-data or permit approval; verify
every field in Wren before comparing device hashes. Trezor safety checks can
reject a transaction whose account coin type differs from the network
definition. For example, Base Sepolia uses coin type 1 while Wren's Ethereum
path uses 60. Wren leaves the device setting unchanged and reports the request
unsigned. Use a network-matching account, or select Prompt safety checks in
Trezor Suite only if you understand the mismatched-coin-key risk.

## Access lists

Wren validates, simulates, displays, and preserves complete ordered EIP-2930
access lists. Software, Ledger, and Lattice preserve them in typed
transactions. Trezor accepts them in EIP-1559 type-2 signing, which has
deterministic adapter coverage. The Trezor Connect API has no type-1
request, so Wren rejects type-1 Trezor transactions rather than changing their
bytes. These paths have not received new physical-device qualification.

## Ledger device review

Wren sends contract calldata without Ledger display metadata. The review asks
you to check the Ledger screen. For EIP-712, Wren sends the domain and message
hashes. Wren requires you to acknowledge that before signing.

Qualification of Ledger's transaction metadata and structured EIP-712 paths is
pending. Use the [Ledger wallet integration guide](https://developers.ledger.com/docs/clear-signing/for-wallets)
and the device review checks below.

## Lattice transaction review

Wren 0.1.12 uses generic EVM requests with firmware 0.15 or later. They preserve
transaction bytes, including fees and ordered access lists.

Decoders use bundled standard ABIs without external lookups. Unknown or malformed
calldata stays raw for device review. Shared ERC-20 and ERC-721 calls use neutral
argument labels. Lattice can prehash complex or oversized EIP-712 requests. Wren
requires acknowledgement when the firmware field limit confirms hash-only signing.

Signing uses the configured Lattice relay. Automated tests prepare requests with
the real SDK and use simulated signatures. A [0.1.12 user report](https://github.com/jorphex/wren/issues/105#issuecomment-6710042533)
confirms ETH sends, CowSwap ERC-20 approvals and Hyperliquid agent-approval signing
on a physical Lattice. The firmware version and detailed device-display results
were not reported.

## Regression guidance

Use a test account and network with no valuable assets. For a Safe 7 test:

1. Use a packaged Linux x64 artifact.
2. Record firmware, Suite version, Connect version, OS, kernel, and artifact checksum.
3. Open Suite Desktop, allow Wren, then pair and reconnect once.
4. Verify the full address on the device.
5. Sign independently verified personal-message and supported EIP-712 fixtures.
6. Review and sign a zero-value testnet transfer to the same account.
7. Lock, disconnect, reconnect, and quit Wren.

No request should remain stuck. No plaintext secret should appear in logs.

For Ledger or Lattice, also record model, firmware/app version, transport,
derivation path, and fixture. At minimum test discovery, address display,
personal signing, typed data, EIP-1559 signing, rejection, reconnect, and
shutdown. Automated tests must not broadcast, use physical devices by default,
or share ports/profile data with an installed Wren instance.

For device display qualification, compare the Wren and device screens for an ETH
transfer, a USDC transfer and approval, an NFT approval, a registered contract
call, an unknown call, and a Permit2 signature. Record the displayed action,
network, address, amount or token ID, and any raw-data or hash prompt. Use
disposable accounts and reject on-device for display-only checks. Record coverage
by model, firmware, and request.

GridPlus pairings retain the legacy `Frame[-tag]` permission ID so existing
devices do not silently lose access. Wren labels it as legacy; changing it
needs a separately qualified re-pairing migration. Record candidate hardware
evidence in [QUALIFICATION.md](QUALIFICATION.md).
