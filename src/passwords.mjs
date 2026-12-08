// Hasła: PBKDF2-SHA256 (Web Crypto, działa w Node i w Cloudflare Workers).
// Format zapisu: pbkdf2|<iteracje>|<sól base64url>|<skrót base64url>
const ITERATIONS = 100000; // maksimum obsługiwane przez Workers
const SEP = '|';

function toB64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64(text) {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS);
  return ['pbkdf2', ITERATIONS, toB64(salt), toB64(hash)].join(SEP);
}

export async function verifyPassword(password, stored) {
  const [scheme, iterations, salt, hash] = String(stored || '').split(SEP);
  if (scheme !== 'pbkdf2' || !hash) return false;
  const actual = await derive(password, fromB64(salt), Number(iterations));
  const expected = fromB64(hash);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

export function randomToken(bytes = 32) {
  return toB64(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return toB64(new Uint8Array(digest));
}

/** Hasło tymczasowe łatwe do przepisania, np. „lis-4827-kasa”. */
export function temporaryPassword() {
  const words = ['lis', 'ser', 'kasa', 'piec', 'auto', 'mapa', 'sos', 'kurs', 'karta', 'rolka', 'tacka', 'bazylia'];
  const random = () => crypto.getRandomValues(new Uint32Array(1))[0];
  const digits = String(random() % 10000).padStart(4, '0');
  return `${words[random() % words.length]}-${digits}-${words[random() % words.length]}`;
}
