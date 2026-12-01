import { useCallback, useEffect, useState } from 'react';
import { LightningFund } from '../components/LightningFund';
import { PasteFund } from '../components/PasteFund';
import { Scratch } from '../components/Scratch';
import { AmountField, Fiat } from '../components/Fiat';
import { Recipient } from './Recipient';
import {
  DRAW_GROUP_MAX, DRAW_MAX, DRAW_MAX_DAYS, DRAW_NAME_MAX, SANTA, createDraw, dayStart, drawPairs, drawUrl, formatDay, loadOrg, loadPerson,
  namesProblem, parseNames, sendDrawGift, type DrawLink, type OrgView, type PersonView,
} from '../draw';
import { encodeGift } from '../giftLink';
import { MAX_SATS } from '../mint';
import { storage } from '../storage';
import { themeStyle, type Format } from '../themes';
import { readGiftToken } from '../token';

const REFRESH_MS = 30_000;
const DAY_MS = 86_400_000;
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function defaultReveal() {
  const now = new Date(), xmas = new Date(now.getFullYear(), 11, 25);
  return isoDay(xmas.getTime() > now.getTime() ? xmas : new Date(now.getTime() + 7 * DAY_MS));
}
/** Handy reveal days still ahead: Christmas Eve, Christmas, New Year's Eve, and a week from now. */
function quickDays() {
  const now = new Date(), y = now.getFullYear(), today = dayStart(isoDay(now));
  const days = [
    { label: '24 Dec', date: new Date(y, 11, 24) }, { label: '25 Dec', date: new Date(y, 11, 25) },
    { label: '31 Dec', date: new Date(y, 11, 31) }, { label: 'In a week', date: new Date(now.getTime() + 7 * DAY_MS) },
  ];
  return days.filter(d => d.date.getTime() >= today).map(d => ({ label: d.label, value: isoDay(d.date) }));
}
function untilText(revealAt: number, now: number) {
  const days = Math.ceil((revealAt - now) / DAY_MS);
  return days <= 1 ? 'tomorrow' : `in ${days} days`;
}

/** Load something now, then quietly every 30s while the tab is in view. */
function useLive<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(() => load().then(d => { setData(d); setError(''); }).catch(e => setError(e instanceof Error ? e.message : 'Couldn’t load this draw.')), [key]);
  useEffect(() => {
    void reload();
    const quiet = () => { if (document.visibilityState === 'visible') load().then(setData).catch(() => {}); };
    const timer = window.setInterval(quiet, REFRESH_MS);
    document.addEventListener('visibilitychange', quiet);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', quiet); };
  }, [reload]);
  return { data, error, reload };
}

function Loading({ error }: { error: string }) {
  return <div className="builder recipient"><div className="full-editor gift-result">
    {error ? <><span className="section-tag">HMM…</span><h2>We couldn’t open this draw</h2><p className="muted">{error}</p><a className="primary" href="#">Go to SatsGift →</a></>
      : <p className="muted">Opening the draw…</p>}
  </div></div>;
}

async function copyText(text: string, done: (msg: string) => void, ok: string) {
  try { await navigator.clipboard.writeText(text); done(ok); } catch { done('Clipboard unavailable. Press and hold to copy.'); }
}

// ---------- 1. Set up a draw ----------
export function DrawNew() {
  const [group, setGroup] = useState('Christmas Secret Santa');
  const [organiser, setOrganiser] = useState('');
  const [namesText, setNamesText] = useState('');
  const [budget, setBudget] = useState('1000');
  const [reveal, setReveal] = useState(defaultReveal);
  const [rules, setRules] = useState<[string, string][]>([]);
  const [ruleA, setRuleA] = useState('');
  const [ruleB, setRuleB] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mine = storage.loadDraws();

  const names = parseNames(namesText);
  const lower = names.map(n => n.toLowerCase());
  const liveRules = rules.filter(([a, b]) => lower.includes(a.toLowerCase()) && lower.includes(b.toLowerCase()));
  const sats = Number(budget);
  const revealAt = dayStart(reveal);
  const today = dayStart(isoDay(new Date()));
  const problem = namesProblem(names)
    || (!Number.isInteger(sats) || sats < 1 || sats > MAX_SATS ? `Set a budget between 1 and ${MAX_SATS.toLocaleString()} sats.` : '')
    || (!Number.isFinite(revealAt) || revealAt < today ? 'Pick a reveal day from today on.' : revealAt > Date.now() + DRAW_MAX_DAYS * DAY_MS ? `Pick a reveal day within ${DRAW_MAX_DAYS} days.` : '');

  function addRule() {
    if (!ruleA || !ruleB || ruleA === ruleB) return;
    if (!rules.some(([a, b]) => (a === ruleA && b === ruleB) || (a === ruleB && b === ruleA))) setRules([...rules, [ruleA, ruleB]]);
    setRuleA(''); setRuleB('');
  }

  async function draw() {
    if (problem) { setError(problem); return; }
    const index = (name: string) => lower.indexOf(name.toLowerCase());
    const match = drawPairs(names.length, liveRules.map(([a, b]) => [index(a), index(b)]));
    if (!match) { setError('With these “don’t pair” rules, someone would have nobody to buy for. Remove a rule and try again.'); return; }
    setBusy(true); setError('');
    try {
      const { org } = await createDraw({ group: group.trim() || 'Secret Santa', organiser: organiser.trim(), names, budget: sats, revealAt, theme: 'coral' }, match);
      const orgUrl = drawUrl(org);
      storage.saveDraw({ id: org.id, orgUrl, group: group.trim() || 'Secret Santa', createdAt: Date.now() });
      location.hash = orgUrl.slice(orgUrl.indexOf('#'));
    } catch (e) { setError(e instanceof Error ? e.message : 'Couldn’t make the draw.'); setBusy(false); }
  }

  return <>
    <section className="hero">
      <h1>Draw names, <em>gift in secret</em></h1>
      <p>Everyone secretly draws one person and sends them sats. All the gifts open together on reveal day.</p>
    </section>
    <div className="workspace">
      <p className="team-switch"><a className="text-button" href="#">← Back to a single gift</a></p>
      <section className="builder">
        <div className="personalise-editor draw-new">
          <div className="builder-grid">
            <div className="editor">
              <label htmlFor="draw-group">Name of the draw</label>
              <input id="draw-group" value={group} maxLength={DRAW_GROUP_MAX} onChange={e => setGroup(e.target.value)}/>
              <label htmlFor="draw-org">Your name <small>(shown as the organiser)</small></label>
              <input id="draw-org" value={organiser} maxLength={DRAW_NAME_MAX} placeholder="Anne" onChange={e => setOrganiser(e.target.value)}/>
              <div className="draw-row">
                <div>
                  <label htmlFor="draw-budget">Budget each</label>
                  <AmountField id="draw-budget" sats={budget} onSats={setBudget} max={MAX_SATS}/>
                </div>
                <div>
                  <label htmlFor="draw-reveal">Reveal day</label>
                  <input id="draw-reveal" type="date" value={reveal} min={isoDay(new Date())} max={isoDay(new Date(Date.now() + DRAW_MAX_DAYS * DAY_MS))}
                    onClick={e => { try { e.currentTarget.showPicker(); } catch { /* older browsers: typing still works */ } }}
                    onChange={e => setReveal(e.target.value)}/>
                  <div className="day-chips">
                    {quickDays().map(d => <button key={d.value} type="button" aria-pressed={reveal === d.value} onClick={() => setReveal(d.value)}>{d.label}</button>)}
                  </div>
                </div>
              </div>
              <p className="hint">{Number.isFinite(revealAt) ? <>Gifts open on <b>{formatDay(revealAt)}</b>. Until then they stay sealed.</> : 'Gifts stay sealed until reveal day, then everyone opens theirs.'}</p>
            </div>
            <div className="editor">
              <label htmlFor="draw-names">Who’s taking part? <small>{names.length}/{DRAW_MAX}</small></label>
              <textarea id="draw-names" className="draw-names" value={namesText} placeholder={'One name per line\nAnne\nAmina\nJuma'} onChange={e => setNamesText(e.target.value)}/>
              <p className="hint">Include yourself if you’re joining in.</p>

              <span className="picker-label">Don’t pair <small>(optional, e.g. couples)</small></span>
              <div className="draw-rule">
                <select aria-label="First person" value={ruleA} onChange={e => setRuleA(e.target.value)}><option value="">Select person</option>{names.map(n => <option key={n}>{n}</option>)}</select>
                <span aria-hidden="true">↔</span>
                <select aria-label="Second person" value={ruleB} onChange={e => setRuleB(e.target.value)}><option value="">Select person</option>{names.filter(n => n !== ruleA).map(n => <option key={n}>{n}</option>)}</select>
                <button className="secondary" disabled={!ruleA || !ruleB} onClick={addRule}>Add</button>
              </div>
              {liveRules.length > 0 && <ul className="draw-rules">{liveRules.map(([a, b]) => (
                <li key={`${a}:${b}`}>{a} ↔ {b} <button className="text-button danger" aria-label={`Remove ${a} and ${b}`} onClick={() => setRules(rules.filter(r => r[0] !== a || r[1] !== b))}>✕</button></li>
              ))}</ul>}
            </div>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="navigation">
            <a className="secondary" href="#">← Back</a>
            <button className="primary" disabled={busy || names.length < 3} onClick={draw}>{busy ? 'Drawing…' : 'Draw names 🎲'}</button>
          </div>
        </div>
      </section>
      {mine.length > 0 && (
        <section className="my-gifts my-cards" aria-labelledby="my-draws-title">
          <h3 id="my-draws-title">Draws you’ve started</h3>
          <ul>{mine.map(d => (
            <li key={d.id}><div className="gift-row"><div><b>🎅 {d.group}</b>
              <small>{new Date(d.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small></div>
              <a className="text-button" href={d.orgUrl.slice(d.orgUrl.indexOf('#'))}>Open →</a></div></li>
          ))}</ul>
        </section>
      )}
    </div>
  </>;
}

// ---------- 2. The organiser: share everyone's private link ----------
export function DrawOrganiser({ link }: { link: DrawLink & { kind: 'org' } }) {
  const { data, error } = useLive<OrgView>(() => loadOrg(link), link.id);
  const [note, setNote] = useState('');
  const [, bump] = useState(0);
  useEffect(() => {
    if (data && !storage.loadDraws().some(d => d.id === link.id)) storage.saveDraw({ id: link.id, orgUrl: drawUrl(link), group: data.header.group, createdAt: Date.now() });
  }, [data]);
  if (!data) return <Loading error={error}/>;
  const { header } = data;
  const revealed = data.now >= data.revealAt;
  // Before reveal day the list sends invitations; on reveal day it tells everyone their gift is ready.
  const sharedFlag = (i: number) => `draw-${revealed ? 'told' : 'shared'}:${link.id}:${i}`;
  const shared = header.names.filter((_, i) => storage.seen(sharedFlag(i))).length;
  const markShared = (i: number) => { storage.markSeen(sharedFlag(i)); bump(n => n + 1); };
  const message = (name: string, url: string) => revealed
    ? `🎄 ${name}, the “${header.group}” gifts are open! Open your Secret Santa link to see what you got: ${url}`
    : `🎅 ${name}, you’re in “${header.group}”! Open your private link to see who you’re buying for (keep it to yourself): ${url}`;
  const subject = revealed ? `🎄 Your Secret Santa gift is ready` : `🎅 You’re in “${header.group}”`;

  return (
    <div className="builder recipient"><div className="full-editor gift-result draw-page">
      <span className="section-tag">🎅 YOU’RE THE ORGANISER</span>
      <h2>{header.group}</h2>
      <p className="muted">{revealed
        ? <>🎄 <b>Gifts are open!</b> Let everyone know, so they open their link and claim their gift.</>
        : 'Names are drawn. Send each person their own private link. It shows them who they’re buying for, and nobody else.'}</p>
      <div className="card-stats">
        <span className="live-dot" title="Updates by itself every 30 seconds"><i className="pulse-dot" aria-hidden="true"/>Live</span>
        <span><b>{data.giftsIn}</b> of {header.names.length} gifts in</span>
        <span><b>{header.budget.toLocaleString()}</b> sats each <Fiat sats={header.budget}/></span>
        <span>{revealed ? '🎄 Gifts are open' : <>Opens <b>{formatDay(data.revealAt)}</b></>}</span>
      </div>

      <ul className="draw-links">
        {header.names.map((name, i) => {
          const url = drawUrl(data.links[i]);
          const text = message(name, url);
          const done = storage.seen(sharedFlag(i));
          return (
            <li key={i} className={done ? 'done' : ''}>
              <b>{done ? '✓ ' : ''}{name}</b>
              <span className="draw-link-actions">
                <a className="wallet-chip paste" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" onClick={() => markShared(i)}>WhatsApp</a>
                <a className="wallet-chip" href={`sms:?&body=${encodeURIComponent(text)}`} onClick={() => markShared(i)}>SMS</a>
                <a className="wallet-chip" href={`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`} onClick={() => markShared(i)}>Email</a>
                <button className="text-button" onClick={() => { markShared(i); void copyText(url, setNote, `${name}’s link copied.`); }}>Copy</button>
              </span>
            </li>
          );
        })}
      </ul>
      <p className="hint center">{revealed
        ? `${shared} of ${header.names.length} told. Their link is the same one you sent before.`
        : `${shared} of ${header.names.length} links sent. Taking part yourself? Open your own link, and try not to peek at the others 🙈`}</p>
      <p role="status" className="notice">{note}</p>
      <p className="warning-line">🔑 <b>This page’s address is your organiser key.</b> It’s saved in this browser under “Draws you’ve started”. Don’t share it: it holds everyone’s links.</p>
    </div></div>
  );
}

// ---------- 3. Each person ----------
export function DrawPerson({ link }: { link: DrawLink & { kind: 'person' } }) {
  const { data, error, reload } = useLive<PersonView>(() => loadPerson(link), `${link.id}.${link.index}`);
  const seenFlag = `draw-match:${link.id}:${link.index}`;
  const [revealed, setRevealed] = useState(() => storage.seen(seenFlag));
  const [opening, setOpening] = useState(false);
  if (!data) return <Loading error={error}/>;
  const { header, me } = data;
  const myName = header.names[me.me] ?? 'you', match = header.names[me.match] ?? 'someone';
  const open = data.now >= data.revealAt;
  if (opening && data.myGift) return <Recipient encoded={data.myGift}/>;

  return (
    <div className="builder recipient"><div className="full-editor gift-result draw-page">
      <span className="section-tag">🎅 SECRET SANTA · {header.group.toUpperCase()}</span>
      <h2>Hi {myName}!</h2>
      <p className="muted">{header.organiser ? `${header.organiser} added you to the draw. ` : ''}{revealed ? 'Here’s who you’re buying for. Keep it secret!' : 'Scratch the card to see who you’re buying for.'}</p>

      <div className="draw-reveal" style={themeStyle(header.theme)}>
        {revealed
          ? <div className="draw-match"><small>You’re buying for</small><b>🎁 {match}</b></div>
          : <Scratch onReveal={() => { storage.markSeen(seenFlag); setRevealed(true); }}><div className="draw-match"><small>You’re buying for</small><b>🎁 {match}</b></div></Scratch>}
      </div>

      <div className="card-stats">
        <span><b>{header.budget.toLocaleString()}</b> sats budget <Fiat sats={header.budget}/></span>
        <span><b>{data.giftsIn}</b> of {header.names.length} gifts in</span>
        <span>{open ? '🎄 Gifts are open' : <>Opens <b>{formatDay(data.revealAt)}</b></>}</span>
      </div>

      {revealed && (data.matchGiftIn
        ? <p className="chip-ready">✓ Your gift for {match} is in. {open ? `${match} opens it from their own Secret Santa link.` : `It stays sealed until ${formatDay(data.revealAt)}, then ${match} opens it from their own Secret Santa link.`}</p>
        : <SantaSend link={link} view={data} myName={myName} match={match} onSent={reload}/>)}

      <section className="share-panel draw-mine" aria-labelledby="mine-title">
        <h3 id="mine-title">Your own gift</h3>
        {open
          ? data.myGift
            ? <><p className="muted">Your Secret Santa sent you something! 🎄</p><button className="primary" onClick={() => setOpening(true)}>Open my gift 🎁</button></>
            : <p className="muted">Your Secret Santa hasn’t sent theirs yet. Check back soon.</p>
          : <p className="muted">{data.myGiftIn ? '🎁 It’s arrived! ' : 'Not here yet. '}It opens on <b>{formatDay(data.revealAt)}</b> ({untilText(data.revealAt, data.now)}). Keep this link: it’s how you’ll open it.</p>}
      </section>
      <p className="result-note"><a className="text-button" href="#">Make a SatsGift of your own →</a></p>
    </div></div>
  );
}

/** Pay for the gift, write a note, and drop it in your person's sealed mailbox. */
function SantaSend({ link, view, myName, match, onSent }: { link: DrawLink & { kind: 'person' }; view: PersonView; myName: string; match: string; onSent: () => void }) {
  const [tab, setTab] = useState<'lightning' | 'paste'>('lightning');
  // Paid earlier but not sent (e.g. a refresh)? Pick those sats up again.
  const [token, setToken] = useState(() => storage.loadGifts().find(g => g.draw === link.id && !g.link)?.token ?? '');
  const [message, setMessage] = useState(`Merry Christmas, ${match}! 🎄`);
  const [sign, setSign] = useState(false);
  const [format, setFormat] = useState<Format>('scratch');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amount = (() => { try { return token ? readGiftToken(token).amount : 0; } catch { return 0; } })();

  function funded(t: string) {
    let amount = 0, mint = '';
    try { ({ amount, mint } = readGiftToken(t)); } catch { /* still saved */ }
    // Save straight away: until it's in the mailbox, this is the only copy of the sats.
    storage.saveGift({ token: t, amount, mint, to: match, from: myName, link: '', draw: link.id, createdAt: Date.now() });
    setToken(t);
  }

  async function send() {
    setBusy(true); setError('');
    try {
      const encoded = await encodeGift({ token, demo: false, to: match, from: sign ? myName : SANTA, message: message.trim(), theme: view.header.theme, format }, null);
      await sendDrawGift(link, view.me, encoded);
      const { mint } = readGiftToken(token);
      storage.saveGift({ token, amount, mint, to: match, from: myName, link: drawUrl(link), draw: link.id, createdAt: Date.now() });
      onSent();
    } catch (e) { setError(e instanceof Error ? e.message : 'Couldn’t send your gift. Your sats are safe under “Your gifts”.'); }
    finally { setBusy(false); }
  }

  return (
    <section className="share-panel santa-send" aria-labelledby="santa-title">
      <h3 id="santa-title">Send {match} their gift</h3>
      {!token ? <>
        <p className="hint">Budget: <b>{view.header.budget.toLocaleString()} sats</b>. Your sats are saved under “Your gifts” until {match} claims them.</p>
        <div className="fund-tabs" role="tablist" aria-label="How to add sats">
          <button role="tab" aria-selected={tab === 'lightning'} onClick={() => setTab('lightning')}>⚡ Lightning</button>
          <button role="tab" aria-selected={tab === 'paste'} onClick={() => setTab('paste')}>Paste a token</button>
        </div>
        <div hidden={tab !== 'lightning'}><LightningFund funded={false} onFunded={funded} fixedAmount={view.header.budget} slot="draw"/></div>
        <div hidden={tab !== 'paste'}><PasteFund onFunded={funded}/></div>
      </> : <>
        <p className="chip-ready">✓ {amount.toLocaleString()} sats ready for {match} <Fiat sats={amount}/></p>
        <label htmlFor="santa-msg">Your message <small>{message.length}/140</small></label>
        <textarea id="santa-msg" value={message} maxLength={140} onChange={e => setMessage(e.target.value)}/>
        <div className="fund-tabs" role="radiogroup" aria-label="Gift style">
          <button role="radio" aria-checked={format === 'scratch'} onClick={() => setFormat('scratch')}>🪙 Scratch card</button>
          <button role="radio" aria-checked={format === 'card'} onClick={() => setFormat('card')}>💌 Gift card</button>
        </div>
        <label className="lock-toggle"><input type="checkbox" checked={sign} onChange={e => setSign(e.currentTarget.checked)}/>
          <span><b>Sign it with my name</b><small>{sign ? `${match} will see it’s from you.` : `It’ll say “${SANTA}”.`}</small></span></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || !message.trim()} onClick={send}>{busy ? 'Sealing your gift…' : `Seal it for ${match} 🎁`}</button>
      </>}
    </section>
  );
}
