/** "Login / Sync" card for Settings. Returns null (nothing to show) when cloud is off. All text via textContent. */
import { cloudEnabled, loadSession, maskEmail, sendMagicLink, signOut } from '../cloud/auth.ts';
import { getCloudSync } from '../cloud/runtime.ts';

const MSG: Record<string, string> = {
  'bad-email': 'That email does not look right.',
  offline: 'No internet. Your progress is saved on this device and will sync later.',
  syncing: 'Syncing…',
  ok: 'Synced.',
  'signed-out': 'Please sign in again.',
  'too-big': 'Save is too big to sync.',
  sent: 'Link sent. Open your email and tap the link.',
};
const msgFor = (k: string) => MSG[k] ?? (k ? 'Something went wrong. Try again later.' : '');

export function buildCloudCard(onSynced: () => void = () => {}): HTMLElement | null {
  const sync = getCloudSync();
  if (!sync || !cloudEnabled()) return null;
  const card = document.createElement('section');
  card.className = 'cloud-card';
  card.setAttribute('aria-label', 'Login and sync');
  let msg = '';

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };

  function draw(): void {
    card.replaceChildren();
    card.append(el('h2', 'Login / Sync'));
    const session = loadSession();
    const row = el('div', '', 'cloud-actions');
    if (session) {
      card.append(el('p', `Signed in as ${maskEmail(session.email)}`));
      const syncBtn = el('button', 'Sync now');
      syncBtn.type = 'button';
      syncBtn.addEventListener('click', async () => {
        msg = 'syncing'; draw();
        const r = await sync!.syncNow();
        msg = r.ok ? 'ok' : r.reason;
        draw();
        if (r.ok && r.changed) onSynced();
      });
      const outBtn = el('button', 'Log out');
      outBtn.type = 'button';
      outBtn.addEventListener('click', async () => {
        sync!.stop();
        await signOut();
        msg = '';
        draw();
      });
      row.append(syncBtn, outBtn);
    } else {
      const label = el('label', 'Log in with email to keep your progress on every device.');
      label.htmlFor = 'cloud-email';
      const input = el('input', '', 'cloud-input');
      input.id = 'cloud-email';
      input.type = 'email';
      input.autocomplete = 'email';
      input.inputMode = 'email';
      input.placeholder = 'you@example.com';
      const btn = el('button', 'Send link');
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const r = await sendMagicLink(input.value, { redirectTo: location.origin + location.pathname });
        msg = r.ok ? 'sent' : (r.error === 'bad-email' || r.error === 'offline' ? r.error : 'err');
        draw();
      });
      card.append(label);
      row.append(input, btn);
    }
    card.append(row);
    const status = el('p', msgFor(msg), 'settings-note');
    status.setAttribute('role', 'status');
    card.append(status);
  }
  draw();
  return card;
}
