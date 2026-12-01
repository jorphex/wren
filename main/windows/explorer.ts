import { shell } from 'electron'
import store from '../store'
import type { ChainId } from '../store/state'

export function openBlockExplorer({ id, type }: ChainId, hash?: string, account?: string) {
  const configuredExplorer = store('main.networks', type, id, 'explorer')
  if (typeof configuredExplorer !== 'string') return

  let explorerUrl: URL
  try {
    explorerUrl = new URL(configuredExplorer)
  } catch {
    return
  }
  if (
    (explorerUrl.protocol !== 'https:' && explorerUrl.protocol !== 'http:') ||
    explorerUrl.username ||
    explorerUrl.password
  ) {
    return
  }

  const suffix = hash ? `/tx/${hash}` : account ? `/address/${account}` : ''
  if (suffix) explorerUrl.pathname = `${explorerUrl.pathname.replace(/\/+$/, '')}${suffix}`
  return shell.openExternal(explorerUrl.toString())
}
