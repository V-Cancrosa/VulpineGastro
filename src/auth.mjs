// Tożsamość użytkownika.
// Na Cloudflare: Cloudflare Access dokleja do każdego żądania podpisany token JWT
// (nagłówek Cf-Access-Jwt-Assertion). Worker sprawdza podpis kluczami zespołu Access,
// odbiorcę (AUD aplikacji) i ważność — dopiero wtedy ufa adresowi e-mail z tokenu.

const textDecoder = new TextDecoder();

function base64UrlToBytes(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function decodeJsonPart(part) {
  return JSON.parse(textDecoder.decode(base64UrlToBytes(part)));
}

const KEY_CACHE_MS = 60 * 60 * 1000;

export function createAccessVerifier({ teamDomain, aud, fetchImpl = fetch }) {
  if (!teamDomain || !aud) throw new Error('Skonfiguruj ACCESS_TEAM_DOMAIN i ACCESS_AUD.');
  const issuer = `https://${teamDomain}`;
  let keys = null;
  let keysFetchedAt = 0;

  async function loadKeys(force = false) {
    if (!force && keys && Date.now() - keysFetchedAt < KEY_CACHE_MS) return keys;
    const response = await fetchImpl(`${issuer}/cdn-cgi/access/certs`);
    if (!response.ok) throw new Error(`Nie udało się pobrać kluczy Access (${response.status}).`);
    const body = await response.json();
    const imported = new Map();
    for (const jwk of body.keys || []) {
      if (jwk.kty !== 'RSA') continue;
      imported.set(jwk.kid, await crypto.subtle.importKey(
        'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
    }
    keys = imported;
    keysFetchedAt = Date.now();
    return keys;
  }

  /** Zwraca { email } albo null, gdy token jest nieprawidłowy. */
  return async function verify(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    let header;
    let payload;
    try {
      header = decodeJsonPart(parts[0]);
      payload = decodeJsonPart(parts[1]);
    } catch {
      return null;
    }
    if (header.alg !== 'RS256') return null;
    let key = (await loadKeys()).get(header.kid);
    if (!key) key = (await loadKeys(true)).get(header.kid);
    if (!key) return null;
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5', key, base64UrlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return null;
    const now = Math.floor(Date.now() / 1000);
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audiences.includes(aud) || payload.iss !== issuer) return null;
    if (typeof payload.exp !== 'number' || payload.exp < now - 30) return null;
    if (typeof payload.nbf === 'number' && payload.nbf > now + 30) return null;
    if (typeof payload.email !== 'string' || !payload.email) return null;
    return { email: payload.email.trim().toLowerCase() };
  };
}

/** Resolver tożsamości dla Workera: czyta token Access z nagłówka albo ciasteczka. */
export function accessIdentityResolver(verify) {
  return async (request) => {
    const header = request.headers.get('cf-access-jwt-assertion');
    const cookie = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(request.headers.get('cookie') || '')?.[1];
    const token = header || cookie;
    return token ? verify(token) : null;
  };
}
