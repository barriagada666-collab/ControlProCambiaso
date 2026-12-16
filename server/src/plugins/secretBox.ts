import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const SALT = 'controlpro-subq-savant-salt-v1';
const PREFIX = 'v1';

const deriveKey = (masterSecret: string): Buffer =>
  scryptSync(masterSecret || 'fallback-dev-secret-change-in-prod', SALT, 32);

/** Cifra secretos en reposo con AES-256-GCM; nunca devuelve ni registra el texto plano. */
export const encryptSecret = (plaintext: string, masterSecret: string): string => {
  const key = deriveKey(masterSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
};

/** Descifra un secreto almacenado con `encryptSecret`. */
export const decryptSecret = (payload: string, masterSecret: string): string => {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== PREFIX) {
    throw new Error('Formato de secreto cifrado inválido.');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = deriveKey(masterSecret);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
};

/** Enmascara la clave para previsualización segura en administración. */
export const maskSecret = (plaintext: string): string => {
  const clean = plaintext.trim();
  if (!clean) return '';
  if (clean.length <= 8) return `${'•'.repeat(Math.max(4, clean.length - 2))}${clean.slice(-2)}`;
  const prefix = clean.slice(0, 4);
  const suffix = clean.slice(-4);
  return `${prefix}••••••••${suffix}`;
};
