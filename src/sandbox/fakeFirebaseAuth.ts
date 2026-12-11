/**
 * Roster sandbox only (npm run sandbox): stands in for 'firebase/auth' so anyone can "sign in" as one of the
 * made-up sandbox people without Google. The sandbox server (scripts/sandbox.ts) accepts the tokens this hands
 * out ("sandbox:<email>:<name>"); the real app never loads this file.
 */

import { applyTheme } from '../utils/theme';

export interface User {
  uid: string;
  email: string | null;
  displayName: string | null;
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

type Listener = (u: User | null) => void;
const KEY = 'roster-sandbox-user';
const listeners = new Set<Listener>();

function makeUser(p: { email: string; name: string }): User {
  return { uid: p.email, email: p.email, displayName: p.name, getIdToken: async () => `sandbox:${p.email}:${p.name}` };
}

function stored(): User | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? makeUser(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

// A link like ?as=riya@sandbox.local signs in as that person (for screenshots and quick checks)
try {
  const as = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('as') : null;
  if (as) localStorage.setItem(KEY, JSON.stringify({ email: as, name: as }));
  const theme = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('theme') : null;
  if (theme === 'light' || theme === 'dark') applyTheme(theme);
} catch {
  /* not in a browser */
}

const authObj: { currentUser: User | null } = { currentUser: stored() };

function setUser(p: { email: string; name: string } | null): void {
  if (p) localStorage.setItem(KEY, JSON.stringify(p));
  else localStorage.removeItem(KEY);
  authObj.currentUser = p ? makeUser(p) : null;
  listeners.forEach((l) => l(authObj.currentUser));
}

export function getAuth(_app?: unknown) {
  return authObj;
}

export class GoogleAuthProvider {
  static credentialFromResult(_r: unknown) {
    return null;
  }
  setCustomParameters(_p: unknown) {}
  addScope(_s: string) {}
}

export function onAuthStateChanged(_auth: unknown, cb: Listener): () => void {
  listeners.add(cb);
  setTimeout(() => cb(authObj.currentUser), 0);
  return () => listeners.delete(cb);
}

export async function signOut(_auth: unknown): Promise<void> {
  setUser(null);
}

interface Person {
  email: string;
  name: string;
  role: string;
  team: string;
}

/** The picker: who to be. Also lists every agent's current swap code, for testing swaps alone. */
async function pick(): Promise<{ email: string; name: string }> {
  const people: Person[] = await fetch('/sandbox/people').then((r) => r.json());
  return new Promise((resolve, reject) => {
    const box = document.createElement('div');
    box.id = 'sandbox-picker';
    box.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;font-family:Inter,Arial,sans-serif';
    const groups = new Map<string, Person[]>();
    for (const p of people) groups.set(p.team, [...(groups.get(p.team) || []), p]);
    box.innerHTML = `<div style="background:#fff;color:#0f172a;border-radius:14px;padding:20px 22px;width:min(560px,92vw);max-height:86vh;overflow:auto;box-shadow:0 20px 50px rgba(0,0,0,.3)">
      <div style="font-weight:800;font-size:16px">Roster sandbox: sign in as</div>
      <div style="font-size:12px;color:#64748b;margin:4px 0 12px">Made-up people and data, kept in memory. Nothing here touches the live dashboard.</div>
      ${[...groups.entries()]
        .map(
          ([team, list]) => `<div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin:10px 0 4px">${team}</div>` +
            list
              .map(
                (p) => `<button data-email="${p.email}" data-name="${p.name}" style="display:flex;justify-content:space-between;width:100%;text-align:left;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;margin:3px 0;background:#fff;cursor:pointer;font-size:13px">
                  <span><b>${p.name}</b></span><span style="color:#64748b">${p.role}</span></button>`
              )
              .join('')
        )
        .join('')}
      <button data-cancel="1" style="margin-top:12px;border:0;background:none;color:#64748b;cursor:pointer;font-size:12px">Cancel</button>
    </div>`;
    box.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b) return;
      box.remove();
      if (b.dataset.cancel) reject(Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }));
      else resolve({ email: b.dataset.email!, name: b.dataset.name! });
    });
    document.body.appendChild(box);
  });
}

export async function signInWithPopup(_auth: unknown, _provider: unknown) {
  const p = await pick();
  setUser(p);
  return { user: authObj.currentUser };
}

// ---- the sandbox toolbar: who you are, switch person, swap codes

function toolbar(): void {
  if (document.getElementById('sandbox-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'sandbox-bar';
  bar.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99998;background:#7c3aed;color:#fff;border-radius:10px;padding:8px 10px;font:600 12px Inter,Arial,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:320px';
  const render = async () => {
    const u = authObj.currentUser;
    let codes = '';
    try {
      const list: Array<{ name: string; code: string; secondsLeft: number }> = await fetch('/sandbox/codes').then((r) => r.json());
      codes = list.length
        ? `<div style="margin-top:6px;font-weight:500;line-height:1.5">Swap codes now:<br>${list.map((c) => `${c.name}: <b style="font-family:monospace">${c.code}</b>`).join('<br>')}<br><span style="opacity:.8">${list[0].secondsLeft}s left</span></div>`
        : '<div style="margin-top:6px;font-weight:500">No one has set up a swap code yet.</div>';
    } catch {
      codes = '';
    }
    bar.innerHTML = `SANDBOX · ${u ? u.displayName : 'signed out'} <button id="sb-switch" style="margin-left:6px;border:0;border-radius:6px;padding:2px 8px;cursor:pointer">Switch</button>
      <button id="sb-codes" style="margin-left:4px;border:0;border-radius:6px;padding:2px 8px;cursor:pointer">${showCodes ? 'Hide' : 'Codes'}</button>${showCodes ? codes : ''}`;
    bar.querySelector('#sb-switch')!.addEventListener('click', async () => {
      try {
        setUser(await pick());
      } catch {
        /* cancelled */
      }
    });
    bar.querySelector('#sb-codes')!.addEventListener('click', () => {
      showCodes = !showCodes;
      render();
    });
  };
  let showCodes = false;
  document.body.appendChild(bar);
  render();
  listeners.add(() => render());
  setInterval(() => showCodes && render(), 5000);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', toolbar);
  else setTimeout(toolbar, 0);
}
