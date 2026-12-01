import { useEffect, useState } from 'react';
import { POPULAR, currencyName, fetchOne, fetchRates, fiatToSats, formatFiat, guessCurrency, satsToFiat, type Rates } from '../fiat';
import { cleanAmount } from '../amount';

// ---------- shared state: one price fetch and one currency choice for the whole page ----------
const CURRENCY_KEY = 'satsgift:v1:currency';
const RATES_KEY = 'satsgift:v1:rates';
const REFRESH_MS = 5 * 60_000;
const STALE_MS = 6 * 60 * 60_000; // older than this, a saved price isn't shown
const CHANGED = 'satsgift:fiat-changed';

function load<T>(key: string): T | null { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) as T : null; } catch { return null; } }
function save(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* fine */ } }

let currency: string = load<string>(CURRENCY_KEY) ?? guessCurrency(Intl.DateTimeFormat().resolvedOptions().timeZone, typeof navigator !== 'undefined' ? navigator.languages : []);
let rates: Rates | null = (() => { const r = load<Rates>(RATES_KEY); return r && Date.now() - r.at < STALE_MS ? r : null; })();
let loading: Promise<void> | null = null;
const announce = () => dispatchEvent(new Event(CHANGED));

function refresh() {
  if (loading || (rates && Date.now() - rates.at < REFRESH_MS && rates.rates[currency])) return;
  loading = fetchRates()
    .catch(async () => ({ rates: { ...rates?.rates, [currency]: await fetchOne(currency) }, at: Date.now() }))
    .then(r => { rates = r; save(RATES_KEY, r); announce(); })
    .catch(() => { /* no price: amounts show without "≈" */ })
    .finally(() => { loading = null; });
}

/** The chosen currency and live price, kept fresh while the page is open. */
export function useFiat() {
  const [, bump] = useState(0);
  useEffect(() => {
    const on = () => bump(n => n + 1);
    addEventListener(CHANGED, on);
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    return () => { removeEventListener(CHANGED, on); clearInterval(timer); };
  }, []);
  const price = rates?.rates[currency] ?? null;
  return {
    currency, price,
    available: rates ? Object.keys(rates.rates) : POPULAR,
    setCurrency(code: string) { currency = code; save(CURRENCY_KEY, code); refresh(); announce(); },
    /** "KSh 79", or null when there's no price yet. */
    show: (sats: number) => (price ? formatFiat(satsToFiat(sats, price), currency) : null),
    toSats: (amount: number) => (price ? fiatToSats(amount, price) : 0),
  };
}

/** "≈ KSh 79" next to an amount of sats; nothing at all if the price isn't available. */
export function Fiat({ sats, className = 'fiat' }: { sats: number; className?: string }) {
  const { show } = useFiat();
  const text = sats > 0 ? show(sats) : null;
  return text ? <span className={className}>≈ {text}</span> : null;
}

function supported(): string[] { try { return Intl.supportedValuesOf('currency'); } catch { return POPULAR; } }

/** A small "KES ▾" button that opens the list of currencies. */
/** The list inside a currency dropdown: popular ones first, then the rest A–Z. */
function CurrencyOptions({ currency, available }: { currency: string; available: string[] }) {
  const have = new Set(available);
  const popular = POPULAR.filter(c => have.has(c));
  const known = new Set(supported());
  const rest = [...have].filter(c => !POPULAR.includes(c) && known.has(c)).sort();
  const option = (c: string) => <option key={c} value={c}>{c} · {currencyName(c)}</option>;
  return <>
    {!have.has(currency) && option(currency)}
    <optgroup label="Popular">{popular.map(option)}</optgroup>
    <optgroup label="All">{rest.map(option)}</optgroup>
  </>;
}

export function CurrencyPicker() {
  const { currency, setCurrency, available } = useFiat();
  return (
    <label className="currency-pick" title="Show amounts in">
      <span aria-hidden="true">🌍 {currency} ▾</span>
      <select aria-label="Show amounts in" value={currency} onChange={e => setCurrency(e.target.value)}><CurrencyOptions currency={currency} available={available}/></select>
    </label>
  );
}

/**
 * A sats amount you can also type in your own money: a short box, a "sats | KES" switch,
 * and the other unit shown underneath.
 */
export function AmountField({ id, sats, onSats, max }: { id: string; sats: string; onSats: (sats: string) => void; max: number }) {
  const { currency, setCurrency, available, price, show, toSats } = useFiat();
  const [unit, setUnit] = useState<'sats' | 'fiat'>('sats');
  const [money, setMoney] = useState('');
  const [over, setOver] = useState(false);
  const n = Number(sats) || 0;
  /** Keep to the limit, and say so instead of silently changing what was typed. */
  const setCapped = (wanted: number) => { setOver(wanted > max); onSats(wanted > 0 ? cleanAmount(String(Math.min(wanted, max)), max) : ''); };
  // A preset or a limit changed the sats: show the matching money amount.
  useEffect(() => {
    if (unit === 'fiat' && price && toSats(Number(money)) !== n) setMoney(n ? String(Math.round(n / 1e8 * price * 100) / 100) : '');
  }, [sats, price]);

  function typeMoney(raw: string) {
    const clean = raw.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 12);
    setMoney(clean);
    setCapped(toSats(Number(clean)));
  }
  function switchTo(u: 'sats' | 'fiat') {
    if (u === 'fiat' && price) setMoney(n ? String(Math.round(n / 1e8 * price * 100) / 100) : '');
    setUnit(u);
  }

  return (
    <div className="amount-field">
      <div className="amount-box">
        {unit === 'sats'
          ? <input id={id} inputMode="numeric" value={sats} onChange={e => { const d = e.target.value.replace(/\D/g, '').slice(0, 15); setCapped(Number(d)); }} aria-invalid={over}/>
          : <input id={id} inputMode="decimal" value={money} placeholder="0" onChange={e => typeMoney(e.target.value)}/>}
        {price && <span className="unit-switch" role="radiogroup" aria-label="Type the amount in">
          <button type="button" role="radio" aria-checked={unit === 'sats'} onClick={() => switchTo('sats')}>sats</button>
          {/* Tapping it switches to typing money and opens the currency list. */}
          <label className="unit-pick" role="radio" aria-checked={unit === 'fiat'}>
            <span aria-hidden="true">{currency} ▾</span>
            <select aria-label="Type the amount in this currency" value={currency} onPointerDown={() => switchTo('fiat')} onFocus={() => switchTo('fiat')}
              onChange={e => { setCurrency(e.target.value); setUnit('fiat'); }}><CurrencyOptions currency={currency} available={available}/></select>
          </label>
        </span>}
      </div>
      {over && <span className="fiat over" role="alert">Max {max.toLocaleString()} sats{price ? ` (≈ ${show(max)})` : ''} per gift</span>}
      {price && n > 0 && !over && <span className="fiat">{unit === 'sats' ? `≈ ${show(n)}` : `= ${n.toLocaleString()} sats`}</span>}
    </div>
  );
}
