// What sats are worth in everyday money. No library: the browser's Intl knows currency names
// and formats; the bitcoin price comes from a public price service (Coinbase, CoinGecko as backup).
// Shown with "≈" everywhere: the gift itself is always in sats, and the price moves.

export const SATS_PER_BTC = 100_000_000;
/** Shown first in the picker; the rest follow alphabetically. */
export const POPULAR = ['KES', 'USD', 'EUR', 'GBP', 'NGN', 'UGX', 'TZS', 'RWF', 'GHS', 'ZAR', 'ETB', 'INR'];

export const satsToFiat = (sats: number, btcPrice: number) => (sats / SATS_PER_BTC) * btcPrice;
/** Whole sats for an amount of money (at least 1 when the amount is above zero). */
export function fiatToSats(amount: number, btcPrice: number) {
  if (!(amount > 0) || !(btcPrice > 0)) return 0;
  return Math.max(1, Math.round((amount / btcPrice) * SATS_PER_BTC));
}

/** "KSh 79", "$0.61", "KSh 7.92": no decimals once the amount is big enough not to need them. */
export function formatFiat(value: number, currency: string, locale?: string) {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: value >= 100 ? 0 : 2, minimumFractionDigits: 0 }).format(value);
  } catch { return `${value.toFixed(2)} ${currency}`; }
}
export function currencyName(code: string, locale?: string) {
  try { return new Intl.DisplayNames(locale ? [locale] : undefined, { type: 'currency' }).of(code) ?? code; } catch { return code; }
}

// ---------- guessing someone's currency ----------
// Phones in Kenya often use English (US/UK) as their language, so the time zone is checked first.
const ZONE_REGION: Record<string, string> = {
  'Africa/Nairobi': 'KE', 'Africa/Lagos': 'NG', 'Africa/Kampala': 'UG', 'Africa/Dar_es_Salaam': 'TZ', 'Africa/Kigali': 'RW',
  'Africa/Accra': 'GH', 'Africa/Johannesburg': 'ZA', 'Africa/Addis_Ababa': 'ET', 'Africa/Cairo': 'EG', 'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN',
  'Europe/London': 'GB', 'Asia/Tokyo': 'JP',
};
const EURO = 'AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK'.split(' ');
const REGION_CURRENCY: Record<string, string> = {
  KE: 'KES', NG: 'NGN', UG: 'UGX', TZ: 'TZS', RW: 'RWF', GH: 'GHS', ZA: 'ZAR', ET: 'ETB', EG: 'EGP', IN: 'INR',
  US: 'USD', GB: 'GBP', CA: 'CAD', AU: 'AUD', NZ: 'NZD', JP: 'JPY', CN: 'CNY', BR: 'BRL', MX: 'MXN', CH: 'CHF', AE: 'AED', SA: 'SAR',
  ...Object.fromEntries(EURO.map(r => [r, 'EUR'])),
};
export function guessCurrency(timeZone?: string, languages: readonly string[] = []): string {
  const fromZone = timeZone && ZONE_REGION[timeZone];
  if (fromZone) return REGION_CURRENCY[fromZone];
  for (const lang of languages) {
    try { const region = new Intl.Locale(lang).maximize().region; if (region && REGION_CURRENCY[region]) return REGION_CURRENCY[region]; } catch { /* skip */ }
  }
  return 'USD';
}

// ---------- the price ----------
export type Rates = { rates: Record<string, number>; at: number };

/** Bitcoin's price in every currency Coinbase lists, in one call. */
export async function fetchRates(): Promise<Rates> {
  const res = await fetch('https://api.coinbase.com/v2/exchange-rates?currency=BTC', { cache: 'no-store' });
  if (!res.ok) throw new Error(`price ${res.status}`);
  const data = await res.json() as { data?: { rates?: Record<string, string> } };
  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(data.data?.rates ?? {})) {
    const n = Number(value);
    if (/^[A-Z]{3}$/.test(code) && n > 0 && Number.isFinite(n)) rates[code] = n;
  }
  if (!rates.USD) throw new Error('price missing');
  return { rates, at: Date.now() };
}
/** Backup: one currency from CoinGecko. */
export async function fetchOne(currency: string): Promise<number> {
  const res = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=${currency.toLowerCase()}`, { cache: 'no-store' });
  const data = await res.json() as { bitcoin?: Record<string, number> };
  const n = data.bitcoin?.[currency.toLowerCase()];
  if (!(typeof n === 'number' && n > 0)) throw new Error('price missing');
  return n;
}
