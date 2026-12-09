const ALLOWED_ORIGINS = new Set([
  'https://omegapig-clay.github.io',
  'http://localhost:8123',
  'http://127.0.0.1:8123',
  'http://localhost:8787',
  'http://127.0.0.1:8787'
]);

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const TTL_SECONDS = 60 * 60 * 24 * 10; // 10 days auto-expiry for shares
const CHANNEL_META_TTL = 60 * 60 * 24 * 30; // 30 days rolling TTL
const CHANNEL_DATA_TTL = 60 * 60 * 24 * 7; // 7 days auto-expiry for status & inbox
const SYNC_TTL = 60 * 60 * 24 * 60; // 60 days rolling TTL for personal device sync
const FLOCK_META_TTL = 60 * 60 * 24 * 30; // 30 days rolling TTL for Flock room metadata
const FLOCK_POSTS_TTL = 60 * 60 * 24 * 14; // 14 days rolling TTL for Flock posts
const MAX_FLOCK_POSTS = 40;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 60; // 60 days
const LINK_REQ_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const USERNAME_RE = /^[A-Za-z0-9_-]{3,24}$/;
const INVITE_TTL = 60 * 15; // 15 minutes one-time invite
const META_REFRESH_INTERVAL_MS = 1000 * 60 * 60 * 24 * 7; // Refresh rolling meta TTL at most once every 7 days
const MAX_INBOX_ITEMS = 20;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : 'https://omegapig-clay.github.io';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Channel-Token, X-Author-Hash, Authorization',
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

function generateToken(byteLength = 24) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(str) {
  const data = new TextEncoder().encode(String(str));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function validateCipherPayload(payload, maxCtLen = 12000) {
  const ct = typeof payload?.ct === 'string' ? payload.ct : '';
  const iv = typeof payload?.iv === 'string' ? payload.iv : '';
  if (
    !ct || !iv ||
    iv.length < 12 || iv.length > 32 ||
    ct.length < 16 || ct.length > maxCtLen ||
    !B64URL_RE.test(ct) || !B64URL_RE.test(iv)
  ) {
    return null;
  }
  return { ct, iv };
}

async function getChannelMeta(env, channelId) {
  const raw = await env.BOIBIBLE_SHARES.get(`ch:${channelId}:meta`);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function refreshMetaIfStale(env, key, meta, ttlSeconds) {
  if (!meta) return;
  const lastRefreshed = Number(meta.refreshedAt || meta.createdAt || 0);
  const now = Date.now();
  if (now - lastRefreshed < META_REFRESH_INTERVAL_MS) return;
  const updated = { ...meta, refreshedAt: now };
  await env.BOIBIBLE_SHARES.put(key, JSON.stringify(updated), {
    expirationTtl: ttlSeconds
  });
}

async function verifyToken(request, expectedHash) {
  const token = request.headers.get('X-Channel-Token') || '';
  if (!token || token.length < 16 || token.length > 128) return false;
  const hash = await sha256Hex(token);
  return hash === expectedHash;
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (err) {
      const msg = String(err?.message || err || 'Internal error');
      const isQuota = /limit|429|quota/i.test(msg);
      console.error(JSON.stringify({ event: 'worker_error', msg }));
      return jsonResponse(
        request,
        { error: isQuota ? 'Daily free sync limit reached — resets at 00:00 UTC.' : 'Server error', detail: msg.slice(0, 160) },
        isQuota ? 429 : 500
      );
    }
  }
};

async function handleRequest(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    if (request.method === 'GET' && url.pathname === '/') {
      return jsonResponse(request, {
        ok: true,
        service: 'boibible-share',
        mode: 'e2e-encrypted',
        ttlDays: 10,
        channels: true,
        sync: true,
        flock: true
      });
    }

    // --- Existing One-Off E2E Share Endpoints ---
    if (request.method === 'POST' && url.pathname === '/share') {
      let payload;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse(request, { error: 'Invalid JSON' }, 400);
      }

      const valid = validateCipherPayload(payload, 12000);
      if (!valid) {
        return jsonResponse(request, { error: 'Encrypted payload (ct, iv) required' }, 400);
      }

      let id = generateShortId(6);
      if (await env.BOIBIBLE_SHARES.get(id)) {
        id = generateShortId(7);
      }

      await env.BOIBIBLE_SHARES.put(id, JSON.stringify(valid), {
        expirationTtl: TTL_SECONDS
      });

      console.log(JSON.stringify({ event: 'e2e_share_created', id }));
      return jsonResponse(request, { id }, 201);
    }

    const shareMatch = url.pathname.match(/^\/share\/([a-z0-9]{4,12})$/);
    if (request.method === 'GET' && shareMatch) {
      const id = shareMatch[1];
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

    // --- Zero-Knowledge Pastor Link Channel Endpoints ---
    if (request.method === 'POST' && url.pathname === '/channel') {
      let body = {};
      try {
        body = await request.json();
      } catch {}
      const creatorRole = body?.role === 'pastor' ? 'pastor' : 'acolyte';
      const metaEnc = body?.metaEnc ? validateCipherPayload(body.metaEnc, 2048) : null;

      const channelId = generateShortId(10);
      const ownerToken = generateToken(24);
      const pastorToken = generateToken(24);
      let shortCode = generateShortId(6);
      if (await env.BOIBIBLE_SHARES.get(`inv:${shortCode}`)) {
        shortCode = generateShortId(7);
      }

      const [ownerHash, pastorHash] = await Promise.all([
        sha256Hex(ownerToken),
        sha256Hex(pastorToken)
      ]);

      const meta = { ownerHash, pastorHash, createdAt: Date.now() };
      const invite = creatorRole === 'pastor'
        ? { channelId, ownerToken, inviteRole: 'acolyte', metaEnc }
        : { channelId, pastorToken, inviteRole: 'pastor', metaEnc };

      await Promise.all([
        env.BOIBIBLE_SHARES.put(`ch:${channelId}:meta`, JSON.stringify(meta), {
          expirationTtl: CHANNEL_META_TTL
        }),
        env.BOIBIBLE_SHARES.put(`inv:${shortCode}`, JSON.stringify(invite), {
          expirationTtl: INVITE_TTL
        })
      ]);

      console.log(JSON.stringify({ event: 'channel_created', channelId, creatorRole }));
      const payload = creatorRole === 'pastor'
        ? { channelId, pastorToken, shortCode, inviteCode: shortCode, expiresInSeconds: INVITE_TTL }
        : { channelId, ownerToken, shortCode, inviteCode: shortCode, expiresInSeconds: INVITE_TTL };
      return jsonResponse(
        request,
        payload,
        201,
        { 'Cache-Control': 'no-store' }
      );
    }

    // Peek short one-time invite (does not burn or expose token)
    const peekInviteMatch = url.pathname.match(/^\/invite\/([a-z0-9]{5,12})$/);
    if (request.method === 'GET' && peekInviteMatch) {
      const shortCode = peekInviteMatch[1];
      const rawInvite = await env.BOIBIBLE_SHARES.get(`inv:${shortCode}`);
      if (!rawInvite) {
        return jsonResponse(request, { error: 'Invite link expired or already used' }, 404);
      }
      let invite;
      try {
        invite = JSON.parse(rawInvite);
      } catch {
        return jsonResponse(request, { error: 'Invalid invite record' }, 500);
      }
      return jsonResponse(
        request,
        { inviteRole: invite.inviteRole || 'pastor', metaEnc: invite.metaEnc || null },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    // Claim & burn short one-time invite
    const claimShortMatch = url.pathname.match(/^\/invite\/([a-z0-9]{5,12})\/claim$/);
    if (request.method === 'POST' && claimShortMatch) {
      const shortCode = claimShortMatch[1];
      const rawInvite = await env.BOIBIBLE_SHARES.get(`inv:${shortCode}`);
      if (!rawInvite) {
        return jsonResponse(request, { error: 'Invite link expired or already used' }, 404);
      }
      let invite;
      try {
        invite = JSON.parse(rawInvite);
      } catch {
        return jsonResponse(request, { error: 'Invalid invite record' }, 500);
      }

      // Immediately burn the invite so it can never be reused
      await env.BOIBIBLE_SHARES.delete(`inv:${shortCode}`);

      console.log(JSON.stringify({ event: 'channel_claimed', channelId: invite.channelId, role: invite.inviteRole || 'pastor' }));
      const claimPayload = invite.ownerToken
        ? { channelId: invite.channelId, ownerToken: invite.ownerToken, role: 'acolyte' }
        : { channelId: invite.channelId, pastorToken: invite.pastorToken, role: 'pastor' };
      return jsonResponse(
        request,
        claimPayload,
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    // Claim one-time 15-minute invite
    const claimMatch = url.pathname.match(/^\/channel\/([a-z0-9]{6,16})\/claim$/);
    if (request.method === 'POST' && claimMatch) {
      const channelId = claimMatch[1];
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse(request, { error: 'Invalid JSON' }, 400);
      }

      const inviteCode = typeof body?.inviteCode === 'string' ? body.inviteCode : '';
      if (!inviteCode) {
        return jsonResponse(request, { error: 'Invite code required' }, 400);
      }

      const rawInvite = await env.BOIBIBLE_SHARES.get(`ch:${channelId}:invite`);
      if (!rawInvite) {
        return jsonResponse(request, { error: 'Invite link expired or already used' }, 404);
      }

      let invite;
      try {
        invite = JSON.parse(rawInvite);
      } catch {
        return jsonResponse(request, { error: 'Invalid invite record' }, 500);
      }

      const providedHash = await sha256Hex(inviteCode);
      if (providedHash !== invite.inviteHash) {
        return jsonResponse(request, { error: 'Invalid invite code' }, 403);
      }

      // Immediately burn the invite so it can never be reused
      await env.BOIBIBLE_SHARES.delete(`ch:${channelId}:invite`);

      console.log(JSON.stringify({ event: 'channel_claimed', channelId, role: invite.inviteRole || 'pastor' }));
      const claimPayload = invite.ownerToken
        ? { ownerToken: invite.ownerToken, role: 'acolyte' }
        : { pastorToken: invite.pastorToken, role: 'pastor' };
      return jsonResponse(
        request,
        claimPayload,
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    // Status PUT (owner only) / GET (pastor or owner)
    const statusMatch = url.pathname.match(/^\/channel\/([a-z0-9]{6,16})\/status$/);
    if (statusMatch) {
      const channelId = statusMatch[1];
      const meta = await getChannelMeta(env, channelId);
      if (!meta) {
        return jsonResponse(request, { error: 'Channel not found or disconnected' }, 404);
      }

      if (request.method === 'PUT') {
        if (!(await verifyToken(request, meta.ownerHash))) {
          return jsonResponse(request, { error: 'Unauthorized' }, 403);
        }
        let payload;
        try {
          payload = await request.json();
        } catch {
          return jsonResponse(request, { error: 'Invalid JSON' }, 400);
        }
        const valid = validateCipherPayload(payload, 120000);
        if (!valid) {
          return jsonResponse(request, { error: 'Encrypted payload (ct, iv) required' }, 400);
        }

        const record = { ...valid, updatedAt: Date.now() };
        await Promise.all([
          env.BOIBIBLE_SHARES.put(`ch:${channelId}:status`, JSON.stringify(record), {
            expirationTtl: CHANNEL_DATA_TTL
          }),
          refreshMetaIfStale(env, `ch:${channelId}:meta`, meta, CHANNEL_META_TTL)
        ]);
        return jsonResponse(
          request,
          { ok: true, updatedAt: record.updatedAt },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (request.method === 'GET') {
        const isPastor = await verifyToken(request, meta.pastorHash);
        const isOwner = !isPastor && (await verifyToken(request, meta.ownerHash));
        if (!isPastor && !isOwner) {
          return jsonResponse(request, { error: 'Unauthorized' }, 403);
        }

        const rawStatus = await env.BOIBIBLE_SHARES.get(`ch:${channelId}:status`);
        if (!rawStatus) {
          return jsonResponse(request, { empty: true }, 200, { 'Cache-Control': 'no-store' });
        }
        return new Response(rawStatus, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...corsHeaders(request)
          }
        });
      }
    }

    // Inbox POST (pastor only) / GET (owner only)
    const inboxMatch = url.pathname.match(/^\/channel\/([a-z0-9]{6,16})\/inbox$/);
    if (inboxMatch) {
      const channelId = inboxMatch[1];
      const meta = await getChannelMeta(env, channelId);
      if (!meta) {
        return jsonResponse(request, { error: 'Channel not found or disconnected' }, 404);
      }

      if (request.method === 'POST') {
        if (!(await verifyToken(request, meta.pastorHash))) {
          return jsonResponse(request, { error: 'Unauthorized' }, 403);
        }
        let payload;
        try {
          payload = await request.json();
        } catch {
          return jsonResponse(request, { error: 'Invalid JSON' }, 400);
        }
        const valid = validateCipherPayload(payload, 16000);
        if (!valid) {
          return jsonResponse(request, { error: 'Encrypted payload (ct, iv) required' }, 400);
        }

        const rawInbox = await env.BOIBIBLE_SHARES.get(`ch:${channelId}:inbox`);
        let items = [];
        if (rawInbox) {
          try {
            const parsed = JSON.parse(rawInbox);
            if (Array.isArray(parsed)) items = parsed;
          } catch {}
        }

        const item = {
          id: generateShortId(8),
          ct: valid.ct,
          iv: valid.iv,
          createdAt: Date.now()
        };
        items.push(item);
        if (items.length > MAX_INBOX_ITEMS) {
          items = items.slice(-MAX_INBOX_ITEMS);
        }

        await Promise.all([
          env.BOIBIBLE_SHARES.put(`ch:${channelId}:inbox`, JSON.stringify(items), {
            expirationTtl: CHANNEL_DATA_TTL
          }),
          refreshMetaIfStale(env, `ch:${channelId}:meta`, meta, CHANNEL_META_TTL)
        ]);

        return jsonResponse(request, { id: item.id }, 201, { 'Cache-Control': 'no-store' });
      }

      if (request.method === 'GET') {
        if (!(await verifyToken(request, meta.ownerHash))) {
          return jsonResponse(request, { error: 'Unauthorized' }, 403);
        }
        const rawInbox = await env.BOIBIBLE_SHARES.get(`ch:${channelId}:inbox`);
        let items = [];
        if (rawInbox) {
          try {
            const parsed = JSON.parse(rawInbox);
            if (Array.isArray(parsed)) items = parsed;
          } catch {}
        }
        return jsonResponse(request, { items }, 200, { 'Cache-Control': 'no-store' });
      }
    }

    // Inbox item DELETE (owner only — clears accepted/declined item)
    const inboxItemMatch = url.pathname.match(/^\/channel\/([a-z0-9]{6,16})\/inbox\/([a-z0-9]{4,16})$/);
    if (request.method === 'DELETE' && inboxItemMatch) {
      const channelId = inboxItemMatch[1];
      const itemId = inboxItemMatch[2];
      const meta = await getChannelMeta(env, channelId);
      if (!meta) {
        return jsonResponse(request, { error: 'Channel not found or disconnected' }, 404);
      }
      if (!(await verifyToken(request, meta.ownerHash))) {
        return jsonResponse(request, { error: 'Unauthorized' }, 403);
      }

      const rawInbox = await env.BOIBIBLE_SHARES.get(`ch:${channelId}:inbox`);
      let items = [];
      if (rawInbox) {
        try {
          const parsed = JSON.parse(rawInbox);
          if (Array.isArray(parsed)) items = parsed;
        } catch {}
      }
      const next = items.filter((i) => i.id !== itemId);
      if (next.length === 0) {
        await env.BOIBIBLE_SHARES.delete(`ch:${channelId}:inbox`);
      } else {
        await env.BOIBIBLE_SHARES.put(`ch:${channelId}:inbox`, JSON.stringify(next), {
          expirationTtl: CHANNEL_DATA_TTL
        });
      }
      return jsonResponse(request, { ok: true }, 200, { 'Cache-Control': 'no-store' });
    }

    // Channel DELETE (owner only — instant wipe)
    const channelMatch = url.pathname.match(/^\/channel\/([a-z0-9]{6,16})$/);
    if (request.method === 'DELETE' && channelMatch) {
      const channelId = channelMatch[1];
      const meta = await getChannelMeta(env, channelId);
      if (!meta) {
        return jsonResponse(request, { ok: true, alreadyGone: true }, 200, { 'Cache-Control': 'no-store' });
      }
      if (!(await verifyToken(request, meta.ownerHash))) {
        return jsonResponse(request, { error: 'Unauthorized' }, 403);
      }

      await Promise.all([
        env.BOIBIBLE_SHARES.delete(`ch:${channelId}:meta`),
        env.BOIBIBLE_SHARES.delete(`ch:${channelId}:invite`),
        env.BOIBIBLE_SHARES.delete(`ch:${channelId}:status`),
        env.BOIBIBLE_SHARES.delete(`ch:${channelId}:inbox`)
      ]);

      console.log(JSON.stringify({ event: 'channel_deleted', channelId }));
      return jsonResponse(request, { ok: true }, 200, { 'Cache-Control': 'no-store' });
    }

    // --- Zero-Knowledge Personal Device Sync Endpoints (Phone <-> Laptop) ---
    if (request.method === 'POST' && url.pathname === '/sync') {
      const syncId = generateShortId(12);
      const syncToken = generateToken(24);
      const tokenHash = await sha256Hex(syncToken);

      await env.BOIBIBLE_SHARES.put(
        `sync:${syncId}:meta`,
        JSON.stringify({ tokenHash, createdAt: Date.now() }),
        { expirationTtl: SYNC_TTL }
      );

      console.log(JSON.stringify({ event: 'sync_vault_created', syncId }));
      return jsonResponse(
        request,
        { syncId, syncToken },
        201,
        { 'Cache-Control': 'no-store' }
      );
    }

    const syncMatch = url.pathname.match(/^\/sync\/([a-z0-9]{8,18})$/);
    if (syncMatch) {
      const syncId = syncMatch[1];
      const rawMeta = await env.BOIBIBLE_SHARES.get(`sync:${syncId}:meta`);
      let meta = null;
      if (rawMeta) {
        try { meta = JSON.parse(rawMeta); } catch {}
      }

      if (!meta) {
        if (request.method === 'DELETE') {
          return jsonResponse(request, { ok: true, alreadyGone: true }, 200, { 'Cache-Control': 'no-store' });
        }
        return jsonResponse(request, { error: 'Sync vault not found' }, 404);
      }

      if (!(await verifyToken(request, meta.tokenHash))) {
        return jsonResponse(request, { error: 'Unauthorized' }, 403);
      }

      if (request.method === 'PUT') {
        let payload;
        try {
          payload = await request.json();
        } catch {
          return jsonResponse(request, { error: 'Invalid JSON' }, 400);
        }
        const valid = validateCipherPayload(payload, 180000);
        if (!valid) {
          return jsonResponse(request, { error: 'Encrypted payload (ct, iv) required' }, 400);
        }
        const record = { ...valid, updatedAt: Date.now() };
        await Promise.all([
          env.BOIBIBLE_SHARES.put(`sync:${syncId}:data`, JSON.stringify(record), { expirationTtl: SYNC_TTL }),
          refreshMetaIfStale(env, `sync:${syncId}:meta`, meta, SYNC_TTL)
        ]);
        return jsonResponse(request, { ok: true, updatedAt: record.updatedAt }, 200, { 'Cache-Control': 'no-store' });
      }

      if (request.method === 'GET') {
        const rawData = await env.BOIBIBLE_SHARES.get(`sync:${syncId}:data`);
        if (!rawData) {
          return jsonResponse(request, { empty: true }, 200, { 'Cache-Control': 'no-store' });
        }
        return new Response(rawData, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...corsHeaders(request)
          }
        });
      }

      if (request.method === 'DELETE') {
        await Promise.all([
          env.BOIBIBLE_SHARES.delete(`sync:${syncId}:meta`),
          env.BOIBIBLE_SHARES.delete(`sync:${syncId}:data`)
        ]);
        console.log(JSON.stringify({ event: 'sync_vault_deleted', syncId }));
        return jsonResponse(request, { ok: true }, 200, { 'Cache-Control': 'no-store' });
      }
    }

    // --- Zero-Knowledge Encrypted Flock Community Room Endpoints ---
    if (request.method === 'POST' && url.pathname === '/flock') {
      const flockId = generateShortId(10);
      const pastorToken = generateToken(24);
      const memberToken = generateToken(24);
      const [pastorHash, memberHash] = await Promise.all([
        sha256Hex(pastorToken),
        sha256Hex(memberToken)
      ]);
      const meta = { pastorHash, memberHash, createdAt: Date.now() };
      await env.BOIBIBLE_SHARES.put(`flock:${flockId}:meta`, JSON.stringify(meta), {
        expirationTtl: FLOCK_META_TTL
      });
      console.log(JSON.stringify({ event: 'flock_room_created', flockId }));
      return jsonResponse(
        request,
        { flockId, pastorToken, memberToken },
        201,
        { 'Cache-Control': 'no-store' }
      );
    }

    const flockPostsMatch = url.pathname.match(/^\/flock\/([a-z0-9]{6,16})\/posts$/);
    if (flockPostsMatch) {
      const flockId = flockPostsMatch[1];
      const rawMeta = await env.BOIBIBLE_SHARES.get(`flock:${flockId}:meta`);
      if (!rawMeta) {
        return jsonResponse(request, { error: 'Flock board not found' }, 404);
      }
      let meta;
      try { meta = JSON.parse(rawMeta); } catch {
        return jsonResponse(request, { error: 'Invalid flock metadata' }, 500);
      }

      const isPastor = await verifyToken(request, meta.pastorHash);
      const isMember = !isPastor && (await verifyToken(request, meta.memberHash));
      if (!isPastor && !isMember) {
        return jsonResponse(request, { error: 'Unauthorized' }, 403);
      }

      const rawPosts = await env.BOIBIBLE_SHARES.get(`flock:${flockId}:posts`);
      let posts = [];
      if (rawPosts) {
        try {
          const parsed = JSON.parse(rawPosts);
          if (Array.isArray(parsed)) posts = parsed;
        } catch {}
      }

      if (request.method === 'GET') {
        const voterParam = (url.searchParams.get('v') || '').trim();
        const voterHash = voterParam ? await sha256Hex(voterParam) : '';
        const out = posts.map((p) => {
          const amens = Array.isArray(p.amenHashes) ? p.amenHashes : [];
          return {
            id: p.id,
            ct: p.ct,
            iv: p.iv,
            createdAt: p.createdAt,
            amenCount: amens.length,
            amened: voterHash ? amens.includes(voterHash) : false
          };
        });
        return jsonResponse(request, { posts: out }, 200, { 'Cache-Control': 'no-store' });
      }

      if (request.method === 'POST') {
        let payload;
        try {
          payload = await request.json();
        } catch {
          return jsonResponse(request, { error: 'Invalid JSON' }, 400);
        }
        const valid = validateCipherPayload(payload, 12000);
        if (!valid) {
          return jsonResponse(request, { error: 'Encrypted payload (ct, iv) required' }, 400);
        }
        const requestedId = typeof payload.postId === 'string'
          ? payload.postId.replace(/[^a-z0-9_-]/gi, '').slice(0, 32)
          : '';
        const authorHash = typeof payload.authorHash === 'string'
          ? payload.authorHash.replace(/[^a-f0-9]/gi, '').slice(0, 64)
          : '';

        const now = Date.now();
        let postId = requestedId || generateShortId(10);
        const existingIdx = requestedId ? posts.findIndex((p) => p.id === requestedId) : -1;
        if (existingIdx !== -1) {
          const existing = posts[existingIdx];
          const canReplace = isPastor || (authorHash && existing.authorHash && existing.authorHash === authorHash);
          if (!canReplace) {
            return jsonResponse(request, { error: 'Forbidden' }, 403);
          }
          posts[existingIdx] = {
            ...existing,
            ct: valid.ct,
            iv: valid.iv,
            updatedAt: now
          };
        } else {
          posts.push({
            id: postId,
            ct: valid.ct,
            iv: valid.iv,
            authorHash: authorHash || null,
            amenHashes: [],
            createdAt: now
          });
          if (posts.length > MAX_FLOCK_POSTS) {
            posts = posts.slice(-MAX_FLOCK_POSTS);
          }
        }

        await Promise.all([
          env.BOIBIBLE_SHARES.put(`flock:${flockId}:posts`, JSON.stringify(posts), {
            expirationTtl: FLOCK_POSTS_TTL
          }),
          refreshMetaIfStale(env, `flock:${flockId}:meta`, meta, FLOCK_META_TTL)
        ]);
        return jsonResponse(request, { id: postId, createdAt: now }, 201, { 'Cache-Control': 'no-store' });
      }
    }

    const flockAmenMatch = url.pathname.match(/^\/flock\/([a-z0-9]{6,16})\/posts\/([a-z0-9_-]{4,32})\/amen$/);
    if (request.method === 'POST' && flockAmenMatch) {
      const flockId = flockAmenMatch[1];
      const postId = flockAmenMatch[2];
      const rawMeta = await env.BOIBIBLE_SHARES.get(`flock:${flockId}:meta`);
      if (!rawMeta) return jsonResponse(request, { error: 'Flock board not found' }, 404);
      let meta;
      try { meta = JSON.parse(rawMeta); } catch {
        return jsonResponse(request, { error: 'Invalid flock metadata' }, 500);
      }
      const isPastor = await verifyToken(request, meta.pastorHash);
      const isMember = !isPastor && (await verifyToken(request, meta.memberHash));
      if (!isPastor && !isMember) return jsonResponse(request, { error: 'Unauthorized' }, 403);

      let body;
      try { body = await request.json(); } catch {
        return jsonResponse(request, { error: 'Invalid JSON' }, 400);
      }
      const voterId = typeof body?.voterId === 'string' ? body.voterId.trim() : '';
      if (!voterId || voterId.length < 6 || voterId.length > 80) {
        return jsonResponse(request, { error: 'voterId required' }, 400);
      }
      const voterHash = await sha256Hex(voterId);

      const rawPosts = await env.BOIBIBLE_SHARES.get(`flock:${flockId}:posts`);
      let posts = [];
      if (rawPosts) {
        try {
          const parsed = JSON.parse(rawPosts);
          if (Array.isArray(parsed)) posts = parsed;
        } catch {}
      }
      const target = posts.find((p) => p.id === postId);
      if (!target) return jsonResponse(request, { error: 'Post not found' }, 404);
      if (!Array.isArray(target.amenHashes)) target.amenHashes = [];
      const idx = target.amenHashes.indexOf(voterHash);
      let amened;
      if (idx === -1) {
        target.amenHashes.push(voterHash);
        amened = true;
      } else {
        target.amenHashes.splice(idx, 1);
        amened = false;
      }
      await env.BOIBIBLE_SHARES.put(`flock:${flockId}:posts`, JSON.stringify(posts), {
        expirationTtl: FLOCK_POSTS_TTL
      });
      return jsonResponse(
        request,
        { ok: true, amenCount: target.amenHashes.length, amened },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    const flockPostItemMatch = url.pathname.match(/^\/flock\/([a-z0-9]{6,16})\/posts\/([a-z0-9_-]{4,32})$/);
    if (request.method === 'DELETE' && flockPostItemMatch) {
      const flockId = flockPostItemMatch[1];
      const postId = flockPostItemMatch[2];
      const rawMeta = await env.BOIBIBLE_SHARES.get(`flock:${flockId}:meta`);
      if (!rawMeta) return jsonResponse(request, { error: 'Flock board not found' }, 404);
      let meta;
      try { meta = JSON.parse(rawMeta); } catch {
        return jsonResponse(request, { error: 'Invalid flock metadata' }, 500);
      }
      const isPastor = await verifyToken(request, meta.pastorHash);
      const isMember = !isPastor && (await verifyToken(request, meta.memberHash));
      if (!isPastor && !isMember) return jsonResponse(request, { error: 'Unauthorized' }, 403);

      const rawPosts = await env.BOIBIBLE_SHARES.get(`flock:${flockId}:posts`);
      let posts = [];
      if (rawPosts) {
        try {
          const parsed = JSON.parse(rawPosts);
          if (Array.isArray(parsed)) posts = parsed;
        } catch {}
      }
      const target = posts.find((p) => p.id === postId);
      if (!target) return jsonResponse(request, { ok: true, alreadyGone: true }, 200, { 'Cache-Control': 'no-store' });

      const authorHash = (request.headers.get('X-Author-Hash') || '').trim();
      if (!isPastor && (!authorHash || target.authorHash !== authorHash)) {
        return jsonResponse(request, { error: 'Unauthorized' }, 403);
      }

      const next = posts.filter((p) => p.id !== postId);
      await env.BOIBIBLE_SHARES.put(`flock:${flockId}:posts`, JSON.stringify(next), {
        expirationTtl: FLOCK_POSTS_TTL
      });
      return jsonResponse(request, { ok: true }, 200, { 'Cache-Control': 'no-store' });
    }

    const flockRoomMatch = url.pathname.match(/^\/flock\/([a-z0-9]{6,16})$/);
    if (request.method === 'DELETE' && flockRoomMatch) {
      const flockId = flockRoomMatch[1];
      const rawMeta = await env.BOIBIBLE_SHARES.get(`flock:${flockId}:meta`);
      if (!rawMeta) return jsonResponse(request, { ok: true, alreadyGone: true }, 200, { 'Cache-Control': 'no-store' });
      let meta;
      try { meta = JSON.parse(rawMeta); } catch {
        return jsonResponse(request, { error: 'Invalid flock metadata' }, 500);
      }
      if (!(await verifyToken(request, meta.pastorHash))) {
        return jsonResponse(request, { error: 'Unauthorized' }, 403);
      }
      await Promise.all([
        env.BOIBIBLE_SHARES.delete(`flock:${flockId}:meta`),
        env.BOIBIBLE_SHARES.delete(`flock:${flockId}:posts`)
      ]);
      return jsonResponse(request, { ok: true }, 200, { 'Cache-Control': 'no-store' });
    }

    // --- Devote v4.0: Zero-Knowledge Accounts, D1 Vaults & Direct @username Link Requests ---
    async function authSession() {
      if (!env.DEVOTE_DB) return null;
      const auth = request.headers.get('Authorization') || '';
      if (!auth.startsWith('Bearer ')) return null;
      const token = auth.slice(7).trim();
      if (!token || token.length < 16 || token.length > 128) return null;
      const tokenHash = await sha256Hex(token);
      const row = await env.DEVOTE_DB.prepare(
        `SELECT s.username_lower, u.username_display, s.expires_at
         FROM sessions s JOIN users u ON s.username_lower = u.username_lower
         WHERE s.token_hash = ?`
      ).bind(tokenHash).first();
      if (!row || Number(row.expires_at) < Date.now()) return null;
      return { usernameLower: row.username_lower, usernameDisplay: row.username_display, tokenHash };
    }

    async function createSession(usernameLower) {
      const sessionToken = generateToken(32);
      const tokenHash = await sha256Hex(sessionToken);
      const expiresAt = Date.now() + SESSION_TTL_MS;
      await env.DEVOTE_DB.prepare(
        `INSERT INTO sessions (token_hash, username_lower, expires_at) VALUES (?, ?, ?)`
      ).bind(tokenHash, usernameLower, expiresAt).run();
      return sessionToken;
    }

    if (request.method === 'POST' && url.pathname === '/auth/check') {
      if (!env.DEVOTE_DB) return jsonResponse(request, { error: 'Accounts unavailable' }, 503);
      let body;
      try { body = await request.json(); } catch { return jsonResponse(request, { error: 'Invalid JSON' }, 400); }
      const raw = String(body?.username || '').trim().replace(/^@+/, '');
      if (!USERNAME_RE.test(raw)) {
        return jsonResponse(request, { available: false, invalid: true, error: 'Use 3–24 letters, numbers, _ or -' }, 200);
      }
      const lower = raw.toLowerCase();
      const user = await env.DEVOTE_DB.prepare(
        `SELECT username_display, auth_salt, sec_question FROM users WHERE username_lower = ?`
      ).bind(lower).first();
      if (!user) {
        return jsonResponse(request, { available: true }, 200, { 'Cache-Control': 'no-store' });
      }
      return jsonResponse(
        request,
        {
          available: false,
          username: user.username_display,
          authSalt: user.auth_salt,
          hasSecQuestion: Boolean(user.sec_question),
          secQuestion: user.sec_question || ''
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (request.method === 'POST' && url.pathname === '/auth/register') {
      if (!env.DEVOTE_DB) return jsonResponse(request, { error: 'Accounts unavailable' }, 503);
      let body;
      try { body = await request.json(); } catch { return jsonResponse(request, { error: 'Invalid JSON' }, 400); }
      const display = String(body?.username || '').trim().replace(/^@+/, '');
      if (!USERNAME_RE.test(display)) {
        return jsonResponse(request, { error: 'Username must be 3–24 letters, numbers, _ or -.' }, 400);
      }
      const lower = display.toLowerCase();
      const authSalt = String(body?.authSalt || '').trim();
      const authProof = String(body?.authProof || '').trim();
      const recoveryProof = String(body?.recoveryProof || '').trim();
      const wrappedKeyPw = validateCipherPayload(body?.wrappedKeyPw, 1024);
      const wrappedKeyRec = validateCipherPayload(body?.wrappedKeyRec, 1024);
      if (!authSalt || authSalt.length < 16 || !authProof || authProof.length < 20 || !recoveryProof || recoveryProof.length < 20 || !wrappedKeyPw || !wrappedKeyRec) {
        return jsonResponse(request, { error: 'Incomplete registration payload' }, 400);
      }

      const secQuestion = typeof body?.secQuestion === 'string' ? body.secQuestion.trim().slice(0, 140) : '';
      const secProof = typeof body?.secProof === 'string' ? body.secProof.trim() : '';
      const wrappedKeySec = body?.wrappedKeySec ? validateCipherPayload(body.wrappedKeySec, 1024) : null;

      const existing = await env.DEVOTE_DB.prepare(`SELECT 1 FROM users WHERE username_lower = ?`).bind(lower).first();
      if (existing) {
        return jsonResponse(request, { error: 'That username is already taken.' }, 409);
      }

      const [authHash, recoveryHash, secHash] = await Promise.all([
        sha256Hex(authProof),
        sha256Hex(recoveryProof),
        secQuestion && secProof && wrappedKeySec ? sha256Hex(secProof) : Promise.resolve(null)
      ]);

      await env.DEVOTE_DB.prepare(
        `INSERT INTO users (username_lower, username_display, auth_salt, auth_hash, recovery_hash, wrapped_key_pw, wrapped_key_rec, sec_question, sec_hash, wrapped_key_sec, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        lower,
        display,
        authSalt,
        authHash,
        recoveryHash,
        JSON.stringify(wrappedKeyPw),
        JSON.stringify(wrappedKeyRec),
        secHash ? secQuestion : null,
        secHash,
        secHash ? JSON.stringify(wrappedKeySec) : null,
        Date.now()
      ).run();

      const sessionToken = await createSession(lower);
      console.log(JSON.stringify({ event: 'user_registered', user: lower }));
      return jsonResponse(
        request,
        { ok: true, username: display, sessionToken },
        201,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (request.method === 'POST' && url.pathname === '/auth/login') {
      if (!env.DEVOTE_DB) return jsonResponse(request, { error: 'Accounts unavailable' }, 503);
      let body;
      try { body = await request.json(); } catch { return jsonResponse(request, { error: 'Invalid JSON' }, 400); }
      const lower = String(body?.username || '').trim().replace(/^@+/, '').toLowerCase();
      const authProof = String(body?.authProof || '').trim();
      if (!lower || !authProof) {
        return jsonResponse(request, { error: 'Username and password required' }, 400);
      }
      const user = await env.DEVOTE_DB.prepare(
        `SELECT username_lower, username_display, auth_hash, wrapped_key_pw, sec_question FROM users WHERE username_lower = ?`
      ).bind(lower).first();
      if (!user) return jsonResponse(request, { error: 'Invalid username or password.' }, 401);

      const providedHash = await sha256Hex(authProof);
      if (providedHash !== user.auth_hash) {
        return jsonResponse(request, { error: 'Invalid username or password.' }, 401);
      }

      const sessionToken = await createSession(lower);
      const vault = await env.DEVOTE_DB.prepare(
        `SELECT ct, iv, updated_at FROM vaults WHERE username_lower = ?`
      ).bind(lower).first();

      return jsonResponse(
        request,
        {
          ok: true,
          username: user.username_display,
          sessionToken,
          wrappedKeyPw: JSON.parse(user.wrapped_key_pw),
          hasSecQuestion: Boolean(user.sec_question),
          secQuestion: user.sec_question || '',
          vault: vault ? { ct: vault.ct, iv: vault.iv, updatedAt: vault.updated_at } : null
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (request.method === 'POST' && url.pathname === '/auth/recover') {
      if (!env.DEVOTE_DB) return jsonResponse(request, { error: 'Accounts unavailable' }, 503);
      let body;
      try { body = await request.json(); } catch { return jsonResponse(request, { error: 'Invalid JSON' }, 400); }
      const lower = String(body?.username || '').trim().replace(/^@+/, '').toLowerCase();
      const method = body?.method === 'question' ? 'question' : 'code';
      const proof = String(body?.proof || '').trim();
      if (!lower || !proof) return jsonResponse(request, { error: 'Username and recovery proof required' }, 400);

      const user = await env.DEVOTE_DB.prepare(
        `SELECT username_lower, username_display, recovery_hash, wrapped_key_rec, sec_hash, wrapped_key_sec FROM users WHERE username_lower = ?`
      ).bind(lower).first();
      if (!user) return jsonResponse(request, { error: 'Account not found.' }, 404);

      const providedHash = await sha256Hex(proof);
      const expectedHash = method === 'question' ? user.sec_hash : user.recovery_hash;
      const wrappedStr = method === 'question' ? user.wrapped_key_sec : user.wrapped_key_rec;
      if (!expectedHash || !wrappedStr || providedHash !== expectedHash) {
        return jsonResponse(request, { error: method === 'question' ? 'Incorrect security answer.' : 'Invalid recovery code.' }, 403);
      }

      // Step 1: verify & return wrapped vault key so client can unwrap locally
      if (body?.verifyOnly) {
        return jsonResponse(
          request,
          { ok: true, username: user.username_display, wrappedKey: JSON.parse(wrappedStr) },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      // Step 2: save new password credentials & re-wrapped vault key
      const newAuthSalt = String(body?.newAuthSalt || '').trim();
      const newAuthProof = String(body?.newAuthProof || '').trim();
      const newWrappedKeyPw = validateCipherPayload(body?.newWrappedKeyPw, 1024);
      if (!newAuthSalt || !newAuthProof || !newWrappedKeyPw) {
        return jsonResponse(request, { error: 'New password credentials required' }, 400);
      }
      const newAuthHash = await sha256Hex(newAuthProof);

      await env.DEVOTE_DB.prepare(
        `UPDATE users SET auth_salt = ?, auth_hash = ?, wrapped_key_pw = ? WHERE username_lower = ?`
      ).bind(newAuthSalt, newAuthHash, JSON.stringify(newWrappedKeyPw), lower).run();

      // Also update recovery/security wrapped keys if client re-salted them
      if (body?.newRecoveryProof && body?.newWrappedKeyRec) {
        const validRec = validateCipherPayload(body.newWrappedKeyRec, 1024);
        if (validRec) {
          const newRecHash = await sha256Hex(String(body.newRecoveryProof));
          await env.DEVOTE_DB.prepare(
            `UPDATE users SET recovery_hash = ?, wrapped_key_rec = ? WHERE username_lower = ?`
          ).bind(newRecHash, JSON.stringify(validRec), lower).run();
        }
      }

      const sessionToken = await createSession(lower);
      const vault = await env.DEVOTE_DB.prepare(
        `SELECT ct, iv, updated_at FROM vaults WHERE username_lower = ?`
      ).bind(lower).first();

      return jsonResponse(
        request,
        {
          ok: true,
          username: user.username_display,
          sessionToken,
          vault: vault ? { ct: vault.ct, iv: vault.iv, updatedAt: vault.updated_at } : null
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (request.method === 'POST' && url.pathname === '/auth/update-credentials') {
      const sess = await authSession();
      if (!sess) return jsonResponse(request, { error: 'Unauthorized' }, 401);
      let body;
      try { body = await request.json(); } catch { return jsonResponse(request, { error: 'Invalid JSON' }, 400); }

      if (body?.newAuthSalt && body?.newAuthProof && body?.newWrappedKeyPw) {
        const validPw = validateCipherPayload(body.newWrappedKeyPw, 1024);
        if (!validPw) return jsonResponse(request, { error: 'Invalid wrapped password key' }, 400);
        const newAuthHash = await sha256Hex(String(body.newAuthProof));
        await env.DEVOTE_DB.prepare(
          `UPDATE users SET auth_salt = ?, auth_hash = ?, wrapped_key_pw = ? WHERE username_lower = ?`
        ).bind(String(body.newAuthSalt), newAuthHash, JSON.stringify(validPw), sess.usernameLower).run();
      }
      if (body?.newRecoveryProof && body?.newWrappedKeyRec) {
        const validRec = validateCipherPayload(body.newWrappedKeyRec, 1024);
        if (validRec) {
          const newRecHash = await sha256Hex(String(body.newRecoveryProof));
          await env.DEVOTE_DB.prepare(
            `UPDATE users SET recovery_hash = ?, wrapped_key_rec = ? WHERE username_lower = ?`
          ).bind(newRecHash, JSON.stringify(validRec), sess.usernameLower).run();
        }
      }
      if (body?.secQuestion && body?.secProof && body?.wrappedKeySec) {
        const validSec = validateCipherPayload(body.wrappedKeySec, 1024);
        if (validSec) {
          const secHash = await sha256Hex(String(body.secProof));
          await env.DEVOTE_DB.prepare(
            `UPDATE users SET sec_question = ?, sec_hash = ?, wrapped_key_sec = ? WHERE username_lower = ?`
          ).bind(String(body.secQuestion).trim().slice(0, 140), secHash, JSON.stringify(validSec), sess.usernameLower).run();
        }
      }
      return jsonResponse(request, { ok: true }, 200, { 'Cache-Control': 'no-store' });
    }

    if (request.method === 'POST' && url.pathname === '/auth/logout') {
      const sess = await authSession();
      if (sess) {
        await env.DEVOTE_DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`).bind(sess.tokenHash).run();
      }
      return jsonResponse(request, { ok: true }, 200, { 'Cache-Control': 'no-store' });
    }

    if (url.pathname === '/vault') {
      const sess = await authSession();
      if (!sess) return jsonResponse(request, { error: 'Unauthorized' }, 401);

      if (request.method === 'GET') {
        const vault = await env.DEVOTE_DB.prepare(
          `SELECT ct, iv, updated_at FROM vaults WHERE username_lower = ?`
        ).bind(sess.usernameLower).first();
        if (!vault) return jsonResponse(request, { empty: true }, 200, { 'Cache-Control': 'no-store' });
        return jsonResponse(
          request,
          { ct: vault.ct, iv: vault.iv, updatedAt: vault.updated_at },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      if (request.method === 'PUT') {
        let payload;
        try { payload = await request.json(); } catch { return jsonResponse(request, { error: 'Invalid JSON' }, 400); }
        const valid = validateCipherPayload(payload, 240000);
        if (!valid) return jsonResponse(request, { error: 'Encrypted payload (ct, iv) required' }, 400);
        const now = Date.now();
        await env.DEVOTE_DB.prepare(
          `INSERT INTO vaults (username_lower, ct, iv, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(username_lower) DO UPDATE SET ct = excluded.ct, iv = excluded.iv, updated_at = excluded.updated_at`
        ).bind(sess.usernameLower, valid.ct, valid.iv, now).run();
        return jsonResponse(request, { ok: true, updatedAt: now }, 200, { 'Cache-Control': 'no-store' });
      }
    }

    // Direct @username Connection Requests
    if (request.method === 'POST' && url.pathname === '/links/request') {
      const sess = await authSession();
      if (!sess) return jsonResponse(request, { error: 'Sign in required' }, 401);
      let body;
      try { body = await request.json(); } catch { return jsonResponse(request, { error: 'Invalid JSON' }, 400); }
      const toLower = String(body?.toUsername || '').trim().replace(/^@+/, '').toLowerCase();
      const requestRole = body?.requestRole === 'acolyte' ? 'acolyte' : 'pastor';
      const channelKey = String(body?.channelKey || '').trim();
      if (!toLower || !channelKey || channelKey.length < 16 || channelKey.length > 64) {
        return jsonResponse(request, { error: 'Target username and channel key required' }, 400);
      }
      if (toLower === sess.usernameLower) {
        return jsonResponse(request, { error: 'You cannot send a request to yourself.' }, 400);
      }
      const target = await env.DEVOTE_DB.prepare(
        `SELECT username_lower, username_display FROM users WHERE username_lower = ?`
      ).bind(toLower).first();
      if (!target) {
        return jsonResponse(request, { error: `No Devote account found for @${toLower}.` }, 404);
      }

      const channelId = generateShortId(10);
      const ownerToken = generateToken(24);
      const pastorToken = generateToken(24);
      const [ownerHash, pastorHash] = await Promise.all([sha256Hex(ownerToken), sha256Hex(pastorToken)]);
      await env.BOIBIBLE_SHARES.put(
        `ch:${channelId}:meta`,
        JSON.stringify({ ownerHash, pastorHash, createdAt: Date.now() }),
        { expirationTtl: CHANNEL_META_TTL }
      );

      const reqId = generateShortId(10);
      const recipientToken = requestRole === 'pastor' ? pastorToken : ownerToken;
      const myToken = requestRole === 'pastor' ? ownerToken : pastorToken;
      await env.DEVOTE_DB.prepare(
        `INSERT INTO link_requests (id, from_user, from_display, to_user, request_role, channel_id, channel_key, recipient_token, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(reqId, sess.usernameLower, sess.usernameDisplay, target.username_lower, requestRole, channelId, channelKey, recipientToken, Date.now()).run();

      return jsonResponse(
        request,
        { ok: true, id: reqId, channelId, myToken, toDisplay: target.username_display },
        201,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (request.method === 'GET' && url.pathname === '/links/requests') {
      const sess = await authSession();
      if (!sess) return jsonResponse(request, { error: 'Unauthorized' }, 401);
      const cutoff = Date.now() - LINK_REQ_TTL_MS;
      const { results } = await env.DEVOTE_DB.prepare(
        `SELECT id, from_display, request_role, created_at FROM link_requests
         WHERE to_user = ? AND created_at > ? ORDER BY created_at DESC LIMIT 20`
      ).bind(sess.usernameLower, cutoff).all();
      return jsonResponse(
        request,
        {
          requests: (results || []).map((r) => ({
            id: r.id,
            fromDisplay: r.from_display,
            requestRole: r.request_role,
            createdAt: r.created_at
          }))
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    const linkRespMatch = url.pathname.match(/^\/links\/requests\/([a-z0-9]{6,16})\/respond$/);
    if (request.method === 'POST' && linkRespMatch) {
      const sess = await authSession();
      if (!sess) return jsonResponse(request, { error: 'Unauthorized' }, 401);
      const reqId = linkRespMatch[1];
      let body;
      try { body = await request.json(); } catch { return jsonResponse(request, { error: 'Invalid JSON' }, 400); }
      const accept = Boolean(body?.accept);

      const row = await env.DEVOTE_DB.prepare(
        `SELECT * FROM link_requests WHERE id = ? AND to_user = ?`
      ).bind(reqId, sess.usernameLower).first();
      if (!row) return jsonResponse(request, { error: 'Request not found or already handled.' }, 404);

      await env.DEVOTE_DB.prepare(`DELETE FROM link_requests WHERE id = ?`).bind(reqId).run();

      if (!accept) {
        await env.BOIBIBLE_SHARES.delete(`ch:${row.channel_id}:meta`).catch(() => {});
        return jsonResponse(request, { ok: true, accepted: false }, 200, { 'Cache-Control': 'no-store' });
      }

      return jsonResponse(
        request,
        {
          ok: true,
          accepted: true,
          fromDisplay: row.from_display,
          requestRole: row.request_role,
          channelId: row.channel_id,
          channelKey: row.channel_key,
          recipientToken: row.recipient_token
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    }

    return jsonResponse(request, { error: 'Not found' }, 404);
}
