import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/**
 * AES-256-GCM pour le prompt brut (table raw_prompts).
 * Clé hors-DB: env CONTENT_ENCRYPTION_KEY (hex 64 chars ou base64 >= 32 bytes).
 * Format: base64(iv).base64(authTag).base64(ciphertext)
 */
const ALGO = 'aes-256-gcm';

function loadKey(): Buffer {
  const raw = process.env.CONTENT_ENCRYPTION_KEY ?? '';
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  const decoded = raw ? Buffer.from(raw, 'base64') : Buffer.alloc(0);
  if (decoded.length >= 32) return decoded.subarray(0, 32);
  if (process.env.NODE_ENV === 'production') {
    throw new Error('CONTENT_ENCRYPTION_KEY must be a 32-byte base64 value or 64-character hex value in production');
  }
  return Buffer.alloc(32, 7); // dev only — NE PAS utiliser en prod
}

const KEY = loadKey();

export function encrypt(plaintext: string, key = KEY): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join('.');
}

export function decrypt(stored: string, key = KEY): string {
  const [ivB64, tagB64, ctB64] = stored.split('.');
  if (!ivB64 || !tagB64 || !ctB64) throw new Error('invalid ciphertext format');
  const decipher = createDecipheriv(ALGO, key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
}
