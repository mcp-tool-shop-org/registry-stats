import { createServer as httpCreateServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { stats, createCache, calc } from './index.js';
import type { StatsCache, StatsOptions } from './types.js';
import { RegistryError } from './types.js';
import { bindRequestSignal } from './fetch.js';

export interface ServerOptions {
  port?: number;
  /**
   * Interface to bind to (default: '127.0.0.1' — loopback only).
   * Set to '0.0.0.0' (or '::') to listen on all interfaces; do this only
   * when the server sits behind a trusted proxy or you intend public exposure.
   */
  host?: string;
  cache?: boolean;
  corsOrigin?: string;
  /** Max requests per IP per window (default: 60) */
  rateLimitMax?: number;
  /** Rate limit window in seconds (default: 60) */
  rateLimitWindowSeconds?: number;
  /** Upstream fetch timeout in ms (default: 30000) */
  requestTimeoutMs?: number;
  /**
   * Trust the X-Forwarded-For header for client IP (default: false).
   * When false, the rate limiter keys on the real socket address so a
   * spoofed X-Forwarded-For cannot bypass it. When true, the rightmost
   * trimmed hop is used. One appending proxy puts the client it saw at
   * the end; the leftmost value is attacker-supplied.
   */
  trustProxy?: boolean;
  /** Forwarded onto StatsOptions so serve honors the config file. */
  githubToken?: string;
  dockerToken?: string;
  /** Allowlist, including empty (query nothing). Omitted means every provider. */
  registries?: string[];
  cacheTtlMs?: number;
}

/** Resolve the bind host for serve(), defaulting to loopback. */
export function resolveServeHost(opts?: Pick<ServerOptions, 'host'>): string {
  return opts?.host ?? '127.0.0.1';
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;

// --- In-memory per-IP rate limiter ---

interface RateBucket {
  count: number;
  resetAt: number;
}

function createRateLimiter(maxRequests: number, windowSeconds: number) {
  const buckets = new Map<string, RateBucket>();

  // Periodic cleanup every 60s to avoid memory leaks
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [ip, bucket] of buckets) {
      if (now > bucket.resetAt) buckets.delete(ip);
    }
  }, 60_000);
  cleanup.unref();

  return {
    /** Returns true if the request is allowed, false if rate-limited. */
    allow(ip: string): boolean {
      const now = Date.now();
      const bucket = buckets.get(ip);
      if (!bucket || now > bucket.resetAt) {
        buckets.set(ip, { count: 1, resetAt: now + windowSeconds * 1000 });
        return true;
      }
      bucket.count++;
      return bucket.count <= maxRequests;
    },
    /** Exposed for testing — clear all buckets. */
    reset() {
      buckets.clear();
    },
  };
}

export { createRateLimiter };

// --- Helpers ---

/** Sanitize a value for use in a Content-Disposition filename. */
function sanitizeFilename(value: string): string {
  // Strip anything that isn't alphanumeric, dash, dot, underscore, or @/
  return value.replace(/[^a-zA-Z0-9._@/-]/g, '_').slice(0, 200);
}

function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function error(res: ServerResponse, message: string, status = 400) {
  json(res, { error: message }, status);
}

/** Operator log for a 500. The response body stays generic. */
function logServerError(err: unknown): void {
  const name = err instanceof Error ? err.name : 'Error';
  const message = err instanceof Error ? err.message : String(err);
  const registry = err instanceof RegistryError ? String(err.registry) : '';
  console.error(registry
    ? `registry-stats: ${name} (${registry}): ${message}`
    : `registry-stats: ${name}: ${message}`);
}

/** RegistryError → HTTP. A 4xx is the caller's mistake and passes through.
 *  Upstream 5xx and transport failures (status 0) are a bad gateway. */
function httpStatusForRegistryError(statusCode: number): number {
  if (statusCode >= 400 && statusCode < 500) return statusCode;
  return 502;
}

/**
 * Split the path and decode the query string. Path segments stay encoded;
 * the handler decodes them inside the URIError catch so a bad path is 400.
 */
function parseUrl(url: string): { path: string[]; query: Record<string, string> } {
  const [pathname, search] = url.split('?');
  const path = pathname.replace(/^\/api\//, '/').split('/').filter(Boolean);
  const query: Record<string, string> = Object.create(null);
  if (search) {
    for (const pair of search.split('&')) {
      const [k, v] = pair.split('=');
      if (k) query[decodeURIComponent(k)] = decodeURIComponent(v ?? '');
    }
  }
  return { path, query };
}

/**
 * Run fn until it finishes or `ms` elapses. On timeout the abort signal bound
 * for fn fires, so in-flight fetches and retry sleeps stop instead of continuing
 * after the handler has already answered 504.
 */
function runBounded<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const ac = new AbortController();
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ac.abort();
      reject(new Error('__TIMEOUT__'));
    }, ms);
    bindRequestSignal(ac.signal, fn).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // The same signal cancels the registry spacing timer. Aborting after a
        // success released the next caller immediately. Only the timeout path
        // aborts, and it does that before rejecting.
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const timedOut = ac.signal.aborted;
        if (timedOut) reject(new Error('__TIMEOUT__'));
        else reject(err);
      },
    );
  });
}

/**
 * Get client IP from request.
 * Only honors X-Forwarded-For when `trustProxy` is true — otherwise an
 * attacker could spoof the header to evade the per-IP rate limiter.
 * When trusted, use the rightmost trimmed hop. One appending proxy puts
 * the client it saw at the end; the leftmost value is attacker-supplied.
 */
function getClientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    const raw = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
    if (typeof raw === 'string') {
      const hops = raw.split(',');
      for (let i = hops.length - 1; i >= 0; i--) {
        const hop = hops[i].trim();
        if (hop) return hop;
      }
    }
  }
  return req.socket.remoteAddress ?? '0.0.0.0';
}

type HandlerOptions = Omit<StatsOptions, 'cache'> &
  Pick<ServerOptions, 'corsOrigin' | 'rateLimitMax' | 'rateLimitWindowSeconds' | 'requestTimeoutMs' | 'trustProxy'> & {
    /** A cache instance, or false to disable. Omitted means a fresh in-memory cache. */
    cache?: StatsCache | false;
  };

/** Creates a request handler suitable for Node http.createServer or serverless adapters. */
export function createHandler(opts?: HandlerOptions): Handler {
  const { cache: cacheOption, ...rest } = opts ?? {};
  const options: StatsOptions = { ...rest };
  // A StatsCache is used as-is. false disables. Omitted installs the default.
  if (cacheOption) {
    options.cache = cacheOption;
  } else if (cacheOption !== false) {
    options.cache = createCache();
  }

  const corsOrigin = opts?.corsOrigin ?? '*';
  const timeoutMs = opts?.requestTimeoutMs ?? 30_000;
  const trustProxy = opts?.trustProxy ?? false;
  const limiter = createRateLimiter(
    opts?.rateLimitMax ?? 60,
    opts?.rateLimitWindowSeconds ?? 60,
  );

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // Security headers on every response
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Cache-Control', 'no-store');

    // CORS — honor corsOrigin config
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Rate limiting
    const clientIp = getClientIp(req, trustProxy);
    if (!limiter.allow(clientIp)) {
      error(res, 'Too many requests', 429);
      return;
    }

    if (req.method !== 'GET') {
      error(res, 'Method not allowed', 405);
      return;
    }

    try {
      // parseUrl decodes the query only. Path segments are decoded here so a
      // malformed percent-sequence in the path or the query is a 400.
      let path: string[];
      let query: Record<string, string>;
      try {
        ({ path, query } = parseUrl(req.url ?? '/'));
        path = path.map((segment) => decodeURIComponent(segment));
      } catch (e) {
        if (e instanceof URIError) {
          error(res, 'Malformed URL', 400);
          return;
        }
        throw e;
      }

      // GET /stats/:package — all registries
      // GET /stats/:registry/:package — single registry
      // A scoped npm name contains a slash. /stats/@scope/name is one package,
      // not registry "@scope". /stats/npm/@scope/name stays a single registry.
      if (path[0] === 'stats') {
        const segments = path.slice(1);
        const scopedPackage = segments.length > 1 && segments[0].startsWith('@');
        if (segments.length === 1 || scopedPackage) {
          const pkg = segments.join('/');
          const results = await runBounded(timeoutMs, () => stats.all(pkg, options));
          // JSON.stringify of an array drops the .errors expando. Keep the
          // body a JSON array and send failures in a header when there are any.
          if (results.errors && results.errors.length > 0) {
            res.setHeader('X-Registry-Errors', JSON.stringify(results.errors));
          }
          json(res, results);
          return;
        }
        if (segments.length >= 2) {
          const registry = segments[0];
          const pkg = segments.slice(1).join('/');
          const result = await runBounded(timeoutMs, () => stats(registry, pkg, options));
          if (!result) {
            error(res, `Package "${pkg}" not found on ${registry}`, 404);
            return;
          }
          json(res, result);
          return;
        }
      }

      // GET /compare/:package?registries=npm,pypi
      // Join every segment so /compare/@scope/name keeps the scoped name.
      if (path[0] === 'compare' && path.length >= 2) {
        const pkg = path.slice(1).join('/');
        const registries = query.registries
          ? query.registries.split(',').map((name) => name.trim()).filter((name) => name.length > 0)
          : undefined;
        const result = await runBounded(timeoutMs, () => stats.compare(pkg, registries, options));
        json(res, result);
        return;
      }

      // GET /range/:registry/:package?start=...&end=...&format=json|csv|chart
      if (path[0] === 'range' && path.length >= 3) {
        const registry = path[1];
        const pkg = path.slice(2).join('/');
        const { start, end, format } = query;
        if (!start || !end) {
          error(res, 'Missing start and end query parameters');
          return;
        }

        const data = await runBounded(timeoutMs, () => stats.range(registry, pkg, start, end, options));

        if (format === 'csv') {
          const safePkg = sanitizeFilename(pkg);
          const safeStart = sanitizeFilename(start);
          const safeEnd = sanitizeFilename(end);
          res.writeHead(200, {
            'Content-Type': 'text/csv',
            'Content-Disposition': `attachment; filename="${safePkg}-${safeStart}-${safeEnd}.csv"`,
          });
          res.end(calc.toCSV(data));
          return;
        }

        if (format === 'chart') {
          json(res, calc.toChartData(data, `${pkg} (${registry})`));
          return;
        }

        json(res, data);
        return;
      }

      // GET / — health check
      if (path.length === 0) {
        json(res, {
          name: '@mcptoolshop/registry-stats',
          endpoints: [
            'GET /stats/:package',
            'GET /stats/:registry/:package',
            'GET /compare/:package?registries=npm,pypi',
            'GET /range/:registry/:package?start=YYYY-MM-DD&end=YYYY-MM-DD&format=json|csv|chart',
          ],
        });
        return;
      }

      error(res, 'Not found', 404);
    } catch (e: any) {
      if (e?.message === '__TIMEOUT__') {
        error(res, 'Gateway timeout', 504);
      } else if (e instanceof RegistryError) {
        error(res, e.message, httpStatusForRegistryError(e.statusCode));
      } else {
        // Don't leak internal error details to the client. The operator
        // still gets the name, message, and registry on stderr.
        logServerError(e);
        error(res, 'Internal server error', 500);
      }
    }
  };

  // Outer wrapper: a single bad request must never crash or stall the process.
  // Any throw/rejection that escapes `handle` is mapped to a 500 (or the
  // connection is closed if headers were already sent), so the returned
  // handler can never reject.
  return async (req, res) => {
    try {
      await handle(req, res);
    } catch (err) {
      logServerError(err);
      try {
        if (res.headersSent) {
          res.end();
        } else {
          error(res, 'Internal server error', 500);
        }
      } catch {
        // Last resort: ensure the socket is not left hanging.
        try { res.destroy(); } catch { /* noop */ }
      }
    }
  };
}

/** Starts an HTTP server. Returns the server instance. */
export function serve(opts?: ServerOptions) {
  const port = opts?.port ?? 3000;
  const host = resolveServeHost(opts);
  const handler = createHandler({
    cache: opts?.cache === false ? false : createCache(),
    corsOrigin: opts?.corsOrigin,
    rateLimitMax: opts?.rateLimitMax,
    rateLimitWindowSeconds: opts?.rateLimitWindowSeconds,
    requestTimeoutMs: opts?.requestTimeoutMs,
    trustProxy: opts?.trustProxy,
    githubToken: opts?.githubToken,
    dockerToken: opts?.dockerToken,
    registries: opts?.registries,
    cacheTtlMs: opts?.cacheTtlMs,
  });

  const server = httpCreateServer(handler);
  server.on('error', (err: NodeJS.ErrnoException) => {
    const line = err.code === 'EADDRINUSE'
      ? `port ${port} is already in use`
      : `cannot listen on ${host}:${port}: ${err.message}`;
    console.error(line);
    process.exit(1);
  });
  server.listen(port, host, () => {
    console.log(`registry-stats server listening on http://${host}:${port}`);
    console.log(`\nEndpoints:`);
    console.log(`  GET /stats/:package`);
    console.log(`  GET /stats/:registry/:package`);
    console.log(`  GET /compare/:package?registries=npm,pypi`);
    console.log(`  GET /range/:registry/:package?start=...&end=...&format=json|csv|chart`);
  });

  return server;
}
