// Keep an audio track or mesh as a byte buffer in the extension. Older
// Chromium versions have no Uint8Array base64 methods. Avoid Array.from's
// temporary array of one string per byte on those builds.
export function from64(value) {
  if (typeof value !== 'string') throw Error('missingMedia')
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(value)
  const raw = atob(value),
    data = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i)
  return data
}
export function as64(bytes) {
  if (bytes.toBase64) return bytes.toBase64()
  const parts = []
  // All non-final pieces must be a multiple of three bytes to avoid padding.
  const length = 3 * 8192
  for (let i = 0; i < bytes.length; i += length)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + length))))
  return parts.join('')
}
export function fileBytes(file) {
  return file.data instanceof Uint8Array ? file.data : from64(file.base64)
}
export async function hash(bytes) {
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(result), (v) => v.toString(16).padStart(2, '0')).join('')
}
