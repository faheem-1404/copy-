import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { promisify } from 'node:util'

// Node 20 does not hand back promises from the brotli helpers, so both are
// promisified explicitly rather than relying on the sync-returning overloads.
const gzipAsync = promisify(zlib.gzip)
const brotliAsync = promisify(zlib.brotliCompress)

/**
 * Gzips the catalog payload for `vite dev`.
 *
 * Production already compresses /data/*.json at the edge, so this only affects
 * local development - which is exactly where the "catalog is taking forever"
 * report came from. Vite's dev server serves public/ uncompressed: the catalog
 * goes out at its full ~6.8 MB over loopback, every reload, and JSON.parse on
 * top. Compressed it is ~1.2 MB, which is the same order as production and
 * stops dev from being a worse experience than the deployed site.
 *
 * Registered ahead of Vite's own static middleware so it wins for /data/*.json
 * and hands off to everything else. Compressed buffers are cached in memory and
 * keyed by path + mtime, so the gzip cost is paid once per rebuild.
 */
const DATA_PREFIX = '/data/'
const CACHE = new Map()

function pickEncoding(acceptEncoding = '') {
  // br first: the catalog parts are the largest responses the app makes.
  if (/\bbr\b/.test(acceptEncoding)) return 'br'
  if (/\bgzip\b/.test(acceptEncoding)) return 'gzip'
  return null
}

async function compressed(file, encoding) {
  const info = await stat(file)
  const hit = CACHE.get(file)
  if (hit && hit.mtimeMs === info.mtimeMs && hit.encoding === encoding) return hit

  const raw = await new Promise((resolve, reject) => {
    const chunks = []
    const stream = createReadStream(file)
    stream.on('data', (c) => chunks.push(c))
    stream.on('error', reject)
    stream.on('end', () => resolve(Buffer.concat(chunks)))
  })

  const body =
    encoding === 'br' ? await brotliAsync(raw) : await gzipAsync(raw, { level: 6 })

  const entry = { body, mtimeMs: info.mtimeMs, encoding, etag: `W/"${info.size}-${info.mtimeMs}"` }
  CACHE.set(file, entry)
  return entry
}

export default function catalogCompression() {
  return {
    name: 'electrody-catalog-compression',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        // Wrapped, not async: an exception inside an async middleware is an
        // unhandled rejection that takes the whole dev server down. Compression
        // is an optimisation - if it ever fails, Vite's own static handler must
        // still be able to serve the file.
        handle(req, res).then(
          (handled) => {
            if (!handled) next()
          },
          (err) => {
            console.warn('[catalog-compression] falling back to plain file:', err?.message)
            next()
          }
        )
      })

      async function handle(req, res) {
        const url = (req.url || '').split('?')[0]
        if (!url.startsWith(DATA_PREFIX) || !url.endsWith('.json')) return false

        const file = path.join(server.config.publicDir, decodeURIComponent(url))
        // publicDir containment check: never let a crafted path escape it.
        if (!path.resolve(file).startsWith(path.resolve(server.config.publicDir))) return false

        const info = await stat(file).catch(() => null)
        if (!info || !info.isFile()) return false

        const encoding = pickEncoding(req.headers['accept-encoding'])
        if (!encoding) return false

        const entry = await compressed(file, encoding)
        if (req.headers['if-none-match'] === entry.etag) {
          res.statusCode = 304
          res.end()
          return true
        }

        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Content-Encoding', encoding)
        res.setHeader('Content-Length', entry.body.length)
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('ETag', entry.etag)
        res.setHeader('Vary', 'Accept-Encoding')
        res.end(req.method === 'HEAD' ? undefined : entry.body)
        return true
      }
    },
    // A rebuild replaces the files underneath us; the mtime check handles that,
    // but dropping the map keeps memory flat across long dev sessions.
    closeBundle() {
      CACHE.clear()
    },
  }
}