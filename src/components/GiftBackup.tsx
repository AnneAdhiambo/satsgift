import { useRef, useState, type ChangeEvent } from 'react';
import { notBackedUp, parseBackup, storage } from '../storage';

const MAX_FILE = 2_000_000;

/** Save this browser's gifts and group cards to a file, or bring them back from one (e.g. on a new phone). */
export function GiftBackup({ hasGifts }: { hasGifts: boolean }) {
  const [last, setLast] = useState(() => storage.lastBackup());
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const unsaved = notBackedUp(storage.loadGifts(), [...storage.loadCards(), ...storage.loadDraws()], last);

  function download() {
    const backup = storage.backup();
    const blob = new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `satsgift-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    storage.markBackedUp(backup.exportedAt); setLast(backup.exportedAt);
    setError(''); setNote(`Backup saved: ${backup.gifts.length} gift${backup.gifts.length === 1 ? '' : 's'}${backup.cards.length + backup.draws.length ? ` and ${backup.cards.length + backup.draws.length} group card${backup.cards.length + backup.draws.length === 1 ? '' : 's'} or draw${backup.cards.length + backup.draws.length === 1 ? '' : 's'}` : ''}. Keep the file private.`);
  }

  async function restore(e: ChangeEvent<HTMLInputElement>) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!f) return;
    setNote(''); setError('');
    if (f.size > MAX_FILE) { setError('That file is too big to be a SatsGift backup.'); return; }
    const backup = parseBackup(await f.text());
    if (!backup) { setError('That isn’t a SatsGift backup file. Look for one named satsgift-backup-….json.'); return; }
    const added = storage.restore(backup);
    if (!added) { setError('This browser couldn’t save the backup. Private windows often block saving.'); return; }
    const parts = [added.gifts && `${added.gifts} gift${added.gifts === 1 ? '' : 's'}`, added.cards && `${added.cards} group card${added.cards === 1 ? '' : 's'} or draw${added.cards === 1 ? '' : 's'}`].filter(Boolean);
    setNote(parts.length ? `Restored ${parts.join(' and ')}.${added.cards ? ' Find them under 💌 Group card and 🎅 Draw names.' : ''}` : 'Everything in that backup is already here.');
  }

  return (
    <div className="gift-backup">
      {hasGifts && unsaved > 0 && (
        <p className="backup-nudge" role="status">💾 {unsaved} new {unsaved === 1 ? 'item isn’t' : 'items aren’t'} in a backup yet. If this browser is cleared, unclaimed sats are lost.</p>
      )}
      <div className="backup-actions">
        {hasGifts && <button className="wallet-chip paste" onClick={download}>💾 Download backup</button>}
        <button className={hasGifts ? 'text-button' : 'wallet-chip'} onClick={() => file.current?.click()}>📂 Restore a backup</button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={restore}/>
      </div>
      {hasGifts && <p className="hint">The file holds your unclaimed sats: anyone who has it can take them. Keep it somewhere private.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {note && <p className="notice" role="status">{note}</p>}
    </div>
  );
}
