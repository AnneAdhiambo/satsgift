// Draw names (Secret Santa): everyone secretly draws one person and sends them a gift,
// which waits in that person's sealed mailbox until reveal day.
//
// Keys, all made in the organiser's browser:
//   drawKey      → encrypts the header (group, names, budget). Inside every person's slot.
//   personKey[i] → only in person i's link. Opens their slot: who they drew, and the mailbox keys.
//   mailKey[i]   → person i's mailbox. Person i (to open) and their Santa (to fill) hold it.
//   orgKey       → only in the organiser link. Opens the list of everyone's links.
// The server stores ciphertext, plus a hash per mailbox so only the right Santa can fill it.
import { sha256 } from '@noble/hashes/sha2.js';
import { hex, open, randomKey, seal } from './cardCrypto.ts';
import { themes, type Theme } from './themes.ts';

export const DRAW_MIN = 3;
export const DRAW_MAX = 50;
export const DRAW_NAME_MAX = 40;
export const DRAW_GROUP_MAX = 60;
export const DRAW_MAX_DAYS = 180;
export const SANTA = 'Your Secret Santa 🎅';

export type DrawHeader = { group: string; organiser: string; names: string[]; budget: number; revealAt: number; theme: Theme };
export type Assignment = { drawKey: string; me: number; match: number; myMail: string; matchMail: string };
export type Pair = [number, number];

// ---------- the draw (pure, unit-tested) ----------
/**
 * Give everyone someone else to buy for: nobody draws themselves, and "don't pair" rules are
 * kept both ways. Returns match[i] = who person i buys for, or null when the rules make it impossible.
 */
export function drawPairs(n: number, exclude: Pair[] = [], random: () => number = Math.random): number[] | null {
  const banned = new Set(exclude.flatMap(([a, b]) => [`${a}:${b}`, `${b}:${a}`]));
  const ok = (giver: number, to: number) => giver !== to && !banned.has(`${giver}:${to}`);
  const shuffle = <T,>(list: T[]) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };
  const people = Array.from({ length: n }, (_, i) => i);
  const match = new Array<number>(n).fill(-1);
  const taken = new Array<boolean>(n).fill(false);
  let steps = 0;
  // Hardest givers first (fewest options), each trying receivers in random order.
  const order = shuffle([...people]).sort((a, b) => people.filter(t => ok(a, t)).length - people.filter(t => ok(b, t)).length);
  const place = (k: number): boolean => {
    if (k === n) return true;
    if (++steps > 200_000) return false;
    const giver = order[k];
    for (const to of shuffle(people.filter(t => !taken[t] && ok(giver, t)))) {
      match[giver] = to; taken[to] = true;
      if (place(k + 1)) return true;
      taken[to] = false;
    }
    match[giver] = -1;
    return false;
  };
  return n >= 2 && place(0) ? match : null;
}

/** Clean the names typed in: one per line, trimmed, no blanks. */
export function parseNames(text: string): string[] {
  return text.split(/\r?\n|,/).map(s => s.trim().replace(/\s+/g, ' ').slice(0, DRAW_NAME_MAX)).filter(Boolean);
}
/** What's wrong with this list of names, if anything. */
export function namesProblem(names: string[]): string {
  if (names.length < DRAW_MIN) return `Add at least ${DRAW_MIN} people.`;
  if (names.length > DRAW_MAX) return `A draw can have up to ${DRAW_MAX} people. Split into two groups.`;
  const seen = new Set<string>();
  for (const n of names) { const k = n.toLowerCase(); if (seen.has(k)) return `“${n}” is in the list twice. Add a surname or initial to tell them apart.`; seen.add(k); }
  return '';
}

// ---------- validation of what comes back ----------
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
export function parseDrawHeader(raw: unknown): DrawHeader | null {
  const d = (raw && typeof raw === 'object' ? raw : null) as Record<string, unknown> | null;
  if (!d || !Array.isArray(d.names)) return null;
  const names = d.names.slice(0, DRAW_MAX).map(n => str(n, DRAW_NAME_MAX));
  return { group: str(d.group, DRAW_GROUP_MAX), organiser: str(d.organiser, DRAW_NAME_MAX), names,
    budget: typeof d.budget === 'number' && Number.isInteger(d.budget) && d.budget > 0 ? d.budget : 0,
    revealAt: typeof d.revealAt === 'number' ? d.revealAt : 0,
    theme: (typeof d.theme === 'string' && d.theme in themes ? d.theme : 'coral') as Theme };
}
const KEY = /^[A-Za-z0-9_-]{43}$/;
function parseAssignment(raw: unknown, n: number): Assignment | null {
  const d = (raw && typeof raw === 'object' ? raw : null) as Record<string, unknown> | null;
  if (!d) return null;
  const idx = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < n;
  if (!idx(d.me) || !idx(d.match) || d.me === d.match) return null;
  if (![d.drawKey, d.myMail, d.matchMail].every(k => typeof k === 'string' && KEY.test(k))) return null;
  return d as Assignment;
}

// ---------- links ----------
export const DRAW_HASH = { person: '#santa=', org: '#santa-org=' } as const;
export type DrawLink = { kind: 'person'; id: string; index: number; key: string } | { kind: 'org'; id: string; key: string };
const ID = /^[A-Za-z0-9]{12}$/;

export function parseDrawHash(hash: string): DrawLink | null {
  if (hash.startsWith(DRAW_HASH.org)) {
    const [id, key, ...rest] = hash.slice(DRAW_HASH.org.length).split('.');
    return ID.test(id ?? '') && KEY.test(key ?? '') && !rest.length ? { kind: 'org', id, key } : null;
  }
  if (hash.startsWith(DRAW_HASH.person)) {
    const [id, index, key, ...rest] = hash.slice(DRAW_HASH.person.length).split('.');
    return ID.test(id ?? '') && /^\d{1,2}$/.test(index ?? '') && Number(index) < DRAW_MAX && KEY.test(key ?? '') && !rest.length
      ? { kind: 'person', id, index: Number(index), key } : null;
  }
  return null;
}
export function drawUrl(link: DrawLink, base = `${location.origin}${location.pathname}`) {
  return link.kind === 'org' ? `${base}${DRAW_HASH.org}${link.id}.${link.key}` : `${base}${DRAW_HASH.person}${link.id}.${link.index}.${link.key}`;
}

/** The secret a Santa shows to fill a mailbox; the server keeps only its hash. */
const enc = new TextEncoder();
export const writeAuth = (mailKey: string) => hex(sha256(enc.encode(`satsgift-draw-write:${mailKey}`)));
const authHash = (mailKey: string) => hex(sha256(enc.encode(writeAuth(mailKey))));

// ---------- talking to the server ----------
const API = '/api/card?kind=draw';
async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try { res = await fetch(API + path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Error('Couldn’t reach SatsGift. Check your connection and try again.'); }
  const data = await res.json().catch(() => ({})) as { error?: string };
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data as T;
}

/** Make the draw and upload it. `match` comes from drawPairs. Returns the organiser link and everyone's links. */
export async function createDraw(header: DrawHeader, match: number[]) {
  const n = header.names.length;
  const drawKey = randomKey(), orgKey = randomKey();
  const personKeys = header.names.map(() => randomKey());
  const mail = header.names.map(() => randomKey());
  const slots = await Promise.all(personKeys.map((k, i) => seal(k, JSON.stringify({ drawKey, me: i, match: match[i], myMail: mail[i], matchMail: mail[match[i]] } satisfies Assignment))));
  const { id } = await api<{ id: string }>('', {
    h: await seal(drawKey, JSON.stringify(header)),
    org: await seal(orgKey, JSON.stringify({ drawKey, keys: personKeys })),
    slots, writes: mail.map(authHash), revealAt: header.revealAt,
  });
  return {
    org: { kind: 'org', id, key: orgKey } as const,
    people: personKeys.map((key, index) => ({ kind: 'person', id, index, key } as const)).slice(0, n),
  };
}

type ServerDraw = { h: string; org: string; slots: string[]; in: number[]; revealAt: number; now: number; gifts?: { s: number; g: string }[] };
export type PersonView = { header: DrawHeader; me: Assignment; giftsIn: number; myGiftIn: boolean; matchGiftIn: boolean; myGift: string | null; revealAt: number; now: number };
export type OrgView = { header: DrawHeader; links: DrawLink[]; giftsIn: number; revealAt: number; now: number };

const damaged = () => new Error('This link looks damaged. Ask the organiser to send it again.');

export async function loadPerson(link: DrawLink & { kind: 'person' }): Promise<PersonView> {
  const raw = await api<ServerDraw>(`&id=${link.id}`);
  let me: Assignment | null = null, header: DrawHeader | null = null;
  try {
    me = parseAssignment(JSON.parse(await open(link.key, raw.slots[link.index] ?? '')), raw.slots.length);
    if (me) header = parseDrawHeader(JSON.parse(await open(me.drawKey, raw.h)));
  } catch { /* falls through */ }
  if (!me || !header) throw damaged();
  let myGift: string | null = null;
  const sealed = raw.gifts?.find(g => g.s === me!.me)?.g;
  if (sealed) { try { myGift = await open(me.myMail, sealed); } catch { /* unreadable */ } }
  return { header, me, giftsIn: raw.in.length, myGiftIn: raw.in.includes(me.me), matchGiftIn: raw.in.includes(me.match), myGift, revealAt: raw.revealAt, now: raw.now };
}

export async function loadOrg(link: DrawLink & { kind: 'org' }): Promise<OrgView> {
  const raw = await api<ServerDraw>(`&id=${link.id}`);
  try {
    const { drawKey, keys } = JSON.parse(await open(link.key, raw.org)) as { drawKey: string; keys: string[] };
    const header = parseDrawHeader(JSON.parse(await open(drawKey, raw.h)));
    if (!header || !Array.isArray(keys)) throw damaged();
    return { header, links: keys.map((key, index) => ({ kind: 'person', id: link.id, index, key })), giftsIn: raw.in.length, revealAt: raw.revealAt, now: raw.now };
  } catch { throw damaged(); }
}

/** Put a gift (an encoded gift-link payload) in your person's mailbox. */
export async function sendDrawGift(link: DrawLink & { kind: 'person' }, me: Assignment, encodedGift: string) {
  await api(`&id=${link.id}&action=gift`, { slot: me.match, auth: writeAuth(me.matchMail), gift: await seal(me.matchMail, encodedGift) });
}

/** Midnight at the start of a YYYY-MM-DD day, in this browser's time zone. */
export function dayStart(value: string): number {
  const [y, m, d] = value.split('-').map(Number);
  return y && m && d ? new Date(y, m - 1, d).getTime() : NaN;
}
export function formatDay(ms: number) {
  return new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
