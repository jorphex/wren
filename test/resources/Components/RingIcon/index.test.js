import { fireEvent, render, screen } from '@testing-library/react'

import { RingIconGlyph } from '../../../../resources/Components/RingIcon'
import ExternalServicesContext, {
  ExternalServicesProvider
} from '../../../../resources/Components/ExternalServicesContext'

test('uses a symbol initial when a remote token image fails', () => {
  render(<RingIconGlyph alt='USDC' fallback='U' img='https://assets.coingecko.com/usdc.png' />)

  fireEvent.error(screen.getByRole('img', { name: 'USDC' }))

  expect(screen.getByText('U')).toBeTruthy()
  expect(screen.queryByRole('img', { name: 'USDC' })).toBeNull()
})

test('retries remote artwork after pausing and restoring it', () => {
  const icon = (artwork) => (
    <ExternalServicesContext.Provider value={{ enabled: true, choices: { artwork } }}>
      <RingIconGlyph alt='USDC' fallback='U' img='https://assets.coingecko.com/usdc.png' />
    </ExternalServicesContext.Provider>
  )
  const { rerender } = render(icon(true))

  fireEvent.error(screen.getByRole('img', { name: 'USDC' }))
  expect(screen.getByText('U')).toBeTruthy()
  rerender(icon(false))
  expect(screen.queryByRole('img', { name: 'USDC' })).toBeNull()
  rerender(icon(true))

  expect(screen.getByRole('img', { name: 'USDC' }).getAttribute('src')).toBe(
    'wren-artwork://assets.coingecko.com/usdc.png'
  )
})

test('retries cancelled remote artwork when the off state was skipped', () => {
  const artwork = (artworkRevision) => (
    <ExternalServicesProvider settings={{ enabled: true, choices: {} }} artworkRevision={artworkRevision}>
      <RingIconGlyph alt='USDC' fallback='U' img='https://assets.coingecko.com/usdc.png' />
      <RingIconGlyph alt='Bundled' fallback='B' bundledImg='/bundled.png' />
    </ExternalServicesProvider>
  )
  const { rerender } = render(artwork(0))
  fireEvent.error(screen.getByRole('img', { name: 'USDC' }))
  fireEvent.error(screen.getByRole('img', { name: 'Bundled' }))

  rerender(artwork(0))
  expect(screen.getByText('U')).toBeTruthy()
  rerender(artwork(1))

  expect(screen.getByRole('img', { name: 'USDC' }).getAttribute('src')).toBe(
    'wren-artwork://assets.coingecko.com/usdc.png'
  )
  expect(screen.getByText('B')).toBeTruthy()
})
