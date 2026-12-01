import { createContext, useMemo } from 'react'

const ExternalServicesContext = createContext(undefined)

export function ExternalServicesProvider({ settings, artworkRevision, children }) {
  const value = useMemo(() => ({ ...settings, artworkRevision }), [settings, artworkRevision])
  return <ExternalServicesContext.Provider value={value}>{children}</ExternalServicesContext.Provider>
}

export default ExternalServicesContext
