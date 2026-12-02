const ALLOWED_ORIGINS = new Set([
  'https://omegapig-clay.github.io',
  'http://localhost:8123',
  'http://127.0.0.1:8123'
]);

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days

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
      return jsonResponse(request, { ok: true, service: 'boibible-share' });
    }

    if (request.method === 'POST' && url.pathname === '/share') {
      let payload;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse(request, { error: 'Invalid JSON' }, 400);
      }

      const kind = payload.kind === 'micro' ? 'micro' : 'prayer';
      const title = typeof payload.title === 'string' ? payload.title.trim().slice(0, 120) : '';
      const tag = typeof payload.tag === 'string' ? payload.tag.trim().slice(0, 40) : '';
      const assignedBy = typeof payload.assignedBy === 'string' ? payload.assignedBy.trim().slice(0, 60) : '';
      const body = typeof payload.body === 'string' ? payload.body.trim().slice(0, 5000) : '';
      const targetReps = Math.max(1, Math.min(99, Number(payload.targetReps) || 5));

      if (!body || (kind === 'prayer' && !title)) {
        return jsonResponse(request, { error: 'Missing required fields' }, 400);
      }

      let id = generateShortId(6);
      // Avoid accidental collision
      if (await env.BOIBIBLE_SHARES.get(id)) {
        id = generateShortId(7);
      }

      const record = {
        kind,
        title,
        tag,
        assignedBy,
        body,
        targetReps,
        createdAt: Date.now()
      };

      await env.BOIBIBLE_SHARES.put(id, JSON.stringify(record), {
        expirationTtl: TTL_SECONDS
      });

      console.log(JSON.stringify({ event: 'share_created', id, kind }));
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
