<p align="center">
  <img src="asset/brand/exports/app/wren-app-icon-512.png" alt="Wren" width="150" />
</p>

<h1 align="center">Wren</h1>

<p align="center">A desktop EVM wallet for reviewing and signing requests from browsers and native apps.</p>

<p align="center">
  <a href="https://getwren.xyz">Website</a> ·
  <a href="https://github.com/jorphex/wren/releases">Download</a> ·
  <a href="https://github.com/jorphex/wren-companion/releases">Companion</a> ·
  <a href="https://github.com/jorphex/wren/releases/latest">What’s new</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="RPC_COMPATIBILITY.md">Developer reference</a>
</p>

Review app requests in Wren. Each app has its own account permission and network route.

## Highlights

- Clear reviews for transactions, approvals, permits, messages, EIP-712, SIWE,
  EIP-7702 revocation, and sequential EIP-5792 calls.
- Previews of expected asset changes from configured-RPC simulation, with calldata
  and trace details available when supported.
- Adjustable token allowances with a **Use balance** shortcut, editable fees and
  nonces, and compact transaction progress.
- Encrypted software signers, supported hardware wallets, watch-only accounts,
  and per-app permissions.
- Local contacts, Send, multi-asset Sweep, and an allowlisted Yearn Earn catalog.

See [supported standards](SUPPORTED_EIPS.md),
[execution boundaries](EXECUTION_BOUNDARIES.md), and
[Yearn Earn](YEARN_EARN.md) for exact behavior.

## Account activity

Activity tracks direct transactions and standard token events for saved
addresses on enabled, connected networks. Entries with no known submitting app
show **Observed on** followed by the network. Activity uses specific names for
verified ETH wraps and unwraps and shows unverified incoming transfers as token
events.

Live monitoring starts at the current chain position and resumes from saved
progress. Mined transaction alerts appear while Wren is hidden and within 60
seconds of the block timestamp. Catch-up entries are silent. Alerts omit amounts
and addresses, and clicking opens the transaction in the configured explorer.
Use **Wallet activity notifications** in Settings to turn them off.

Open **Find earlier activity** to scan up to 20 finalized blocks at a time
through the selected network's RPC. You can start at a specific block or page
backward. Wren keeps verified matches when some evidence is unavailable.
Historical scans are silent and use the usual 90-day Activity retention.
For internal calls, the sampled RPCs lacked the required traces. See
[RPC coverage](RPC_COMPATIBILITY.md#activity-and-approval-evidence).

## Find tokens

Open **Tokens** in Control Center and choose **Find tokens**. Select a saved
account and a connected network. **Recent activity** looks for incoming tokens
Wren saw in the past seven days. **Token catalog** checks Wren’s bundled list.
Both use your configured RPC to check balances.

**Alchemy** can look for other ERC-20 holdings on Base and Robinhood Chain.
Add your own API key in **Settings → Advanced**, then choose **Look up tokens**
in **Find tokens**. Wren sends the selected address and network to Alchemy and
checks the results through your RPC. Select **Load more** to check the next page.

Select **Add** beside a result to track it. If you have a token’s contract
address, you can also use **Add token** in **Tokens**.

## Token approvals

On the account screen, open **Approvals** below the balance card. The list
includes Wren submissions and observed standard approval events. **Find older
approvals** searches up to 20 finalized blocks across contracts on one network.
Enter a token or NFT contract to search up to 1,000 blocks at a time. You can
start at an earlier block.

**Refresh** checks current ERC-20 allowances, ERC-721 token approvals and
ERC-721/1155 operator permissions through the configured RPC. **Revoke** puts
the applicable transaction into normal review and Wren checks the resulting
permission after execution. An approval event can identify a permission,
including one created by a mined permit. Unused permit signatures follow
their own nonce and expiry rules. Wren's local signing history is in Activity.

On supported networks, Approvals also shows standing Permit2 allowances.
Wren checks the app's limit, expiry, and the token's approval to Permit2.
**Revoke** clears the chosen app's allowance for that token after transaction review.

Records stay on this device for up to a year, with a limit of 500. They are
excluded from profile backups. **Forget observed approvals** clears the local list
and leaves onchain permissions in effect.

## Support

Use Companion 0.1.3 for connection retry fixes. Companion 0.1.2 also works.
Linux x64 is the main release target. Windows and macOS are unqualified previews.
Linux arm64 has automated package checks only. Read
[Signer and platform support](HARDWARE_SUPPORT.md) for tested platforms, signers, and limits.

For Trezor, open Trezor Suite Desktop on the same computer.
See the [Trezor connection guide](TREZOR_SUITE.md).

## Install

Download Wren and `SHA256SUMS` from the
[desktop releases page](https://github.com/jorphex/wren/releases).

### Linux x64

Verify the downloaded files:

```bash
sha256sum --check --ignore-missing SHA256SUMS
```

Run the AppImage:

```bash
chmod +x Wren-0.1.13.AppImage
./Wren-0.1.13.AppImage
```

Or install the deb:

```bash
sudo apt install ./wren_0.1.13_amd64.deb
```

Linux packages are unsigned. Checksums and GitHub attestations verify their
release identity.

### Windows and macOS previews

Windows x64 is unsigned and may show an unknown-publisher warning; follow the
[Windows preview guide](WINDOWS_RELEASE_QUALIFICATION.md). macOS Intel and Apple
Silicon builds are ad-hoc signed and unnotarized; follow the
[macOS preview guide](MACOS_UNNOTARIZED.md). Future Windows signing will follow
the [code-signing policy](CODE_SIGNING_POLICY.md).

### Browser companion

Chrome and Brave users can install
[Wren Companion from the Chrome Web Store](https://chromewebstore.google.com/detail/wren-companion/ifimccfajfbgligbhcgfapdagpnfkbhn).
Firefox users can install
[Wren Companion from Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/wren-companion/).
Manual Chrome and Firefox archives are available
from the [Companion releases page](https://github.com/jorphex/wren-companion/releases).

Compare the six-digit code shown by Wren and Companion before pairing.

### Import a Frame profile

Wren does not read Frame’s live profile. To import a private copy:

1. Close both apps.
2. Back up `~/.config/frame`.
3. Run this command before Wren creates its profile:

```bash
./Wren-0.1.13.AppImage --import-frame-profile
```

The import copies only the supported configuration and encrypted signer files.
Frame remains unchanged.

## Build from source

The repository pins Node and npm. On Ubuntu or Debian:

```bash
sudo apt-get update
sudo apt-get install build-essential libudev-dev libusb-1.0-0-dev
git clone https://github.com/jorphex/wren.git
cd wren
nvm install
nvm use
npm install --global npm@11.12.0
npm run setup:ci
npm run prod
```

For packaging and qualification, follow the
[release procedure](RELEASE.md) and [qualification checklist](QUALIFICATION.md).

## Privacy

Wren has no hosted wallet backend. Common network requests use these services:

Use **Settings → Privacy → External services** to pause optional requests or
turn off one feature. The main switch keeps your individual choices for later.
Configured RPCs and signer connections stay available.

| Purpose                 | Service                   | Shared data                                                        |
| ----------------------- | ------------------------- | ------------------------------------------------------------------ |
| EVM RPC                 | PublicNode                | IP address, queries, calldata, and submitted transactions          |
| Privacy Pools           | 0xbow                     | IP address, chain queries, and relayed payout details              |
| Pool proof files        | Pinata or IPFS.io         | IP address and the requested circuit content ID                    |
| USD prices              | DefiLlama; GeckoTerminal  | IP address, network and token IDs; no wallet address               |
| IPFS token metadata     | IPFS.io or custom gateway | IP address and the requested content ID and path                   |
| Earn catalog            | Yearn Kong                | A fixed catalog request; no account data                           |
| Token artwork           | Reviewed CoinGecko host   | Recognized artwork requests only                                   |
| Contract names and ABIs | Sourcify; Etherscan       | IP address, network and contract address                           |
| Optional token lookup   | Alchemy                   | IP address, selected wallet address, network, and API key          |
| Off-chain ENS           | Resolver's gateway        | IP address and name or address lookup                              |
| Desktop updates         | GitHub                    | IP address and release requests                                    |
| Trezor                  | Suite Desktop, local      | Selected device, address paths, messages and proposed transactions |

Privacy Pools uses the configured RPC for public deposits, note discovery, and
public recovery. Private payouts need an RPC that reads state at finalized blocks.

With external services paused, recovery uses the proof files cached on this
device. A profile without cached proof files needs one download with services
enabled. Opening with services paused may require an archive RPC.

GeckoTerminal supplies Robinhood Chain prices and fills missing quotes on supported
networks. Lookups run from the desktop and resume after rate limits. Previous
quotes can remain during retries. Wren does not show a 24-hour change for these quotes.
See [pricing and network details](THREAT_MODEL.md#remote-services-and-content)
for supported networks, pool rules and cache limits.

Wren protects saved Alchemy and Etherscan API keys with the OS credential store.
On macOS, Wren uses Keychain.

Trezor Suite Desktop handles device prompts and requests for device metadata.

Wren does not contact Pylon or use an NFT indexer. Read the
[threat model](THREAT_MODEL.md) for other requests and data access. Custom RPC
and IPFS endpoints are supported through settings and environment configuration.

## Security and license

Please report vulnerabilities privately through the
[security policy](SECURITY.md). Only the latest published Wren release receives security fixes.

Wren is a community-maintained continuation of the
[Frame wallet](https://github.com/floating/frame). Wren's source code is licensed under the
[GNU GPL v3.0](LICENSE) (see [NOTICE](NOTICE) for copyright and attribution notices).
Dependencies have their own licenses.

The **Wren** name, wordmark, logos, and brand assets are reserved and not covered by the
GPL-3.0 code license. Forks and modified builds must rebrand so users can distinguish
official Wren releases from third-party builds.
