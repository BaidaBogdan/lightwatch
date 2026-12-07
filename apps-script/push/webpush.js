// Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID) на чистому JS — для Apps Script,
// де немає WebCrypto. Збирається у ../WebPush.gs командою `npm run build:push`.
// Випадковість передається ззовні (rand(n) -> Uint8Array), бо в Apps Script немає crypto.getRandomValues.
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { extract, expand } from '@noble/hashes/hkdf.js';
import { gcm } from '@noble/ciphers/aes.js';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function b64urlEncode(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += B64[n & 63];
  }
  return out;
}

export function b64urlDecode(str) {
  const s = String(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const out = [];
  let buf = 0;
  let bits = 0;
  for (const ch of s) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error('Некоректний base64url');
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

export function utf8(str) {
  return new TextEncoderLite().encode(str);
}

// TextEncoder є не скрізь (Apps Script) — мінімальний UTF-8 енкодер.
class TextEncoderLite {
  encode(str) {
    const out = [];
    for (const ch of String(str)) {
      let c = ch.codePointAt(0);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }
}

function concat(...parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function secretKey(rand) {
  for (let i = 0; i < 16; i++) {
    const k = rand(32);
    if (p256.utils.isValidSecretKey(k)) return k;
  }
  throw new Error('Не вдалося згенерувати ключ');
}

/** Нова пара VAPID-ключів (base64url): publicKey 65 байт (нестиснутий), privateKey 32 байти. */
export function generateVapidKeys(rand) {
  const sk = secretKey(rand);
  return { publicKey: b64urlEncode(p256.getPublicKey(sk, false)), privateKey: b64urlEncode(sk) };
}

/** Заголовок Authorization для VAPID (RFC 8292). */
export function vapidAuthorization(endpoint, subject, keys, nowSec) {
  const aud = String(endpoint).match(/^https?:\/\/[^/]+/)[0];
  const header = b64urlEncode(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(utf8(JSON.stringify({ aud, exp: Math.floor(nowSec) + 12 * 3600, sub: subject })));
  const unsigned = header + '.' + claims;
  const sig = p256.sign(utf8(unsigned), b64urlDecode(keys.privateKey), { prehash: true, format: 'compact' });
  return 'vapid t=' + unsigned + '.' + b64urlEncode(sig) + ', k=' + keys.publicKey;
}

/** Шифрує payload для підписки (RFC 8291, aes128gcm). Повертає тіло запиту. */
export function encrypt(payload, p256dh, auth, rand) {
  const uaPublic = b64urlDecode(p256dh);
  const authSecret = b64urlDecode(auth);
  const asSecret = secretKey(rand);
  const asPublic = p256.getPublicKey(asSecret, false);
  const ecdh = p256.getSharedSecret(asSecret, uaPublic, true).slice(1); // x-координата
  const prkKey = extract(sha256, ecdh, authSecret);
  const ikm = expand(sha256, prkKey, concat(utf8('WebPush: info'), new Uint8Array([0]), uaPublic, asPublic), 32);
  const salt = rand(16);
  const prk = extract(sha256, ikm, salt);
  const cek = expand(sha256, prk, concat(utf8('Content-Encoding: aes128gcm'), new Uint8Array([0])), 16);
  const nonce = expand(sha256, prk, concat(utf8('Content-Encoding: nonce'), new Uint8Array([0])), 12);
  const body = typeof payload === 'string' ? utf8(payload) : payload;
  const ciphertext = gcm(cek, nonce).encrypt(concat(body, new Uint8Array([2])));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}
