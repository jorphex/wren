import { externalServiceEnabled, externalServices } from '../resources/domain/externalServices'
import type { ExternalService, ExternalServices } from '../resources/domain/externalServices'
import store from './store'

const active = new Map<ExternalService, AbortController>()

export const externalAllowed = (service: ExternalService) =>
  externalServiceEnabled(store('main.externalServices') as ExternalServices | undefined, service)

export function cancelDisabledExternalRequests() {
  for (const service of externalServices) {
    if (externalAllowed(service)) continue
    active.get(service)?.abort()
    active.delete(service)
  }
}

export function externalRequestSignal(service: ExternalService): AbortSignal {
  if (!externalAllowed(service)) return AbortSignal.abort()
  let controller = active.get(service)
  if (!controller) {
    controller = new AbortController()
    active.set(service, controller)
  }
  return controller.signal
}

export function externalFetch(service: ExternalService, fetchImpl: typeof fetch = fetch): typeof fetch {
  return async (request, options) => {
    const serviceSignal = externalRequestSignal(service)
    const signal = options?.signal ? AbortSignal.any([serviceSignal, options.signal]) : serviceSignal
    signal.throwIfAborted()
    return fetchImpl(request, { ...options, signal })
  }
}
