// The cloud manifest as last read, per workspace: an automatic check runs
// every few minutes and almost always finds it unchanged, so it asks "only if
// it is no longer this revision" (If-None-Match) and a 304 costs no download.
// In memory only: the first check after a start reads it in full.
//
// What a 304 must never do is hide another device's change:
// - Only bytes a GET returned are kept, never the ones this device wrote (the
//   check after an upload reads the manifest once in full).
// - Some WebDAV servers make the ETag from the modification second + size: two
//   writes within one second can share it. A manifest read within 2 s of its
//   last write (the server's own clock: Date - Last-Modified) is not kept, nor
//   one whose server does not say.
// - Once an hour it is read in full anyway.
// The commit of a run is conditional on the revision as before (If-Match).

const FULL_READ_MS = 60 * 60 * 1000
const SETTLED_MS = 2000

// Was the object last written at least 2 s before this answer?
export function isSettled(headers) {
  const age = Date.parse(headers?.get?.('date') || '') - Date.parse(headers?.get?.('last-modified') || '')
  return age >= SETTLED_MS
}

// A service that cannot take the condition on a GET (a proxy that drops the
// signed header → 403): the provider reads again without it.
export const refusesCondition = (status) => [400, 403, 412, 501].includes(status)

export class ManifestCache {
  constructor({ now = Date.now } = {}) {
    this.now = now
    this.entries = new Map()
  }

  clear() { this.entries.clear() }

  // provider.get() of `path`, from memory when the cloud says it is the same.
  async read(key, provider, path) {
    const known = this.entries.get(key)
    const ask = known && this.now() - known.at < FULL_READ_MS
    const remote = await provider.get(path, ask ? { ifNoneMatch: known.revision } : {})
    if (ask && remote?.notModified) return { bytes: known.bytes, revision: known.revision }
    if (remote?.revision && remote.settled) this.entries.set(key, { bytes: remote.bytes, revision: remote.revision, at: this.now() })
    else this.entries.delete(key)
    return remote
  }
}
