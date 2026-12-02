import { useState } from 'react'
import link from '../../../resources/link'
import Toggle from '../../../resources/Components/Toggle'
import { externalServiceEnabled } from '../../../resources/domain/externalServices'

const options = [
  ['prices', 'USD prices', 'DefiLlama and GeckoTerminal'],
  ['artwork', 'Remote artwork', 'CoinGecko'],
  ['contractLookups', 'Contract names and decoding', 'Sourcify and Etherscan'],
  ['earn', 'Earn vault data', 'Yearn. Existing positions and exits stay available.'],
  ['privacyPools', 'Privacy Pools', 'Pool screening, relayed payments, and proof downloads.'],
  ['ipfs', 'IPFS token metadata', 'IPFS gateway or Kubo'],
  ['offchainEns', 'Off-chain ENS', 'Gateways used by some ENS names'],
  ['updates', 'Automatic update checks', 'GitHub'],
  ['alchemy', 'Alchemy token lookup', 'Find tokens only'],
  ['verification', 'Publish and check verification', 'Sourcify and Etherscan']
]

export default function ExternalServices({ settings }) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const enabled = settings?.enabled !== false

  async function setChoice(feature, value) {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const result = await link.invoke('settings:setExternalService', feature, value)
      if (!result?.success) setError('Couldn’t save this setting.')
    } catch {
      setError('Couldn’t save this setting.')
    } finally {
      setPending(false)
    }
  }

  return (
    <section
      className='settingsExternalServices'
      aria-labelledby='settings-external-services'
      aria-busy={pending}
    >
      <div className='signerPermissionControls'>
        <h3 id='settings-external-services' className='signerPermissionSetting'>
          External services
        </h3>
        <Toggle
          label='Allow external services'
          checked={enabled}
          onChange={(value) => setChoice('all', value)}
        />
      </div>
      <p className='signerPermissionDetails'>Your configured RPCs and signers stay connected.</p>
      <div className='settingsExternalServiceChoices' data-disabled={!enabled}>
        {options.map(([feature, label, description]) => (
          <div key={feature} className='settingsExternalServiceRow'>
            <div>
              <div className='signerPermissionSetting'>{label}</div>
              <div className='signerPermissionDetails'>{description}</div>
            </div>
            <Toggle
              label={label}
              checked={externalServiceEnabled(settings, feature)}
              disabled={!enabled}
              onChange={(value) => setChoice(feature, value)}
            />
          </div>
        ))}
      </div>
      {error ? (
        <p role='status' className='signerPermissionDetails'>
          {error}
        </p>
      ) : null}
    </section>
  )
}
