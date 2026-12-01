import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, memoryStore } from '../api/card.ts';
import { createDraw, drawPairs, drawUrl, loadOrg, loadPerson, namesProblem, parseDrawHash, parseNames, sendDrawGift, writeAuth, type DrawHeader } from './draw.ts';

test('draw: everyone gets exactly one other person', () => {
  for (const n of [3, 4, 7, 50]) for (let run = 0; run < 20; run++) {
    const m = drawPairs(n)!;
    assert.equal(m.length, n);
    assert.equal(new Set(m).size, n, 'nobody drawn twice');
    m.forEach((to, i) => assert.notEqual(to, i, 'nobody draws themselves'));
  }
});

test('draw: "don\'t pair" rules hold both ways', () => {
  for (let run = 0; run < 50; run++) {
    const m = drawPairs(6, [[0, 1], [2, 3]])!;
    for (const [a, b] of [[0, 1], [1, 0], [2, 3], [3, 2]]) assert.notEqual(m[a], b);
  }
});

test('draw: impossible rules give null instead of hanging', () => {
  assert.equal(drawPairs(3, [[0, 1], [0, 2]]), null); // person 0 can't buy for anyone
  assert.equal(drawPairs(1), null);
});

test('draw: names are cleaned and checked', () => {
  assert.deepEqual(parseNames(' Anne \n\nAmina,  Juma  Otieno \n'), ['Anne', 'Amina', 'Juma Otieno']);
  assert.match(namesProblem(['A', 'B']), /at least 3/);
  assert.match(namesProblem(['Anne', 'amina', 'ANNE']), /twice/);
  assert.match(namesProblem(Array.from({ length: 51 }, (_, i) => `P${i}`)), /up to 50/);
  assert.equal(namesProblem(['A', 'B', 'C']), '');
});

test('draw: links round-trip and junk is rejected', () => {
  const key = 'A'.repeat(43);
  const person = { kind: 'person', id: 'abcdefghijkm', index: 7, key } as const;
  const org = { kind: 'org', id: 'abcdefghijkm', key } as const;
  const url = (l: typeof person | typeof org) => { const u = drawUrl(l, 'https://x/'); return u.slice(u.indexOf('#')); };
  assert.deepEqual(parseDrawHash(url(person)), person);
  assert.deepEqual(parseDrawHash(url(org)), org);
  assert.equal(parseDrawHash('#santa=abcdefghijkm.99.' + key), null);
  assert.equal(parseDrawHash('#santa=short.1.' + key), null);
});

/** Point the app's fetch at the real handler, with a clock we control. */
function server(clock: { now: number }) {
  const store = memoryStore(() => clock.now);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
    handle(new Request(new URL(String(input), 'http://local'), { ...init, headers: { ...init?.headers, 'x-forwarded-for': '1.2.3.4' } }), store, () => clock.now)) as typeof fetch;
}

test('draw: full run from drawing names to reveal day; the server never learns who drew whom', async () => {
  const clock = { now: Date.UTC(2026, 11, 1) };
  server(clock);
  const header: DrawHeader = { group: 'Otieno Christmas', organiser: 'Anne', names: ['Anne', 'Amina', 'Juma', 'Wanjiku'], budget: 2, revealAt: Date.UTC(2026, 11, 25), theme: 'coral' };
  const match = drawPairs(4)!;
  const { org, people } = await createDraw(header, match);

  const orgView = await loadOrg(org);
  assert.deepEqual(orgView.header.names, header.names);
  assert.equal(orgView.links.length, 4);

  // Everyone sees only their own match.
  const views = await Promise.all(people.map(loadPerson));
  views.forEach((v, i) => { assert.equal(v.me.me, i); assert.equal(v.me.match, match[i]); });

  // Juma sends his gift; it's counted, but sealed before reveal day.
  const juma = 2, jumaTo = match[juma];
  await sendDrawGift(people[juma], views[juma].me, 'gift-for-' + jumaTo);
  const before = await loadPerson(people[jumaTo]);
  assert.equal(before.giftsIn, 1);
  assert.equal(before.myGiftIn, true);
  assert.equal(before.myGift, null, 'still sealed');

  // Someone else can't fill a mailbox that isn't theirs.
  const other = views.findIndex((_, i) => i !== juma && match[i] !== jumaTo);
  const res = await fetch(`/api/card?kind=draw&id=${org.id}&action=gift`, { method: 'POST', body: JSON.stringify({ slot: jumaTo, auth: writeAuth(views[other].me.matchMail), gift: 'abc.def' }) });
  assert.equal(res.status, 403);

  // Reveal day: the recipient opens it; nobody else's link can read it.
  clock.now = header.revealAt;
  assert.equal((await loadPerson(people[jumaTo])).myGift, 'gift-for-' + jumaTo);
  for (const i of [0, 1, 2, 3].filter(i => i !== jumaTo)) assert.equal((await loadPerson(people[i])).myGift, null);

  // What the server stored: no names, no pairings in plain text.
  const stored = await (await fetch(`/api/card?kind=draw&id=${org.id}`)).text();
  for (const secret of ['Otieno', 'Amina', 'Wanjiku', 'gift-for']) assert.ok(!stored.includes(secret), `server can read "${secret}"`);
});

test('draw: server rejects bad draws', async () => {
  server({ now: Date.UTC(2026, 11, 1) });
  const post = (body: unknown) => fetch('/api/card?kind=draw', { method: 'POST', body: JSON.stringify(body) }).then(r => r.status);
  const ok = { h: 'a.b', org: 'a.b', slots: ['a.b', 'a.b', 'a.b'], writes: Array(3).fill('a'.repeat(64)), revealAt: Date.UTC(2026, 11, 25) };
  assert.equal(await post(ok), 201);
  assert.equal(await post({ ...ok, slots: ['a.b', 'a.b'], writes: Array(2).fill('a'.repeat(64)) }), 400, 'too few');
  assert.equal(await post({ ...ok, slots: Array(51).fill('a.b'), writes: Array(51).fill('a'.repeat(64)) }), 400, 'too many');
  assert.equal(await post({ ...ok, revealAt: Date.UTC(2027, 11, 25) }), 400, 'too far ahead');
});
