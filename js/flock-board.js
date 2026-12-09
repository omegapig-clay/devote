// Zero-Knowledge Encrypted Flock Community Board (Confessions + Pastor Announcements + Amen)
// Penance data is NEVER written to or read from the shared Flock room.

import { generateChannelKeyB64, encryptWithKey, decryptFromShare } from './crypto.js?v=116';

const VOTER_ID_KEY = 'devote_flock_voter_v1';

export function getDeviceVoterId() {
  try {
    let id = localStorage.getItem(VOTER_ID_KEY);
    if (id && id.length >= 12) return id;
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(VOTER_ID_KEY, id);
    return id;
  } catch {
    return 'fallback-voter-' + Math.random().toString(36).slice(2, 12);
  }
}

async function sha256Hex(str) {
  const data = new TextEncoder().encode(String(str));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function getConfessionAuthorHash(channelId, ownerToken) {
  return sha256Hex(`flock-author::${channelId}::${ownerToken}`);
}

export async function ensurePastorFlockRoom(apiUrl, state, saveState) {
  if (state.myFlockRoom && state.myFlockRoom.flockId && state.myFlockRoom.flockKey && state.myFlockRoom.pastorToken) {
    return state.myFlockRoom;
  }
  try {
    const res = await fetch(`${apiUrl}/flock`, { method: 'POST' });
    if (!res.ok) return null;
    const { flockId, pastorToken, memberToken } = await res.json();
    if (!flockId || !pastorToken || !memberToken) return null;
    const room = {
      flockId,
      flockKey: generateChannelKeyB64(),
      pastorToken,
      memberToken,
      createdAt: Date.now()
    };
    state.myFlockRoom = room;
    saveState();
    return room;
  } catch {
    return null;
  }
}

export async function deliverFlockRoomToAcolyte(apiUrl, room, flockLink, pastorName) {
  if (!room || !flockLink || !flockLink.channelId || !flockLink.key || !flockLink.pastorToken) return false;
  try {
    const enc = await encryptWithKey(
      {
        kind: 'flock_room',
        flockId: room.flockId,
        flockKey: room.flockKey,
        memberToken: room.memberToken,
        pastorName: (pastorName || flockLink.myPastorName || 'Pastor').slice(0, 40),
        sentAt: Date.now()
      },
      flockLink.key
    );
    if (!enc) return false;
    const res = await fetch(`${apiUrl}/channel/${flockLink.channelId}/inbox`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Channel-Token': flockLink.pastorToken
      },
      body: JSON.stringify(enc)
    });
    if (res.ok) {
      flockLink.flockRoomDeliveredId = room.flockId;
      return true;
    }
  } catch {}
  return false;
}

export async function syncPastorFlockRoomToAllAcolytes(apiUrl, state, saveState) {
  const flock = state.flockLinks || [];
  if (flock.length === 0) return null;
  const room = await ensurePastorFlockRoom(apiUrl, state, saveState);
  if (!room) return null;
  const pastorName = state.settings?.userName?.trim() || flock[0]?.myPastorName || 'Pastor';
  let deliveredAny = false;
  await Promise.all(
    flock.map(async (f) => {
      if (f.flockRoomDeliveredId === room.flockId) return;
      const ok = await deliverFlockRoomToAcolyte(apiUrl, room, f, pastorName);
      if (ok) deliveredAny = true;
    })
  );
  if (deliveredAny) saveState();
  return room;
}

export async function fetchFlockBoardPosts(apiUrl, room, token) {
  if (!room || !room.flockId || !room.flockKey || !token) return { ok: false, posts: [] };
  try {
    const voterId = encodeURIComponent(getDeviceVoterId());
    const res = await fetch(`${apiUrl}/flock/${room.flockId}/posts?v=${voterId}`, {
      headers: { 'X-Channel-Token': token }
    });
    if (res.status === 404) return { ok: false, notFound: true, posts: [] };
    if (!res.ok) return { ok: false, posts: [] };
    const json = await res.json();
    const raw = Array.isArray(json.posts) ? json.posts : [];
    const decrypted = [];
    for (const item of raw) {
      try {
        const data = await decryptFromShare(item.ct, item.iv, room.flockKey);
        if (data && (data.kind === 'confession' || data.kind === 'announcement')) {
          decrypted.push({
            id: item.id,
            kind: data.kind,
            title: typeof data.title === 'string' ? data.title : '',
            category: typeof data.category === 'string' ? data.category : 'Confession',
            body: typeof data.body === 'string' ? data.body : '',
            alias: typeof data.alias === 'string' && data.alias.trim() ? data.alias.trim() : null,
            author: typeof data.author === 'string' && data.author.trim() ? data.author.trim() : 'Pastor',
            anonymous: Boolean(data.anonymous),
            createdAt: Number(data.createdAt || item.createdAt) || Date.now(),
            amenCount: Number(item.amenCount) || 0,
            amened: Boolean(item.amened)
          });
        }
      } catch {}
    }
    decrypted.sort((a, b) => b.createdAt - a.createdAt);
    return { ok: true, posts: decrypted };
  } catch {
    return { ok: false, posts: [] };
  }
}

export async function publishConfessionToFlock(apiUrl, pastorLink, confession) {
  const room = pastorLink?.flockRoom;
  if (!room || !room.flockId || !room.flockKey || !room.memberToken) return false;
  if (!confession || !confession.body || confession.body === '(Assigned by Pastor)' || confession.body === '(Assigned penance)') {
    return false;
  }
  try {
    const showName = Boolean(confession.shareAliasToFlock);
    const alias = showName ? (pastorLink.myAlias || '').trim().slice(0, 40) : null;
    // Strict privacy: NEVER include penance, penanceDone, or assignedBy
    const payload = {
      kind: 'confession',
      category: String(confession.category || 'Confession').slice(0, 40),
      body: String(confession.body || '').slice(0, 2500),
      alias: alias || null,
      anonymous: !showName,
      createdAt: Number(confession.createdAt) || Date.now()
    };
    const enc = await encryptWithKey(payload, room.flockKey);
    if (!enc) return false;
    const authorHash = await getConfessionAuthorHash(pastorLink.channelId, pastorLink.ownerToken);
    const res = await fetch(`${apiUrl}/flock/${room.flockId}/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Channel-Token': room.memberToken
      },
      body: JSON.stringify({
        ...enc,
        postId: String(confession.id || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 32),
        authorHash
      })
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function removeConfessionFromFlock(apiUrl, pastorLink, confessionId) {
  const room = pastorLink?.flockRoom;
  if (!room || !room.flockId || !room.memberToken || !confessionId) return false;
  try {
    const postId = String(confessionId).replace(/[^a-z0-9_-]/gi, '').slice(0, 32);
    const authorHash = await getConfessionAuthorHash(pastorLink.channelId, pastorLink.ownerToken);
    const res = await fetch(`${apiUrl}/flock/${room.flockId}/posts/${postId}`, {
      method: 'DELETE',
      headers: {
        'X-Channel-Token': room.memberToken,
        'X-Author-Hash': authorHash
      }
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function publishPastorAnnouncement(apiUrl, room, { author, title, body }) {
  if (!room || !room.flockId || !room.flockKey || !room.pastorToken) return { ok: false };
  try {
    const payload = {
      kind: 'announcement',
      author: String(author || 'Pastor').trim().slice(0, 40),
      title: String(title || '').trim().slice(0, 100),
      body: String(body || '').trim().slice(0, 2500),
      createdAt: Date.now()
    };
    const enc = await encryptWithKey(payload, room.flockKey);
    if (!enc) return { ok: false };
    const res = await fetch(`${apiUrl}/flock/${room.flockId}/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Channel-Token': room.pastorToken
      },
      body: JSON.stringify(enc)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { ok: false, error: err.error };
    }
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function toggleFlockPostAmen(apiUrl, flockId, postId, token) {
  if (!flockId || !postId || !token) return null;
  try {
    const res = await fetch(`${apiUrl}/flock/${flockId}/posts/${postId}/amen`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Channel-Token': token
      },
      body: JSON.stringify({ voterId: getDeviceVoterId() })
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function deleteFlockPostAsPastor(apiUrl, room, postId) {
  if (!room || !room.flockId || !room.pastorToken || !postId) return false;
  try {
    const res = await fetch(`${apiUrl}/flock/${room.flockId}/posts/${postId}`, {
      method: 'DELETE',
      headers: { 'X-Channel-Token': room.pastorToken }
    });
    return res.ok;
  } catch {
    return false;
  }
}
