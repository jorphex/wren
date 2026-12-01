import React, { useContext, useState } from 'react'
import Restore from 'react-restore'
import svg from '../../../resources/svg'
import { REMOTE_ARTWORK_SCHEME, safeRemoteImageUrl } from '../../utils/image'
import WrenIcon from '../Icon'
import ExternalServicesContext from '../ExternalServicesContext'
import { externalServiceEnabled } from '../../domain/externalServices'

const wrenIconNames = Object.freeze({
  accounts: 'accounts',
  alert: 'alert',
  chain: 'network',
  check: 'check',
  close: 'close',
  copy: 'copy',
  ellipsis: 'ellipsis',
  file: 'file',
  gas: 'gas',
  inbox: 'requests',
  inventory: 'inventory',
  key: 'key',
  lock: 'lock',
  plug: 'apps',
  search: 'search',
  seedling: 'seedling',
  send: 'send',
  settings: 'settings',
  sidebar: 'sidebar',
  sign: 'sign',
  sync: 'sync',
  tokens: 'tokens'
})

const Glyph = ({ svgName, alt = '', fallback = '', svgSize, imageUrl, small }) => {
  const [imageFailed, setImageFailed] = useState(false)
  const resolvedSvgSize = svgSize || 16

  if (imageUrl && !imageFailed) {
    return <img src={imageUrl} alt={alt} onError={() => setImageFailed(true)} />
  }
  if (svgName) {
    const iconName = svgName.toLowerCase()
    const ethChains = ['ethereum', 'mainnet', 'görli', 'sepolia', 'ropsten', 'rinkeby', 'kovan']
    if (ethChains.includes(iconName)) {
      return svg.eth(svgSize || (small ? 13 : 16))
    }

    if (wrenIconNames[iconName]) {
      return <WrenIcon label={alt || undefined} name={wrenIconNames[iconName]} size={resolvedSvgSize} />
    }

    const svgIcon = svg[iconName]
    return svgIcon ? svgIcon(resolvedSvgSize) : null
  }

  if (fallback) {
    return (
      <span className='ringIconFallback' aria-hidden='true'>
        {fallback}
      </span>
    )
  }

  return svg.eth(svgSize || (small ? 13 : 18))
}

export const RingIconGlyph = ({ img, bundledImg, ...props }) => {
  const settings = useContext(ExternalServicesContext)
  const remoteImageUrl =
    !bundledImg && externalServiceEnabled(settings, 'artwork')
      ? safeRemoteImageUrl(img).replace(/^https:/, `${REMOTE_ARTWORK_SCHEME}:`)
      : ''
  const imageUrl = bundledImg || remoteImageUrl
  const key = remoteImageUrl ? `${settings?.artworkRevision ?? 0}:${remoteImageUrl}` : imageUrl
  return <Glyph key={key} imageUrl={imageUrl} {...props} />
}

class RingIcon extends React.Component {
  constructor(...args) {
    super(...args)
    this.state = {}
  }

  render() {
    const { color, svgName, svgSize, img, small, block, noRing, alt } = this.props
    let ringIconClass = 'ringIcon'
    if (small) ringIconClass += ' ringIconSmall'
    if (block) ringIconClass += ' ringIconBlock'
    if (noRing) ringIconClass += ' ringIconNoRing'
    return (
      <div
        className={ringIconClass}
        style={{
          borderColor: color
        }}
      >
        <div className='ringIconInner' style={block ? { color } : { background: color }}>
          <RingIconGlyph svgName={svgName} svgSize={svgSize} img={img} alt={alt} small={small} />
        </div>
      </div>
    )
  }
}

export default Restore.connect(RingIcon)
