import test from 'node:test';
import assert from 'node:assert/strict';
import { fiatToSats, formatFiat as format, guessCurrency, satsToFiat } from './fiat.ts';
const formatFiat = (...a: Parameters<typeof format>) => format(...a).replace(/\s/g, ' ');

test('fiat: converts both ways at a given price', () => {
  const kes = 7_922_924; // KES per bitcoin
  assert.equal(Math.round(satsToFiat(1000, kes)), 79);
  assert.equal(fiatToSats(500, kes), 6311);
  assert.equal(fiatToSats(0.0000001, kes), 1, 'any real amount is at least 1 sat');
  assert.equal(fiatToSats(0, kes), 0);
  assert.equal(fiatToSats(10, 0), 0, 'no price, no conversion');
});

test('fiat: formats short, without decimals for bigger amounts', () => {
  assert.equal(formatFiat(79.2, 'KES', 'en-KE'), 'Ksh 79.2');
  assert.equal(formatFiat(6500.4, 'KES', 'en-KE'), 'Ksh 6,500');
  assert.equal(formatFiat(0.061, 'USD', 'en-US'), '$0.06');
});

test('fiat: guesses the currency from the time zone first, then the language', () => {
  assert.equal(guessCurrency('Africa/Nairobi', ['en-US']), 'KES');
  assert.equal(guessCurrency('UTC', ['en-NG']), 'NGN');
  assert.equal(guessCurrency('Europe/Berlin', ['de-DE']), 'EUR');
  assert.equal(guessCurrency(undefined, []), 'USD');
});
