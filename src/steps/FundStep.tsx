import { useState } from 'react';
import { LightningFund } from '../components/LightningFund';
import { PasteFund } from '../components/PasteFund';
import { Fiat } from '../components/Fiat';
import { MyGifts } from '../components/MyGifts';
import { EcashCoins } from '../components/EcashCoins';
import { CashuExplainer } from '../components/CashuExplainer';

type Props = {
  token: string; demo: boolean; valid: boolean; amount: number; mint: string; notice: string; saving: boolean;
  onDemo: () => void; onFunded: (token: string) => void; onCopy: () => void; onNext: () => void;
};

export function FundStep({ token, demo, valid, amount, mint, notice, saving, onDemo, onFunded, onCopy, onNext }: Props) {
  const [tab, setTab] = useState<'lightning' | 'paste'>('lightning');
  const real = valid && !demo;
  return (
    <div className="token-editor editor">
      <header className="fund-head">
        <span className="fund-tag">🥜 Cashu Ecash</span>
        <h2>Get your Cashu <span className="scribble">ecash</span></h2>
        <p className="muted">Mint fresh ecash from a Cashu mint, or paste a Cashu token you already have. Everything happens in this browser.</p>
      </header>
      <div className="quick-links">
        <button className="quick-link demo" onClick={onDemo}>
          <span className="quick-icon" aria-hidden="true">✨</span><span><b>Try a demo</b><small>No sats needed</small></span><span className="quick-arrow" aria-hidden="true">→</span>
        </button>
        <a className="quick-link card" href="#card-new">
          <span className="quick-icon" aria-hidden="true">💌</span><span><b>Group card</b><small>Everyone signs</small></span><span className="quick-arrow" aria-hidden="true">→</span>
        </a>
        <a className="quick-link team" href="#team">
          <span className="quick-icon" aria-hidden="true">👥</span><span><b>Send to a group</b><small>One letter, a gift each</small></span><span className="quick-arrow" aria-hidden="true">→</span>
        </a>
        <a className="quick-link santa" href="#draw-new">
          <span className="quick-icon" aria-hidden="true">🎅</span><span><b>Draw names</b><small>Secret Santa</small></span><span className="quick-arrow" aria-hidden="true">→</span>
        </a>
      </div>

      <div className="fund-tabs" role="tablist" aria-label="How to add sats">
        <button role="tab" id="tab-lightning" aria-controls="panel-lightning" aria-selected={tab === 'lightning'} onClick={() => setTab('lightning')}>🥜 Mint Cashu ecash</button>
        <button role="tab" id="tab-paste" aria-controls="panel-paste" aria-selected={tab === 'paste'} onClick={() => setTab('paste')}>Paste a token</button>
      </div>

      {/* Both panels stay mounted so an open invoice survives switching tabs. */}
      <div role="tabpanel" id="panel-lightning" aria-labelledby="tab-lightning" hidden={tab !== 'lightning'}>
        <LightningFund funded={real} onFunded={onFunded}/>
      </div>
      <div role="tabpanel" id="panel-paste" aria-labelledby="tab-paste" hidden={tab !== 'paste'}>
        <PasteFund onFunded={onFunded}/>
      </div>

      {valid && (
        <div className="token-status" role="status">
          <strong>{demo ? 'Demo mode — no real funds' : `✓ ${amount.toLocaleString()} sats ready`}</strong>
          {!demo && <Fiat sats={amount}/>}
          <span>{mint}</span>
          {real && <small>{saving ? 'Saved in this browser, so a refresh won’t lose it.' : 'This browser can’t save. Copy the backup token before you refresh.'}</small>}
          {real && <EcashCoins token={token} onCopy={onCopy}/>}
        </div>
      )}
      <p role="status" className="notice">{notice}</p>
      <div className="fund-footer">
        <CashuExplainer/>
        <button className="primary" disabled={!valid} onClick={onNext}>Choose a format →</button>
      </div>
      <MyGifts onUse={onFunded}/>
    </div>
  );
}
