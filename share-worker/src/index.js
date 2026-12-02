const ALLOWED_ORIGINS = new Set([
  'https://omegapig-clay.github.io',
  'http://localhost:8123',
  'http://127.0.0.1:8123'
]);

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const TTL_SECONDS = 60 * 60 * 24 * 10; // 10 days auto-expiry
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : 'https://omegapig-clay.github.io';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}

function jsonResponse(request, data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(request),
      ...extraHeaders
    }
  });
}

function generateShortId(length = 6) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let id = '';
  for (let i = 0; i < length; i++) {
    id += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return id;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    if (request.method === 'GET' && url.pathname === '/') {
      return jsonResponse(request, { ok: true, service: 'boibible-share', mode: 'e2e-encrypted', ttlDays: 10 });
    }

    // Zero-knowledge endpoint: accepts ONLY opaque AES-GCM ciphertext + IV. Never plaintext.
    if (request.method === 'POST' && url.pathname === '/share') {
      let payload;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse(request, { error: 'Invalid JSON' }, 400);
      }

      const ct = typeof payload.ct === 'string' ? payload.ct : '';
      const iv = typeof payload.iv === 'string' ? payload.iv : '';

      if (
        !ct || !iv ||
        iv.length < 12 || iv.length > 32 ||
        ct.length < 16 || ct.length > 12000 ||
        !B64URL_RE.test(ct) || !B64URL_RE.test(iv)
      ) {
        return jsonResponse(request, { error: 'Encrypted payload (ct, iv) required' }, 400);
      }

      let id = generateShortId(6);
      if (await env.BOIBIBLE_SHARES.get(id)) {
        id = generateShortId(7);
      }

      await env.BOIBIBLE_SHARES.put(id, JSON.stringify({ ct, iv }), {
        expirationTtl: TTL_SECONDS
      });

      console.log(JSON.stringify({ event: 'e2e_share_created', id }));
      return jsonResponse(request, { id }, 201);
    }

    const match = url.pathname.match(/^\/share\/([a-z0-9]{4,12})$/);
    if (request.method === 'GET' && match) {
      const id = match[1];
      const raw = await env.BOIBIBLE_SHARES.get(id);
      if (!raw) {
        return jsonResponse(request, { error: 'Shared item not found or expired' }, 404);
      }
      return new Response(raw, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          ...corsHeaders(request)
        }
      });
    }

    return jsonResponse(request, { error: 'Not found' }, 404);
  }
};
