const encoder = new TextEncoder()

export async function hmac(secret: string, value: string): Promise<string> {
  if (!secret) throw new Error('SESSION_SECRET is not set')
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(value))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
