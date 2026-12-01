import { useEffect, useRef, useState } from 'react';

// Checked against each wallet's source code:
// - Minibits (Android + iPhone) and Macadamia (iPhone) register the `cashu:` link scheme.
// - Cashu.me reads `#token=…` on load. It goes after the `#`, so the token never reaches their server.
export const MINIBITS_ANDROID = 'https://play.google.com/store/apps/details?id=com.minibits_wallet';
export const MINIBITS_IPHONE = 'https://apps.apple.com/app/minibits/id6744454479';
export const appLink = (token: string) => `cashu:${token}`;
export const cashuMeLink = (token: string) => `https://wallet.cashu.me/#token=${token}`;

export const CASHU_ME = 'https://wallet.cashu.me/';
/** Android Chrome: open the Minibits app, or its Play Store page if it isn't installed. */
export const MINIBITS_OPEN_ANDROID = `intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.minibits_wallet;S.browser_fallback_url=${encodeURIComponent(MINIBITS_ANDROID)};end`;

type Platform = 'android' | 'iphone' | 'other';
function platform(): Platform {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return /android/i.test(ua) ? 'android' : /iphone|ipad|ipod/i.test(ua) ? 'iphone' : 'other';
}

/** For senders: get a token out of a wallet, then paste it back here in one tap. */
export function WalletShortcuts({ onPaste, testMint }: { onPaste: (text: string) => void; testMint?: string }) {
  const [note, setNote] = useState('');
  const os = platform();

  async function paste() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) { setNote('Your clipboard is empty. Copy the token in your wallet first.'); return; }
      setNote(''); onPaste(text);
    } catch { setNote('Couldn’t read the clipboard here. Long-press the box above and choose Paste.'); }
  }

  return (
    <div className="wallet-shortcuts">
      <p className="hint">In your wallet tap <b>Send → Ecash</b>, copy the token, then come back and tap <b>Paste</b>.</p>
      <div className="wallet-row">
        <button className="wallet-chip paste" onClick={paste}>📋 Paste</button>
        <a className="wallet-chip" href={CASHU_ME} target="_blank" rel="noopener noreferrer">🌐 Open Cashu.me</a>
        {os === 'android' && <a className="wallet-chip" href={MINIBITS_OPEN_ANDROID}>📱 Open Minibits</a>}
        {os === 'iphone' && <a className="wallet-chip" href={MINIBITS_IPHONE} target="_blank" rel="noopener noreferrer">📱 Get Minibits</a>}
      </div>
      {note && <p className="hint error" role="alert">{note}</p>}
      {testMint && <p className="hint test-note">🧪 Test mode: only <b>Testnut</b> test sats work. In Cashu.me, add the mint <code>{testMint}</code> to get free ones.</p>}
    </div>
  );
}

/** How long to wait for a wallet app to take over before suggesting the alternatives. */
const APP_WAIT_MS = 2000;

/** Ways to receive a Cashu token: an app on this phone, Cashu.me in the browser, or copy and paste. */
export function CashuWallets({ token }: { token: string }) {
  const [noApp, setNoApp] = useState(false);
  const [notice, setNotice] = useState('');
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);

  // A web page can't see which apps are installed. So we tap the link and watch:
  // if the page is still in front a moment later, nothing opened it.
  function tryApp() {
    cleanup.current();
    setNoApp(false);
    let left = false;
    const away = () => { left = true; };
    const onVisibility = () => { if (document.hidden) away(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', away);
    window.addEventListener('pagehide', away);
    const timer = setTimeout(() => { cleanup.current(); if (!left) setNoApp(true); }, APP_WAIT_MS);
    cleanup.current = () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', away);
      window.removeEventListener('pagehide', away);
      cleanup.current = () => {};
    };
  }

  async function copy() {
    try { await navigator.clipboard.writeText(token); setNotice('Copied! Paste it into your Cashu wallet’s Receive screen.'); }
    catch { setNotice('Clipboard unavailable. Scan the QR on your card instead.'); }
  }

  return (
    <div className="cashu-wallets">
      <div className="wallet-list">
        <a className="wallet-option app" href={appLink(token)} onClick={tryApp}>
          <span aria-hidden="true">📱</span><span><b>Open my Cashu app</b><small>Minibits, Macadamia or another Cashu wallet</small></span>
        </a>
        <a className="wallet-option web" href={cashuMeLink(token)} target="_blank" rel="noopener noreferrer">
          <span aria-hidden="true">🌐</span><span><b>Cashu.me</b><small>In your browser, nothing to install</small></span>
        </a>
        <button className="wallet-option copy" onClick={copy}>
          <span aria-hidden="true">📋</span><span><b>Copy token</b><small>Paste into any Cashu wallet</small></span>
        </button>
      </div>
      {noApp && <p className="wallet-missing" role="alert">Nothing opened? You may not have a Cashu app yet. Tap <b>Cashu.me</b> to receive in your browser, or get one below.</p>}
      <p role="status" className="notice">{notice}</p>
      <p className="hint">No wallet yet? Get <b>Minibits</b> for <a href={MINIBITS_ANDROID} target="_blank" rel="noopener noreferrer">Android</a> or <a href={MINIBITS_IPHONE} target="_blank" rel="noopener noreferrer">iPhone</a>, then come back and tap <b>Open my Cashu app</b>.</p>
    </div>
  );
}
