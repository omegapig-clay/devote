// Pure zero-knowledge Web Crypto & Base64URL utilities for Devote

export function bytesToBase64Url(bytes) {
  const CHUNK = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
  }
  return btoa(parts.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64) {
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function encodeBase64Url(str) {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

export function decodeBase64Url(b64) {
  return new TextDecoder().decode(base64UrlToBytes(b64));
}

export async function compressToBase64Url(str) {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([str]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return bytesToBase64Url(new Uint8Array(buf));
}

export async function decompressFromBase64Url(b64) {
  if (typeof DecompressionStream === 'undefined') return null;
  const bytes = base64UrlToBytes(b64);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return await new Response(stream).text();
}

export async function hashPin(pin) {
  const text = `boibible-pin-v2::${pin}`;
  if (window.crypto && window.crypto.subtle) {
    const data = new TextEncoder().encode(text);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Lightweight deterministic fallback if subtle crypto is unavailable on non-HTTPS LAN
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'fallback-' + (h >>> 0).toString(16);
}

export function generateChannelKeyB64() {
  const rawKey = new Uint8Array(16);
  crypto.getRandomValues(rawKey);
  return bytesToBase64Url(rawKey);
}

export async function encryptForShare(payload) {
  if (!window.crypto || !window.crypto.subtle) return null;
  const rawKey = new Uint8Array(16); // 128-bit AES-GCM key (22 Base64URL chars)
  const iv = new Uint8Array(12);     // 96-bit random IV
  crypto.getRandomValues(rawKey);
  crypto.getRandomValues(iv);
  const cryptoKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, plaintext);
  return {
    ct: bytesToBase64Url(new Uint8Array(cipherBuf)),
    iv: bytesToBase64Url(iv),
    key: bytesToBase64Url(rawKey)
  };
}

export async function encryptWithKey(payload, keyB64) {
  if (!window.crypto || !window.crypto.subtle) return null;
  const rawKey = base64UrlToBytes(keyB64);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cryptoKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, plaintext);
  return {
    ct: bytesToBase64Url(new Uint8Array(cipherBuf)),
    iv: bytesToBase64Url(iv)
  };
}

export async function decryptFromShare(ctB64, ivB64, keyB64) {
  if (!window.crypto || !window.crypto.subtle) return null;
  const rawKey = base64UrlToBytes(keyB64);
  const iv = base64UrlToBytes(ivB64);
  const ct = base64UrlToBytes(ctB64);
  const cryptoKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, cryptoKey, ct);
  return JSON.parse(new TextDecoder().decode(plainBuf));
}
