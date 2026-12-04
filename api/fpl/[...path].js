/**
 * Same-origin proxy for the public FPL API in production.
 *
 * The Vite dev proxy does not exist in the deployed build, so this Vercel
 * serverless function serves /api/fpl/* instead. The browser only ever talks
 * to same-origin relative URLs; this function fetches upstream server-side.
 *
 * Only public, documented-by-observation GET endpoints are proxied. The
 * upstream API redirects slash-less paths to slashed ones, so exactly one
 * trailing slash is enforced here to avoid a redirect hop that would end
 * cross-origin. Responses carry short shared-cache headers matching the
 * app's five-minute stale time.
 *
 * Logging: every invocation emits one JSON line (start) and one (result) —
 * visible in the Vercel dashboard under the project's Logs tab, filtered to
 * this function. GET /api/fpl/health answers without touching the upstream,
 * to separate routing problems from upstream failures.
 */

const UPSTREAM_BASE = 'https://fantasy.premierleague.com/api'
const SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/
const TIMEOUT_MS = 15000

function log(event, fields = {}) {
  console.log(JSON.stringify({ event, ...fields }))
}

/**
 * Extract the endpoint segments from whatever shape of request URL the
 * runtime provides: a bare path ("/api/fpl/history"), an absolute URL
 * ("https://host/api/fpl/history") — both observed/possible on Vercel's
 * runtimes — with or without a query string.
 */
function extractSegments(requestUrl) {
  const withoutQuery = String(requestUrl ?? '').split('?')[0]
  let pathname = withoutQuery
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(withoutQuery)) {
    try {
      pathname = new URL(withoutQuery).pathname
    } catch {
      return []
    }
  }
  return pathname.replace(/^\/api\/fpl\//, '').split('/').filter(Boolean)
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(payload))
}

export default async function handler(req, res) {
  const startedAt = Date.now()
  // Derive the endpoint from the URL itself: on Vercel's streaming runtime
  // req.query.path proved unreliable (an empty path produced spurious 404s),
  // and with "trailingSlash": false the platform 308-redirects slashed URLs
  // here before this handler runs.
  const segments = extractSegments(req.url)
  const upstreamPath = segments.join('/')
  log('request', { method: req.method, path: upstreamPath, url: req.url })

  if (req.method !== 'GET') {
    log('rejected', { reason: 'method' })
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }
  if (segments.length === 0) {
    log('rejected', { reason: 'empty-path' })
    sendJson(res, 404, { error: 'Not found' })
    return
  }
  // Health check answers without touching the upstream, so a 200 here proves
  // routing and this function work even when the FPL API is unreachable.
  if (segments.length === 1 && segments[0] === 'health') {
    log('health')
    sendJson(res, 200, { ok: true, timestamp: new Date().toISOString() })
    return
  }
  // Reject anything that is not a plain endpoint segment (e.g. path
  // traversal or query smuggling); the FPL API uses only simple identifiers.
  if (!segments.every((segment) => SEGMENT_PATTERN.test(segment))) {
    log('rejected', { reason: 'invalid-path', url: req.url, segments })
    sendJson(res, 400, { error: 'Invalid FPL API path' })
    return
  }

  const upstreamUrl = `${UPSTREAM_BASE}/${upstreamPath}/`
  try {
    const response = await fetch(upstreamUrl, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const body = new Uint8Array(await response.arrayBuffer())
    res.statusCode = response.status
    res.setHeader(
      'Content-Type',
      response.headers.get('content-type') ?? 'application/json',
    )
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600')
    res.end(body)
    log('done', {
      upstreamUrl,
      status: response.status,
      bytes: body.length,
      ms: Date.now() - startedAt,
    })
  } catch (error) {
    log('upstream-error', {
      upstreamUrl,
      ms: Date.now() - startedAt,
      error: error.message,
      errorName: error.name,
    })
    sendJson(res, 502, { error: `FPL request failed: ${error.message}` })
  }
}
