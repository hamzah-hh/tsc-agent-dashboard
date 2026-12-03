/**
 * Authenticator app codes (TOTP, RFC 6238: SHA-1, 6 digits, 30 seconds) used to agree a weekly-off swap.
 * Each agent's secret is stored encrypted with AES-256-GCM; the key comes from TOTP_ENC_KEY, which is set only
 * in the hosting settings. Without it, swaps work the older way (request, accept, TL approval).
 */
import crypto from 'crypto';

export const TOTP_STEP_SECONDS = 30;
/** Wrong codes in a row before an agent's code is locked, and for how long. */
export const TOTP_MAX_FAILURES = 5;
export const TOTP_LOCK_MINUTES = 15;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.toUpperCase().replace(/[\s=]/g, '')) {
    const n = BASE32.indexOf(ch);
    if (n < 0) throw new Error('not base32');
    value = (value << 5) | n;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

export const totpStep = (ms: number) => Math.floor(ms / 1000 / TOTP_STEP_SECONDS);

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The time step a code belongs to (the current one or one either side, for clock drift), or null if it is wrong. */
export function matchTotp(secret: string, code: string, ms: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(ms);
  for (const step of [now, now - 1, now + 1]) {
    if (crypto.timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

export const newTotpSecret = () => base32Encode(crypto.randomBytes(20));

export function otpauthUrl(secret: string, account: string, issuer = 'TSC Roster'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_STEP_SECONDS}`;
}

// ------------------------------------------------------------------ secrets at rest

const encKey = (): Buffer | null => {
  const raw = (process.env.TOTP_ENC_KEY || '').trim();
  return raw.length >= 32 ? crypto.createHash('sha256').update(raw).digest() : null;
};

export const totpConfigured = () => encKey() !== null;

/** `owner` (the agent's email) is bound into the ciphertext, so a stored secret cannot be moved to another agent. */
export function encryptSecret(secret: string, owner: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey()!, iv);
  cipher.setAAD(Buffer.from(owner));
  const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}

/** null when it cannot be read (the key changed, or the value was tampered with). */
export function decryptSecret(stored: string, owner: string): string | null {
  try {
    const [iv, tag, body] = stored.split('.').map((p) => Buffer.from(p, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey()!, iv, { authTagLength: 16 });
    decipher.setAAD(Buffer.from(owner));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch (_err) {
    return null;
  }
}
