import type { Fetcher } from './types.js'

// Validate each redirect separately. Hosts running against untrusted URLs must
// also restrict private network access at the transport/DNS layer.
function assertPublic(url: URL) {
  const host = url.hostname.replace(/\.$/, '')
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    !host.includes('.') ||
    /(?:^|\.)(?:local|localhost|internal|home|lan|onion)$/.test(host) ||
    /^(?:0|10|127|169\.254|192\.168|192\.0\.0|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.1[89]|22[4-9]|23\d|24\d|25[0-5])\./.test(
      host,
    )
  ) {
    throw new Error('Expected a public HTTP(S) URL')
  }
}

export async function download(
  input: string,
  limit: number,
  timeoutMs: number,
  fetcher: Fetcher = fetch,
) {
  let url = new URL(input)
  const signal = AbortSignal.timeout(timeoutMs)
  for (let redirects = 0; redirects <= 5; redirects++) {
    assertPublic(url)
    const response = await fetcher(url.href, {
      signal,
      redirect: 'manual',
      headers: { 'User-Agent': 'Pressline/1.0 (Kindle article reader)' },
    })
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      await response.body?.cancel()
      url = new URL(response.headers.get('location')!, url)
      continue
    }
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel()
      throw new Error('Download failed or exceeds size limit (HTTP ' + response.status + ')')
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > limit) {
        await reader.cancel()
        throw new Error('Download exceeds size limit')
      }
      chunks.push(value)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.length
    }
    return { bytes, url: url.href, contentType: response.headers.get('content-type') ?? '' }
  }
  throw new Error('Too many redirects')
}
