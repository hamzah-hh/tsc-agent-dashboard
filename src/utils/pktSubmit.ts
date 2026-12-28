/**
 * A running PKT is kept in this browser until the server has confirmed it, so a dropped connection, a reload or a
 * crash never loses the answers. Sending it again is safe: the server marks an attempt once and gives the saved
 * result to every repeat.
 */
export interface SavedPkt {
  /** official email of the agent whose attempt it is: never sent for anyone else who signs in on this computer */
  agent: string;
  pktId: number;
  topic: string;
  answers: Record<string, string>;
  /** how it ended; null while the test is still open */
  reason: PktEndReason | null;
}
export type PktEndReason = 'submitted' | 'left_page' | 'time_up';
export interface PktResult {
  score: number;
  total: number;
  passingMarks: number;
  passed: boolean;
  reason: string;
}
export type SendOutcome = { kind: 'done'; result: PktResult } | { kind: 'refused'; status: number; message: string } | { kind: 'retry' };

const keyOf = (agent: string) => `pkt-attempt:${agent}`;

export function savePkt(p: SavedPkt): void {
  try {
    localStorage.setItem(keyOf(p.agent), JSON.stringify(p));
  } catch {
    // private window or full storage: the answers are still saved on the server as they are given
  }
}

export function savedPkt(agent: string): SavedPkt | null {
  try {
    const p = JSON.parse(localStorage.getItem(keyOf(agent)) || 'null');
    return p && p.agent === agent && p.pktId ? p : null;
  } catch {
    return null;
  }
}

/** Forgets one finished test (and nothing else: another test may have been started since). */
export function clearSavedPkt(agent: string, pktId: number): void {
  try {
    if (savedPkt(agent)?.pktId === pktId) localStorage.removeItem(keyOf(agent));
  } catch {
    // nothing was kept
  }
}

/** Browsers refuse a "keepalive" request with a body over 64 KB. */
const KEEPALIVE_MAX_BYTES = 60000;

/** Sends a finished test once. 'retry': the server did not confirm it (no connection, a server error, a sign-in being renewed). */
export async function sendPkt(getIdToken: () => Promise<string>, p: SavedPkt): Promise<SendOutcome> {
  try {
    const token = await getIdToken();
    const body = JSON.stringify({ agent: p.agent, answers: p.answers, reason: p.reason || 'left_page' });
    const res = await fetch(`/api/trainings/${p.pktId}/submit`, {
      method: 'POST',
      // the request still goes when the page is being closed
      keepalive: new Blob([body]).size <= KEEPALIVE_MAX_BYTES,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body,
    });
    const out = await res.json().catch(() => null);
    if (res.ok && out && typeof out.score === 'number') {
      return { kind: 'done', result: { score: out.score, total: out.total, passingMarks: out.passingMarks, passed: Boolean(out.passed), reason: out.reason } };
    }
    if (res.ok || res.status === 401 || res.status === 408 || res.status === 429 || res.status >= 500) return { kind: 'retry' };
    return { kind: 'refused', status: res.status, message: out?.error || `HTTP ${res.status}` };
  } catch {
    return { kind: 'retry' };
  }
}
