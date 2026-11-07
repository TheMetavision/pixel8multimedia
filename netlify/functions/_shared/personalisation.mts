// netlify/functions/_shared/personalisation.mts
//
// Shared plumbing for the "Your Photo" builder functions.
//
// Storage:
//   Sanity  pendingPersonalisation  — state + audit trail (see studio/schemas)
//   Blobs   store "personalisation" — images, keyed personalisation/<pid>/…
//   Blobs   store "personalisation-guards" — daily counters for abuse caps
//
// The pid is a 128-bit random id and doubles as the capability to read/write
// that session — anyone holding it can poll and fetch watermarked previews.
// That's the same trust model as an unguessable share link; nothing more
// sensitive than the customer's own preview is behind it.

import { setting, sanityWriteToken } from './site-config.mjs';
import { createClient } from '@sanity/client';
import { getStore } from '@netlify/blobs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// ── Tunables (env override → default) ────────────────────────────────────────
const num = (name: string, dflt: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : dflt;
};

export const LIMITS = {
  maxUploadBytes: num('PERSONALISATION_MAX_UPLOAD_MB', 12) * 1024 * 1024,
  squarePx: 2048,                                        // stored square size
  callsPerSession: num('PERSONALISATION_CALLS_PER_SESSION', 16),
  freeSwitches: num('PERSONALISATION_FREE_SWITCHES', 3), // distinct styles beyond the first
  regensPerStyle: num('PERSONALISATION_REGENS_PER_STYLE', 2),
  callsPerIpPerDay: num('PERSONALISATION_IP_DAILY_CAP', 24),
  callsPerDayGlobal: num('PERSONALISATION_DAILY_CAP', 400), // ≈ £40/day at 2K
  unpaidTtlHours: num('PERSONALISATION_UNPAID_TTL_HOURS', 48),
  paidRetentionDays: num('PERSONALISATION_PAID_RETENTION_DAYS', 90),
};

export const CONSENT_VERSION = process.env.PERSONALISATION_CONSENT_VERSION || '2026-09';

// ── Clients ──────────────────────────────────────────────────────────────────
export const sanity = createClient({
  projectId: 'bqb4w421',
  dataset: setting('SANITY_DATASET'),
  apiVersion: '2026-04-14',
  token: sanityWriteToken('SANITY_TOKEN'),
  useCdn: false,
});

export const images = () => getStore({ name: 'personalisation', consistency: 'strong' });
export const guards = () => getStore({ name: 'personalisation-guards', consistency: 'strong' });

// ── Keys / ids ───────────────────────────────────────────────────────────────
export const newPid = () => randomBytes(16).toString('base64url');
export const isPid = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{20,24}$/.test(s);
export const docId = (pid: string) => `pendingPersonalisation.${pid}`;

export const blobKey = {
  square: (pid: string) => `personalisation/${pid}/square.jpg`,
  render: (pid: string, styleKey: string) => `personalisation/${pid}/${styleKey}.png`,
  print: (pid: string) => `personalisation/${pid}/print.png`,
  prefix: (pid: string) => `personalisation/${pid}/`,
};

/** @netlify/blobs accepts ArrayBuffer, not Buffer — copy out the exact byte range. */
export const toArrayBuffer = (b: Buffer): ArrayBuffer =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

export const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

export function ipHash(req: Request): string {
  const ip =
    req.headers.get('x-nf-client-connection-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    'unknown';
  const salt = process.env.PERSONALISATION_SALT || 'dev-salt';
  return sha256(`${salt}:${ip}`).slice(0, 32);
}

export const nowIso = () => new Date().toISOString();
export const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

// ── Responses ────────────────────────────────────────────────────────────────
export const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export const bad = (msg: string, status = 400) => json(status, { ok: false, error: msg });

// ── Session doc ──────────────────────────────────────────────────────────────
export type Render = {
  _key: string;
  styleKey: string;
  blobKey?: string;
  model?: string;
  ms?: number;
  createdAt: string;
  error?: string;
};

export type Session = {
  _id: string;
  pid: string;
  status: string;
  photoKey?: string;
  photoSha256?: string;
  renders?: Render[];
  selectedStyleKey?: string;
  callsUsed?: number;
  switchesUsed?: number;
  ipHash?: string;
  expiresAt?: string;
  customerEmail?: string;
  digitalBundle?: boolean;
};

export async function getSession(pid: string): Promise<Session | null> {
  return sanity.getDocument<Session>(docId(pid)) as Promise<Session | null>;
}

/** Distinct styles that have a successful render (or are in flight). */
export function stylesTried(s: Session): string[] {
  return [...new Set((s.renders || []).filter((r) => !r.error).map((r) => r.styleKey))];
}

// ── Daily guards (soft counters; a race can be off by one either way) ───────
const today = () => new Date().toISOString().slice(0, 10);
export const isGuardDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

async function bump(key: string, by = 1): Promise<number> {
  const g = guards();
  const cur = ((await g.get(key, { type: 'json' })) as { n?: number } | null)?.n ?? 0;
  const next = Math.max(0, cur + by);
  if (next !== cur) await g.setJSON(key, { n: next });
  return next;
}

export type GuardResult = { ok: true; day: string } | { ok: false; reason: 'ip' | 'global' };

/** Count one intended generation against the IP and global daily caps. */
export async function chargeGuards(ip: string): Promise<GuardResult> {
  const d = today();
  const global = await bump(`global/${d}`);
  if (global > LIMITS.callsPerDayGlobal) return { ok: false, reason: 'global' };
  const perIp = await bump(`ip/${ip}/${d}`);
  if (perIp > LIMITS.callsPerIpPerDay) return { ok: false, reason: 'ip' };
  return { ok: true, day: d };
}

/** Give back one generation charged by chargeGuards on `day` (the day it was charged, not today). */
export async function refundGuards(ip: string, day: string): Promise<void> {
  await bump(`global/${day}`, -1);
  await bump(`ip/${ip}/${day}`, -1);
}

/** Internal calls (foreground → background) carry this header. */
export const INTERNAL_HEADER = 'x-personalisation-key';
export const internalKey = () => sha256(`internal:${process.env.PERSONALISATION_SALT || 'dev-salt'}`).slice(0, 40);
/** Constant-time: a wrong key takes as long to refuse as a nearly-right one. */
export const isInternal = (req: Request) => {
  const got = Buffer.from(req.headers.get(INTERNAL_HEADER) || '');
  const want = Buffer.from(internalKey());
  return got.length === want.length && timingSafeEqual(got, want);
};

export const siteUrl = () => process.env.URL || process.env.SITE_URL || 'https://pixel8multimedia.co.uk';
