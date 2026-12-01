import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDraft, parseGifts, parseInvoice, parseTeamDraft, replaceGift, replaceWithMany, upsertGift, type SentGift } from './storage.ts';

test('parseDraft repairs bad or missing fields', () => {
  assert.equal(parseDraft(null), null);
  assert.equal(parseDraft([]), null);
  const d = parseDraft({ step: 9, token: 'cashuB1', format: 'hologram', theme: 'neon', to: 'x'.repeat(80), message: 42 })!;
  assert.equal(d.step, 1);
  assert.equal(d.format, 'card');
  assert.equal(d.theme, 'coral');
  assert.equal(d.to.length, 50);
  assert.equal(d.message, '');
  assert.equal(d.demo, false);
});

test('parseDraft keeps a valid draft', () => {
  const draft = { step: 3, token: 'cashuB1', demo: false, format: 'scratch', theme: 'night', to: 'Amina', from: 'Anne', message: 'Hi' };
  assert.deepEqual(parseDraft(draft), draft);
});

test('parseInvoice requires the essentials', () => {
  assert.equal(parseInvoice({ mint: 'https://m', quote: 'q' }), null);
  assert.deepEqual(parseInvoice({ mint: 'https://m', quote: 'q', request: 'lnbc1', amount: 5 }), { mint: 'https://m', quote: 'q', request: 'lnbc1', amount: 5, expiry: null });
});

test('parseGifts drops broken entries', () => {
  assert.deepEqual(parseGifts('nope'), []);
  assert.equal(parseGifts([{ token: '' , amount: 1 }, { token: 'a', amount: 'x' }, { token: 'b', amount: 2 }]).length, 1);
});

test('upsertGift keeps one entry per token, newest first, original date', () => {
  const g = (token: string, createdAt: number, to = ''): SentGift => ({ token, amount: 1, mint: 'm', to, from: '', link: '', createdAt });
  let list = upsertGift([], g('a', 1));
  list = upsertGift(list, g('b', 2));
  list = upsertGift(list, g('a', 3, 'Amina'));
  assert.deepEqual(list.map(x => x.token), ['b', 'a']);
  assert.equal(list[1].to, 'Amina');
  assert.equal(list[1].createdAt, 1);
});

test('replaceGift swaps a reclaimed gift for its fresh token', () => {
  const g = (token: string, createdAt: number, to = ''): SentGift => ({ token, amount: 5, mint: 'm', to, from: '', link: to ? 'https://x/#g=1' : '', createdAt });
  const list = replaceGift([g('old', 1, 'Amina'), g('b', 2)], 'old', g('fresh', 3));
  assert.deepEqual(list.map(x => x.token), ['fresh', 'b']);
  assert.equal(list[0].link, '');
});

test('replaceWithMany swaps a paid token for the team gifts in one go', () => {
  const g = (token: string, createdAt: number, team = ''): SentGift => ({ token, amount: 5, mint: 'm', to: '', from: '', link: '', team, createdAt });
  const list = replaceWithMany([g('paid', 1), g('other', 2)], 'paid', [g('a', 3, 't1'), g('b', 4, 't1')]);
  assert.deepEqual(list.map(x => x.token), ['b', 'a', 'other']);
  assert.equal(parseGifts(list)[0].team, 't1');
});

test('parseTeamDraft validates and clamps a stored team send', () => {
  assert.equal(parseTeamDraft({}), null);
  const d = parseTeamDraft({ id: 'abc', step: 9, letter: 'x'.repeat(900), format: 'print', recipients: [{ name: 'Juma', sats: 5e9, note: 'hi' }, 'junk'], lock: undefined });
  assert.ok(d);
  assert.equal(d.step, 1);
  assert.equal(d.letter.length, 600);
  assert.equal(d.format, 'scratch');
  assert.equal(d.lock, true);
  assert.deepEqual(d.recipients, [{ name: 'Juma', sats: 500_000, note: 'hi' }]);
});

import { makeBackup, mergeBackup, notBackedUp, parseBackup } from './storage.ts';

test('backup: round-trips gifts and cards through a file', () => {
  const gift = { token: 'cashuBabc', amount: 21, mint: 'https://testnut.cashu.space', to: 'Amina', from: 'Anne', link: 'https://x/#g=1', createdAt: 5 };
  const card = { id: 'abc', orgUrl: 'https://x/#org=1', to: 'Juma', occasion: 'bday', createdAt: 6 };
  const back = parseBackup(JSON.stringify(makeBackup([gift], [card], 99)));
  assert.equal(back?.gifts[0].token, 'cashuBabc');
  assert.equal(back?.cards[0].orgUrl, 'https://x/#org=1');
});

test('backup: rejects files that are not SatsGift backups', () => {
  assert.equal(parseBackup('not json'), null);
  assert.equal(parseBackup('{"gifts":[]}'), null);
  assert.equal(parseBackup('[1,2]'), null);
});

test('backup: restore adds only what is missing and never overwrites', () => {
  const here = { token: 't1', amount: 10, mint: '', to: 'Here', from: '', link: '', createdAt: 1 };
  const fromFile = [{ ...here, to: 'Old copy' }, { token: 't2', amount: 5, mint: '', to: 'New', from: '', link: '', createdAt: 2 }];
  const m = mergeBackup([here], [], { gifts: fromFile, cards: [] });
  assert.deepEqual(m.added, { gifts: 1, cards: 0 });
  assert.equal(m.gifts.find(g => g.token === 't1')?.to, 'Here');
  assert.deepEqual(m.gifts.map(g => g.token), ['t2', 't1']);
});

test('backup: counts what was made since the last backup', () => {
  const g = (createdAt: number) => ({ token: String(createdAt), amount: 1, mint: '', to: '', from: '', link: '', createdAt });
  assert.equal(notBackedUp([g(1), g(5), g(9)], [], 4), 2);
  assert.equal(notBackedUp([g(1)], [], 0), 1);
});
