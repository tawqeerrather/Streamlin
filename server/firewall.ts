import type { NextFunction, Request, Response } from 'express';

const WINDOW_MS = 60_000;
const BLOCK_DURATION_MS = 15 * 60_000;
const MAX_VIOLATIONS_BEFORE_BLOCK = 10;
const VIOLATION_WINDOW_MS = 10 * 60_000;
const MAX_URL_LENGTH = 4096;
const MAX_TRACKED_KEYS = 5000;

interface RateBucket {
  count: number;
  resetAt: number;
}

interface ViolationRecord {
  count: number;
  firstAt: number;
  blockedUntil: number;
}

const rateBuckets = new Map<string, RateBucket>();
const violationMap = new Map<string, ViolationRecord>();

const PROBE_PATH_PATTERNS = [
  /^\/\.env(\b|\/)/i,
  /^\/\.git(\b|\/)/i,
  /^\/\.htaccess/i,
  /^\/\.htpasswd/i,
  /^\/wp-admin(\b|\/)/i,
  /^\/wp-login\.php/i,
  /^\/xmlrpc\.php/i,
  /^\/phpmyadmin(\b|\/)/i,
  /^\/adminer(\b|\/)/i,
  /^\/etc\/passwd/i,
  /^\/proc\/self/i,
  /^\/server-status(\b|\/)/i,
];

const EXPLOIT_PATTERNS = [
  /\0/,
  /(?:\.\.[/\\]|%2e%2e(?:%2f|%5c|[/\\]))/i,
  /<script\b[^>]*>/i,
  /javascript\s*:/i,
  /\bon(?:error|load|click|mouseover)\s*=/i,
  /\bunion\s+(?:all\s+)?select\b/i,
  /(?:'|")\s*or\s+(?:'1'\s*=\s*'1'|1\s*=\s*1)\b/i,
];

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function pruneMapIfNeeded<T extends { resetAt?: number; blockedUntil?: number; firstAt?: number }>(
  map: Map<string, T>,
  now: number,
): void {
  if (map.size < MAX_TRACKED_KEYS) return;
  for (const [key, entry] of map.entries()) {
    const expired =
      (entry.resetAt !== undefined && entry.resetAt <= now) ||
      (entry.blockedUntil !== undefined &&
        entry.blockedUntil <= now &&
        entry.firstAt !== undefined &&
        now - entry.firstAt > VIOLATION_WINDOW_MS);
    if (expired) map.delete(key);
  }
  while (map.size >= MAX_TRACKED_KEYS) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

function recordViolation(ip: string, now: number): void {
  pruneMapIfNeeded(violationMap, now);
  const existing = violationMap.get(ip);
  if (!existing || now - existing.firstAt > VIOLATION_WINDOW_MS) {
    violationMap.set(ip, { count: 1, firstAt: now, blockedUntil: 0 });
    return;
  }
  existing.count += 1;
  if (existing.count >= MAX_VIOLATIONS_BEFORE_BLOCK) {
    existing.blockedUntil = now + BLOCK_DURATION_MS;
  }
}

function checkRateLimit(key: string, maxRequests: number, now: number): { allowed: boolean; retryAfterSec: number } {
  pruneMapIfNeeded(rateBuckets, now);
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  bucket.count += 1;
  if (bucket.count > maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function getRateLimitPolicy(path: string): { bucket: string; maxPerMin: number } | null {
  if (!path.startsWith('/api/')) return null;
  if (path === '/api/health') return null;
  if (path.startsWith('/api/media/stream/')) return null;
  if (path.startsWith('/api/videos/upload/chunk/')) {
    return { bucket: 'upload_chunk', maxPerMin: 240 };
  }
  if (path.startsWith('/api/ai/')) {
    return { bucket: 'ai', maxPerMin: 20 };
  }
  if (path.startsWith('/api/oauth/') || path.startsWith('/api/auth/')) {
    return { bucket: 'auth', maxPerMin: 30 };
  }
  return { bucket: 'api', maxPerMin: 120 };
}

function containsExploitPayload(value: unknown, depth = 0): boolean {
  if (depth > 6 || value === null || value === undefined) return false;
  if (typeof value === 'string') {
    // Only test bounded prefixes to avoid slow regex scans on giant strings
    const sample = value.length > 4096 ? value.slice(0, 4096) : value;
    return EXPLOIT_PATTERNS.some((pattern) => pattern.test(sample));
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsExploitPayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).some(
      ([k, v]) => containsExploitPayload(k, depth + 1) || containsExploitPayload(v, depth + 1),
    );
  }
  return false;
}

function isAllowedOrigin(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    const requestHost = rawHost.split(',')[0].trim().toLowerCase();
    if (requestHost && originHost === requestHost) return true;
    const appUrl = process.env['APP_URL'];
    if (appUrl && origin === new URL(appUrl).origin) return true;
    return false;
  } catch {
    return false;
  }
}

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Download-Options', 'noopen');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

export function firewallMiddleware(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  const ip = getClientIp(req);

  // 1. Enforce temporary block for repeat offenders
  const violation = violationMap.get(ip);
  if (violation && violation.blockedUntil > now) {
    const retryAfter = Math.max(1, Math.ceil((violation.blockedUntil - now) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    res.status(403).json({ error: 'Request blocked by application firewall.' });
    return;
  }

  const rawUrl = req.originalUrl || req.url || '';

  // 2. Reject oversized URLs
  if (rawUrl.length > MAX_URL_LENGTH) {
    recordViolation(ip, now);
    res.status(414).json({ error: 'Request URI too long.' });
    return;
  }

  // 3. Block common vulnerability scanner & sensitive file probes
  let decodedPath = req.path;
  try {
    decodedPath = decodeURIComponent(req.path);
  } catch {
    recordViolation(ip, now);
    res.status(400).json({ error: 'Malformed request path.' });
    return;
  }

  if (
    PROBE_PATH_PATTERNS.some((pattern) => pattern.test(decodedPath)) ||
    EXPLOIT_PATTERNS.some((pattern) => pattern.test(decodedPath))
  ) {
    recordViolation(ip, now);
    res.status(403).json({ error: 'Request blocked by application firewall.' });
    return;
  }

  // 4. Reject suspicious query strings (excluding OAuth callbacks where provider encodes state/error text)
  if (!req.path.startsWith('/api/auth/')) {
    let rawQuery = '';
    const qIdx = rawUrl.indexOf('?');
    if (qIdx !== -1) {
      try {
        rawQuery = decodeURIComponent(rawUrl.slice(qIdx + 1));
      } catch {
        rawQuery = rawUrl.slice(qIdx + 1);
      }
    }
    if (rawQuery && EXPLOIT_PATTERNS.some((pattern) => pattern.test(rawQuery))) {
      recordViolation(ip, now);
      res.status(403).json({ error: 'Request blocked by application firewall.' });
      return;
    }
  }

  // 5. Enforce same-origin check on state-changing API requests
  const method = req.method.toUpperCase();
  if (
    req.path.startsWith('/api/') &&
    (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
    !isAllowedOrigin(req)
  ) {
    recordViolation(ip, now);
    res.status(403).json({ error: 'Cross-origin state-changing request blocked.' });
    return;
  }

  // 6. Per-IP sliding-window rate limits
  const policy = getRateLimitPolicy(req.path);
  if (policy) {
    const result = checkRateLimit(`${ip}:${policy.bucket}`, policy.maxPerMin, now);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${result.retryAfterSec} seconds and try again.`,
      });
      return;
    }
  }

  next();
}

export function payloadFirewallMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (!req.path.startsWith('/api/')) {
    next();
    return;
  }
  if (req.path.startsWith('/api/videos/upload')) {
    next();
    return;
  }
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    if (containsExploitPayload(req.body)) {
      recordViolation(getClientIp(req), Date.now());
      res.status(403).json({ error: 'Potentially unsafe request payload blocked by firewall.' });
      return;
    }
  }
  next();
}
