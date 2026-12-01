// Group cards: the only server-side part of SatsGift.
//
// It stores *ciphertext only*. Messages and the card header are encrypted with a key that lives
// in the links' #fragment (never sent here); each contributor's sats are encrypted to the
// organiser's public key; the finished gift is encrypted with a key only the recipient's link holds.
// So this server can neither read the messages nor spend the sats.
//
// Self-contained on purpose (no relative imports): Vercel runs it as a function, Vite's dev server
// mounts it locally, and the tests import it directly.
//
// API (all JSON):
//   POST /api/card                         create   { h, pub, auth }            → { id }
//   GET  /api/card?id=…                    read                                  → card
//   POST /api/card?id=…&action=sign        sign     { m, t? }                   → { index }
//   POST /api/card?id=…&action=hide        hide     { auth, index, hidden }     → { ok }
//   POST /api/card?id=…&action=send        send     { auth, gift }              → { ok }

export const LIMITS = { entries: 50, header: 4_000, message: 2_000, token: 20_000, gift: 60_000, body: 100_000 };
/** Per connection (one internet address, so a whole home or office on shared Wi-Fi), per hour. */
export const RATE = { create: 20, sign: 150, read: 3_000 };
const HOUR = 3_600;
const DAY = 86_400;
export const TTL = { open: 90 * DAY, sent: 60 * DAY };

export type Entry = { m: string; t?: string; at: number };
type Meta = { v: 1; h: string; pub: string; auth: string; status: 'open' | 'sent'; createdAt: number; hidden: number[]; gift?: string; sentAt?: number };
export type CardView = { id: string; h: string; pub: string; status: 'open' | 'sent'; hidden: number[]; entries: Entry[]; gift?: string; createdAt: number; sentAt?: number };

// ---------- storage ----------
export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttl: number): Promise<void>;
  /** Append to a list; returns the new length. */
  push(key: string, value: string, ttl: number): Promise<number>;
  list(key: string): Promise<string[]>;
  /** Add one to a counter that expires `ttl` seconds after its first use; returns the new count. */
  incr(key: string, ttl: number): Promise<number>;
}

/** For local development and tests. Forgets everything on restart. */
export function memoryStore(now = () => Date.now()): Store {
  const data = new Map<string, { value: string | string[]; until: number }>();
  const live = (key: string) => { const e = data.get(key); if (e && e.until <= now()) { data.delete(key); return undefined; } return e; };
  return {
    async get(key) { const e = live(key); return typeof e?.value === 'string' ? e.value : null; },
    async set(key, value, ttl) { data.set(key, { value, until: now() + ttl * 1000 }); },
    async push(key, value, ttl) {
      const e = live(key); const list = Array.isArray(e?.value) ? e.value : [];
      list.push(value); data.set(key, { value: list, until: now() + ttl * 1000 }); return list.length;
    },
    async list(key) { const e = live(key); return Array.isArray(e?.value) ? [...e.value] : []; },
    async incr(key, ttl) {
      const e = live(key); const n = (typeof e?.value === 'string' ? Number(e.value) : 0) + 1;
      data.set(key, { value: String(n), until: e ? e.until : now() + ttl * 1000 }); return n;
    },
  };
}

/** Upstash Redis over its REST API (what Vercel's Upstash integration provides). */
export function redisStore(url: string, token: string): Store {
  async function run(...commands: (string | number)[][]) {
    const res = await fetch(`${url.replace(/\/$/, '')}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commands) });
    if (!res.ok) throw new Error(`store ${res.status}`);
    const out = await res.json() as { result?: unknown; error?: string }[];
    const failed = out.find(r => r.error); if (failed) throw new Error(`store: ${failed.error}`);
    return out.map(r => r.result);
  }
  return {
    async get(key) { const [v] = await run(['GET', key]); return typeof v === 'string' ? v : null; },
    async set(key, value, ttl) { await run(['SET', key, value, 'EX', ttl]); },
    async push(key, value, ttl) { const [n] = await run(['RPUSH', key, value], ['EXPIRE', key, ttl]); return Number(n); },
    async list(key) { const [v] = await run(['LRANGE', key, 0, -1]); return Array.isArray(v) ? v.map(String) : []; },
    async incr(key, ttl) { const [n] = await run(['INCR', key], ['EXPIRE', key, ttl, 'NX']); return Number(n); },
  };
}

// ---------- helpers ----------
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const fail = (status: number, error: string) => json({ error }, status);
const B64 = /^[A-Za-z0-9_.-]+$/; // base64url pieces joined with dots
const isB64 = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && B64.test(v);
const isHex = (v: unknown, len: number): v is string => typeof v === 'string' && v.length === len && /^[0-9a-f]+$/.test(v);

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}
/** Compare without leaking where two strings differ. */
function sameString(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function newId() {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), b => abc[b % abc.length]).join('');
}
/** Who's calling, as a hash: raw IP addresses are never stored. */
async function caller(request: Request) {
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown';
  return (await sha256Hex(`satsgift-rate:${ip}`)).slice(0, 24);
}
/** Fixed one-hour window per caller and action. Returns a 429 response when over the limit. */
async function limited(store: Store, request: Request, action: keyof typeof RATE, now: number): Promise<Response | null> {
  const window = Math.floor(now / 1000 / HOUR);
  const count = await store.incr(`rate:${action}:${await caller(request)}:${window}`, HOUR);
  if (count <= RATE[action]) return null;
  const retry = HOUR - Math.floor(now / 1000) % HOUR;
  const res = fail(429, action === 'create' ? 'You’ve started a lot of cards in the last hour. Please try again a bit later.' : 'Too many requests from your connection. Please wait a little and try again.');
  res.headers.set('Retry-After', String(retry));
  return res;
}

const metaKey = (id: string) => `card:${id}`;
const entriesKey = (id: string) => `card:${id}:entries`;

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length > LIMITS.body) return null;
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

// ---------- draw names (Secret Santa) ----------
// Same idea as cards: the server holds ciphertext only. Each person's slot is encrypted with a key in
// their own link; each gift is encrypted to the recipient's mailbox key. The one thing the server
// does know is the reveal time, so it can keep gifts back until then.
//
//   POST /api/card?kind=draw                       create  { h, org, slots[], writes[], revealAt } → { id }
//   GET  /api/card?kind=draw&id=…                  read    → { h, org, slots, in, revealAt, now, gifts? }
//   POST /api/card?kind=draw&id=…&action=gift      gift    { slot, auth, gift }                  → { ok }
export const DRAW = { min: 3, max: 50, slot: 1_000, header: 8_000, org: 8_000, maxDays: 180, keepDays: 60 };
type DrawMeta = { v: 1; h: string; org: string; slots: string[]; writes: string[]; revealAt: number; createdAt: number };
type DrawGift = { s: number; g: string; at: number };
export type DrawView = { id: string; h: string; org: string; slots: string[]; in: number[]; revealAt: number; now: number; gifts?: { s: number; g: string }[] };

const drawKey = (id: string) => `draw:${id}`;
const drawGiftsKey = (id: string) => `draw:${id}:gifts`;
/** Seconds to keep a draw: until a while after the reveal. */
const drawTtl = (meta: DrawMeta, now: number) => Math.max(DAY, Math.ceil((meta.revealAt - now) / 1000) + DRAW.keepDays * DAY);

async function handleDraw(request: Request, store: Store, now: number, id: string, action: string): Promise<Response> {
  if (request.method === 'GET') {
    if (!id) return fail(400, 'missing id');
    const slow = await limited(store, request, 'read', now); if (slow) return slow;
    const raw = await store.get(drawKey(id));
    if (!raw) return fail(404, 'This draw doesn’t exist, or it has expired.');
    const meta = JSON.parse(raw) as DrawMeta;
    // Latest gift per person wins (a Santa may replace theirs).
    const latest = new Map<number, string>();
    for (const e of await store.list(drawGiftsKey(id))) { const d = JSON.parse(e) as DrawGift; latest.set(d.s, d.g); }
    const view: DrawView = { id, h: meta.h, org: meta.org, slots: meta.slots, in: [...latest.keys()].sort((a, b) => a - b), revealAt: meta.revealAt, now,
      ...(now >= meta.revealAt && { gifts: [...latest].map(([s, g]) => ({ s, g })) }) };
    return json(view);
  }
  if (request.method !== 'POST') return fail(405, 'method not allowed');
  const body = await readBody(request);
  if (!body) return fail(400, 'bad body');

  if (!id) { // create
    const { slots, writes, revealAt } = body;
    if (!isB64(body.h, DRAW.header) || !isB64(body.org, DRAW.org) || !Array.isArray(slots) || !Array.isArray(writes)
      || slots.length < DRAW.min || slots.length > DRAW.max || writes.length !== slots.length
      || !slots.every(s => isB64(s, DRAW.slot)) || !writes.every(w => isHex(w, 64))
      || typeof revealAt !== 'number' || !Number.isFinite(revealAt) || revealAt > now + DRAW.maxDays * DAY * 1000) return fail(400, 'bad draw');
    const slow = await limited(store, request, 'create', now); if (slow) return slow;
    const drawId = newId();
    const meta: DrawMeta = { v: 1, h: body.h, org: body.org, slots: slots as string[], writes: writes as string[], revealAt, createdAt: now };
    await store.set(drawKey(drawId), JSON.stringify(meta), drawTtl(meta, now));
    return json({ id: drawId }, 201);
  }

  const raw = await store.get(drawKey(id));
  if (!raw) return fail(404, 'This draw doesn’t exist, or it has expired.');
  const meta = JSON.parse(raw) as DrawMeta;
  if (action !== 'gift') return fail(400, 'unknown action');
  const slot = body.slot;
  if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= meta.writes.length) return fail(400, 'bad slot');
  // Only someone holding that person's mailbox key (their Secret Santa) can put a gift in.
  if (typeof body.auth !== 'string' || !sameString(await sha256Hex(body.auth), meta.writes[slot])) return fail(403, 'This link can’t send that gift.');
  if (!isB64(body.gift, LIMITS.gift)) return fail(400, 'bad gift');
  const slow = await limited(store, request, 'sign', now); if (slow) return slow;
  const existing = await store.list(drawGiftsKey(id));
  if (existing.length >= meta.writes.length * 4) return fail(409, 'Too many gift changes on this draw.');
  const entry: DrawGift = { s: slot, g: body.gift, at: now };
  await store.push(drawGiftsKey(id), JSON.stringify(entry), drawTtl(meta, now));
  return json({ ok: true }, 201);
}

// ---------- the handler ----------
export async function handle(request: Request, store: Store, now = () => Date.now()): Promise<Response> {
  const url = new URL(request.url);
  const id = url.searchParams.get('id') ?? '';
  const action = url.searchParams.get('action') ?? '';
  if (id && !/^[A-Za-z0-9]{12}$/.test(id)) return fail(400, 'bad id');
  if (url.searchParams.get('kind') === 'draw') {
    try { return await handleDraw(request, store, now(), id, action); }
    catch { return fail(500, 'Something went wrong on our side. Please try again.'); }
  }

  try {
    if (request.method === 'GET') {
      if (!id) return fail(400, 'missing id');
      const slow = await limited(store, request, 'read', now()); if (slow) return slow;
      const raw = await store.get(metaKey(id));
      if (!raw) return fail(404, 'This card doesn’t exist, or it has expired.');
      const meta = JSON.parse(raw) as Meta;
      const entries = (await store.list(entriesKey(id))).map(e => JSON.parse(e) as Entry);
      const view: CardView = { id, h: meta.h, pub: meta.pub, status: meta.status, hidden: meta.hidden, entries, createdAt: meta.createdAt, ...(meta.gift && { gift: meta.gift, sentAt: meta.sentAt }) };
      return json(view);
    }
    if (request.method !== 'POST') return fail(405, 'method not allowed');
    const body = await readBody(request);
    if (!body) return fail(400, 'bad body');

    if (!id) { // create
      if (!isB64(body.h, LIMITS.header) || !isHex(body.pub, 66) || !isHex(body.auth, 64)) return fail(400, 'bad card');
      const slow = await limited(store, request, 'create', now()); if (slow) return slow;
      const cardId = newId();
      const meta: Meta = { v: 1, h: body.h, pub: body.pub, auth: body.auth, status: 'open', createdAt: now(), hidden: [] };
      await store.set(metaKey(cardId), JSON.stringify(meta), TTL.open);
      return json({ id: cardId }, 201);
    }

    const raw = await store.get(metaKey(id));
    if (!raw) return fail(404, 'This card doesn’t exist, or it has expired.');
    const meta = JSON.parse(raw) as Meta;

    if (action === 'sign') {
      if (meta.status !== 'open') return fail(409, 'This card has already been sent.');
      if (!isB64(body.m, LIMITS.message) || (body.t !== undefined && !isB64(body.t, LIMITS.token))) return fail(400, 'bad message');
      const slow = await limited(store, request, 'sign', now()); if (slow) return slow;
      const existing = await store.list(entriesKey(id));
      if (existing.length >= LIMITS.entries) return fail(409, `This card is full (${LIMITS.entries} messages).`);
      const entry: Entry = { m: body.m, at: now(), ...(typeof body.t === 'string' && { t: body.t }) };
      const length = await store.push(entriesKey(id), JSON.stringify(entry), TTL.open);
      return json({ index: length - 1 }, 201);
    }

    // Organiser-only actions: the token proves they hold the organiser link.
    if (typeof body.auth !== 'string' || !sameString(await sha256Hex(body.auth), meta.auth)) return fail(403, 'Only the organiser can do that.');

    if (action === 'hide') {
      if (typeof body.index !== 'number' || !Number.isInteger(body.index) || body.index < 0) return fail(400, 'bad index');
      const hidden = new Set(meta.hidden);
      if (body.hidden === false) hidden.delete(body.index); else hidden.add(body.index);
      meta.hidden = [...hidden].sort((a, b) => a - b);
      await store.set(metaKey(id), JSON.stringify(meta), TTL.open);
      return json({ ok: true });
    }
    if (action === 'send') {
      if (meta.status === 'sent') return fail(409, 'This card has already been sent.');
      if (!isB64(body.gift, LIMITS.gift)) return fail(400, 'bad gift');
      meta.status = 'sent'; meta.gift = body.gift; meta.sentAt = now();
      await store.set(metaKey(id), JSON.stringify(meta), TTL.sent);
      return json({ ok: true });
    }
    return fail(400, 'unknown action');
  } catch {
    return fail(500, 'Something went wrong on our side. Please try again.');
  }
}

// ---------- Vercel entry points ----------
declare const process: { env: Record<string, string | undefined> } | undefined;
let cached: Store | null | undefined;
/** The database from env vars. On Vercel there is no fallback: memory there is wiped between requests. */
function defaultStore(): Store | null {
  if (cached !== undefined) return cached;
  const env = typeof process !== 'undefined' ? process.env : {};
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  cached = url && token ? redisStore(url, token) : env.VERCEL ? null : memoryStore();
  return cached;
}
const serve = (request: Request) => {
  const store = defaultStore();
  return store ? handle(request, store) : Promise.resolve(fail(503, 'Group cards aren’t set up on this site yet (no database connected).'));
};
export const GET = serve;
export const POST = serve;
