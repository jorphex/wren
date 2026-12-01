type CidModule = {
  CID: {
    parse: (value: string) => {
      toV1: () => { toString: () => string }
    }
  }
}

// TypeScript compiles import() to require() in this CommonJS project. Keep the
// native import boundary here until the main process itself migrates to ESM.
const nativeImport = new Function('specifier', 'return import(specifier)') as <T>(
  specifier: string
) => Promise<T>

let cidModule: Promise<CidModule> | undefined

export function loadCidModule() {
  cidModule ||= nativeImport<CidModule>('multiformats/cid')
  return cidModule
}
