import { useState } from 'react'
import Icon from '../../../resources/Components/Icon'
import { projectRecentRecipients } from '../../../resources/domain/recentRecipients/projection'

const COPY = {
  chooseAContact: 'Choose recipient',
  noContacts: 'No matching accounts or contacts.',
  noRecipients: 'No matching accounts, contacts, or recent recipients.',
  activeAccounts: 'Active accounts',
  activeWrenAccount: 'Active Wren account',
  currentAccount: 'Current account',
  savedContacts: 'Saved contacts',
  recentRecipients: 'Recent recipients',
  recentRecipientContext: 'Previously used on this device',
  recentRecipientSource: 'Recent recipient',
  searchContacts: 'Search accounts, contacts, and recent recipients'
}

export default function RecipientPicker({
  accounts: wallets,
  addressBook,
  currentAccount,
  onSelect,
  onClose,
  rememberRecentRecipients = false,
  recentRecipientUses = []
}) {
  const [query, setQuery] = useState('')
  const filter = query.trim().toLowerCase()
  const allAccounts = wallets.filter(({ status = 'ok' }) => status === 'ok')
  const accounts = allAccounts
    .filter(({ address = '', ensName = '', id = '', name = '' }) => {
      return !filter
        ? true
        : [address, ensName, id, name].some(
            (value) => typeof value === 'string' && value.toLowerCase().includes(filter)
          )
    })
    .sort((left, right) =>
      (left.ensName || left.name || left.address || left.id).localeCompare(
        right.ensName || right.name || right.address || right.id
      )
    )
  const allContacts = Object.values(addressBook)
  const contacts = allContacts
    .filter(({ address = '', name = '', note = '' }) =>
      !filter ? true : [address, name, note].some((value) => value.toLowerCase().includes(filter))
    )
    .sort((left, right) => left.name.localeCompare(right.name) || left.address.localeCompare(right.address))
  const hiddenRecentAddresses = new Set([
    ...allAccounts.flatMap(({ address, id }) =>
      [address, id].filter((value) => typeof value === 'string').map((value) => value.toLowerCase())
    ),
    ...allContacts.map(({ address }) => address.toLowerCase())
  ])
  const recentRecipients = rememberRecentRecipients
    ? projectRecentRecipients(recentRecipientUses)
        .filter(({ address }) => !hiddenRecentAddresses.has(address))
        .filter(({ address }) => !filter || address.includes(filter))
        .slice(0, 10)
    : []
  const noMatches = !accounts.length && !contacts.length && !recentRecipients.length

  return (
    <section
      className='sendPicker sendContactPicker cardShow'
      aria-label={COPY.chooseAContact}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && onClose) {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className='sendPickerSearch wrenInputGroup'>
        <Icon name='search' size={15} />
        <input
          autoFocus
          aria-label='Search recipients'
          className='wrenInput'
          onChange={(event) => setQuery(event.target.value)}
          placeholder={rememberRecentRecipients ? COPY.searchContacts : 'Search accounts and contacts'}
          value={query}
        />
      </div>
      <div className='sendContactList'>
        {accounts.length ? (
          <div className='sendPickerSection'>
            <h3>{COPY.activeAccounts}</h3>
            {accounts.map((account) => {
              const address = account.address || account.id
              const current = (account.id || address).toLowerCase() === currentAccount.toLowerCase()
              return (
                <button
                  className='sendContactOption'
                  key={`account:${account.id || address}`}
                  onClick={() => onSelect(address)}
                  type='button'
                >
                  <span className='sendContactIcon' aria-hidden='true'>
                    <Icon name='accounts' size={17} />
                  </span>
                  <span className='sendContactIdentity'>
                    <strong>{account.ensName || account.name || 'Account'}</strong>
                    <code>{address}</code>
                  </span>
                  <span className='sendContactContext'>
                    {current ? COPY.currentAccount : COPY.activeWrenAccount}
                  </span>
                </button>
              )
            })}
          </div>
        ) : null}
        {contacts.length ? (
          <div className='sendPickerSection'>
            <h3>{COPY.savedContacts}</h3>
            {contacts.map((contact) => (
              <button
                className='sendContactOption'
                key={contact.address.toLowerCase()}
                onClick={() => onSelect(contact.address)}
                type='button'
              >
                <span className='sendContactIcon' aria-hidden='true'>
                  <Icon name='contacts' size={17} />
                </span>
                <span className='sendContactIdentity'>
                  <strong>{contact.name}</strong>
                  <code>{contact.address}</code>
                </span>
                <span className='sendContactContext'>
                  {contact.provenance.status === 'verified-out-of-band' ? 'Checked outside Wren' : 'Saved'}
                </span>
              </button>
            ))}
          </div>
        ) : null}
        {recentRecipients.length ? (
          <div className='sendPickerSection sendRecentRecipients' aria-labelledby='send-recent-title'>
            <h3 id='send-recent-title'>{COPY.recentRecipients}</h3>
            {recentRecipients.map(({ address }) => (
              <button
                className='sendContactOption'
                key={`recent:${address}`}
                onClick={() => onSelect(address, COPY.recentRecipientSource)}
                type='button'
              >
                <span className='sendContactIcon' aria-hidden='true'>
                  <Icon name='send' size={17} />
                </span>
                <span className='sendContactIdentity'>
                  <strong>Recent recipient</strong>
                  <code>{address}</code>
                </span>
                <span className='sendContactContext'>{COPY.recentRecipientContext}</span>
              </button>
            ))}
          </div>
        ) : null}
        {noMatches ? (
          <div className='sendPickerEmpty'>
            {rememberRecentRecipients ? COPY.noRecipients : COPY.noContacts}
          </div>
        ) : null}
      </div>
    </section>
  )
}
