// Zero-Knowledge Phone <-> Laptop Device Sync (AES-GCM on Cloudflare KV)
// PIN hash stays strictly per-device and is never uploaded or overwritten.

import { generateChannelKeyB64, encryptWithKey, decryptFromShare } from './crypto.js?v=125';

const SYNC_CREDS_KEY = 'devote_device_sync_v1';

export function loadSyncCreds() {
  try {
    const raw = localStorage.getItem(SYNC_CREDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.syncId && parsed.syncToken && parsed.key) return parsed;
  } catch {}
  return null;
}

export function saveSyncCreds(creds) {
  if (!creds) {
    localStorage.removeItem(SYNC_CREDS_KEY);
    return;
  }
  localStorage.setItem(SYNC_CREDS_KEY, JSON.stringify(creds));
}

export function parseSyncKeyString(input) {
  let raw = String(input || '').trim();
  try { raw = decodeURIComponent(raw); } catch {}
  const clean = raw.replace(/^.*#sync=/i, '').split(/[\s?#]/)[0];
  const parts = clean.split('.');
  if (parts.length !== 3) return null;
  const syncId = parts[0].replace(/[^a-z0-9]/gi, '').toLowerCase();
  const syncToken = parts[1].trim();
  const key = parts[2].trim();
  if (syncId.length < 8 || syncToken.length < 16 || key.length < 16) return null;
  return { syncId, syncToken, key };
}

function mergeArrayByKey(localArr, remoteArr, keyField = 'id') {
  const map = new Map();
  (Array.isArray(localArr) ? localArr : []).forEach((item) => {
    if (item && item[keyField]) map.set(item[keyField], item);
  });
  (Array.isArray(remoteArr) ? remoteArr : []).forEach((item) => {
    if (!item || !item[keyField]) return;
    const prev = map.get(item[keyField]);
    if (!prev) {
      map.set(item[keyField], item);
    } else {
      const prevTs = Number(prev.updatedAt || prev.linkedAt || prev.createdAt || 0);
      const nextTs = Number(item.updatedAt || item.linkedAt || item.createdAt || 0);
      if (nextTs >= prevTs) map.set(item[keyField], item);
    }
  });
  return Array.from(map.values());
}

export function mergeDeviceStates(local, remote) {
  if (!remote || typeof remote !== 'object') return local;

  const merged = structuredClone(local);
  merged.dismissedBaseIds = Array.from(new Set([
    ...(Array.isArray(local.dismissedBaseIds) ? local.dismissedBaseIds : []),
    ...(Array.isArray(remote.dismissedBaseIds) ? remote.dismissedBaseIds : [])
  ]));
  merged.deletedIds = Array.from(new Set([
    ...(Array.isArray(local.deletedIds) ? local.deletedIds : []),
    ...(Array.isArray(remote.deletedIds) ? remote.deletedIds : [])
  ])).slice(-500);

  const deletedSet = new Set(merged.deletedIds);
  merged.prayers = mergeArrayByKey(local.prayers, remote.prayers, 'id').filter((x) => !deletedSet.has(x.id));
  merged.affirmations = mergeArrayByKey(local.affirmations, remote.affirmations, 'id').filter((x) => !deletedSet.has(x.id));
  merged.confessions = mergeArrayByKey(local.confessions, remote.confessions, 'id').filter((x) => !deletedSet.has(x.id));
  merged.pastorLinks = mergeArrayByKey(local.pastorLinks, remote.pastorLinks, 'channelId').filter((x) => !deletedSet.has(x.channelId));
  merged.flockLinks = mergeArrayByKey(local.flockLinks, remote.flockLinks, 'channelId').filter((x) => !deletedSet.has(x.channelId));
  if (!merged.myFlockRoom && remote.myFlockRoom) {
    merged.myFlockRoom = remote.myFlockRoom;
  } else if (merged.myFlockRoom && remote.myFlockRoom && (remote.myFlockRoom.createdAt || 0) > (merged.myFlockRoom.createdAt || 0)) {
    merged.myFlockRoom = remote.myFlockRoom;
  }

  // Merge checkins per day
  const allCheckinKeys = new Set([
    ...Object.keys(local.checkins || {}),
    ...Object.keys(remote.checkins || {})
  ]);
  merged.checkins = {};
  allCheckinKeys.forEach((k) => {
    const a = local.checkins?.[k];
    const b = remote.checkins?.[k];
    if (!a) { merged.checkins[k] = b; return; }
    if (!b) { merged.checkins[k] = a; return; }
    const newer = (Number(b.updatedAt) || 0) >= (Number(a.updatedAt) || 0) ? b : a;
    const older = newer === b ? a : b;
    const prayersRead = Array.from(new Set([
      ...(Array.isArray(a.prayersRead) ? a.prayersRead : (a.checked && a.prayerTitle ? [a.prayerTitle] : [])),
      ...(Array.isArray(b.prayersRead) ? b.prayersRead : (b.checked && b.prayerTitle ? [b.prayerTitle] : []))
    ]));
    const prayersReadIds = Array.from(new Set([
      ...(Array.isArray(a.prayersReadIds) ? a.prayersReadIds : (a.checked && a.prayerId ? [a.prayerId] : [])),
      ...(Array.isArray(b.prayersReadIds) ? b.prayersReadIds : (b.checked && b.prayerId ? [b.prayerId] : []))
    ]));
    const aNotes = a.notes && typeof a.notes === 'object' ? a.notes : null;
    const bNotes = b.notes && typeof b.notes === 'object' ? b.notes : null;
    let mergedNotes = null;
    if (aNotes || bNotes) {
      mergedNotes = {
        morning: ((newer.notes?.morning || '').trim() ? newer.notes.morning : (older.notes?.morning || '')),
        midday: ((newer.notes?.midday || '').trim() ? newer.notes.midday : (older.notes?.midday || '')),
        night: ((newer.notes?.night || '').trim() ? newer.notes.night : (older.notes?.night || ''))
      };
    }
    merged.checkins[k] = {
      ...older,
      ...newer,
      checked: Boolean(a.checked || b.checked || prayersRead.length > 0),
      prayersRead,
      prayersReadIds,
      servicesCompleted: Math.max(Number(a.servicesCompleted || 0), Number(b.servicesCompleted || 0)),
      ...(mergedNotes ? { notes: mergedNotes } : {}),
      note: (newer.note && newer.note.trim()) ? newer.note : (older.note || '')
    };
  });

  // Merge usageSeconds taking max per day
  const allUsageKeys = new Set([
    ...Object.keys(local.usageSeconds || {}),
    ...Object.keys(remote.usageSeconds || {})
  ]);
  merged.usageSeconds = {};
  allUsageKeys.forEach((k) => {
    merged.usageSeconds[k] = Math.max(
      Number(local.usageSeconds?.[k] || 0),
      Number(remote.usageSeconds?.[k] || 0)
    );
  });

  // Merge mantraProgress taking max per day/verse
  const allMantraDays = new Set([
    ...Object.keys(local.mantraProgress || {}),
    ...Object.keys(remote.mantraProgress || {})
  ]);
  merged.mantraProgress = {};
  allMantraDays.forEach((dayKey) => {
    const aMap = local.mantraProgress?.[dayKey] || {};
    const bMap = remote.mantraProgress?.[dayKey] || {};
    const ids = new Set([...Object.keys(aMap), ...Object.keys(bMap)]);
    merged.mantraProgress[dayKey] = {};
    ids.forEach((id) => {
      merged.mantraProgress[dayKey][id] = Math.max(Number(aMap[id] || 0), Number(bMap[id] || 0));
    });
  });

  // Merge settings by newest settingsUpdatedAt while STRICTLY keeping local pinHash per-device
  const localPinHash = local.settings?.pinHash || null;
  const localSettingsTs = Number(local.settings?.settingsUpdatedAt || 0);
  const remoteSettingsTs = Number(remote.settings?.settingsUpdatedAt || 0);
  const winningSettings = remoteSettingsTs > localSettingsTs
    ? { ...(local.settings || {}), ...(remote.settings || {}) }
    : { ...(remote.settings || {}), ...(local.settings || {}) };
  merged.settings = {
    ...winningSettings,
    pinHash: localPinHash
  };
  // Never downgrade a user's workspace role away from Flock access if they have active Flock members
  if (merged.flockLinks.length > 0 && merged.settings.role === 'acolyte') {
    merged.settings.role = 'both';
  }
  // Never hide Pastors shield if user has active linked Pastors and active Flock members
  if (merged.pastorLinks.length > 0 && merged.flockLinks.length > 0 && merged.settings.role === 'pastor') {
    merged.settings.role = 'both';
  }

  return merged;
}

function stripPinForCompare(st) {
  const c = structuredClone(st || {});
  if (c.settings) delete c.settings.pinHash;
  return JSON.stringify(c);
}

export function createDeviceSyncController({ apiUrl, getState, applyMergedState, getCleanAppUrl, showToast, onUIUpdate }) {
  let pushTimer = null;
  let lastAutoPushAt = 0;
  let isSyncing = false;

  function buildUploadPayload() {
    const copy = structuredClone(getState());
    if (copy.settings) {
      delete copy.settings.pinHash; // Per-device PIN: never leaves the device
    }
    return { v: 1, pushedAt: Date.now(), state: copy };
  }

  async function push(showFeedback = false) {
    const creds = loadSyncCreds();
    if (!creds || isSyncing) return false;
    isSyncing = true;
    try {
      const enc = await encryptWithKey(buildUploadPayload(), creds.key);
      if (!enc) return false;
      const res = await fetch(`${apiUrl}/sync/${creds.syncId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Channel-Token': creds.syncToken
        },
        body: JSON.stringify(enc)
      });
      if (!res.ok) {
        if (showFeedback) {
          const err = await res.json().catch(() => ({}));
          if (res.status === 429) {
            showToast(err.error || 'Daily free sync limit reached — resets at 00:00 UTC.');
          } else if (res.status === 400) {
            showToast('Sync data too large — consider clearing old entries or exporting a backup.');
          } else {
            showToast(err.error || 'Sync failed — check your connection.');
          }
        }
        return false;
      }
      creds.lastSyncedAt = Date.now();
      saveSyncCreds(creds);
      onUIUpdate();
      if (showFeedback) showToast('Synced.');
      return true;
    } catch {
      if (showFeedback) showToast('Sync failed — offline.');
      return false;
    } finally {
      isSyncing = false;
    }
  }

  async function pullAndMerge(showFeedback = false) {
    const creds = loadSyncCreds();
    if (!creds || isSyncing) return false;
    isSyncing = true;
    try {
      const res = await fetch(`${apiUrl}/sync/${creds.syncId}`, {
        headers: { 'X-Channel-Token': creds.syncToken }
      });
      if (res.status === 404) {
        if (showFeedback) showToast('Sync vault was disabled or expired.');
        return false;
      }
      if (!res.ok) return false;
      const json = await res.json();
      let needsPushBack = Boolean(json.empty);
      if (!json.empty && json.ct && json.iv) {
        const decrypted = await decryptFromShare(json.ct, json.iv, creds.key);
        if (decrypted && decrypted.state) {
          const merged = mergeDeviceStates(getState(), decrypted.state);
          applyMergedState(merged);
          needsPushBack = stripPinForCompare(merged) !== stripPinForCompare(decrypted.state);
        }
      }
      creds.lastSyncedAt = Date.now();
      saveSyncCreds(creds);
      onUIUpdate();
      isSyncing = false;
      // Only push back when local had newer changes (avoids wasting KV writes on idle tab switches)
      if (needsPushBack || showFeedback) {
        await push(false);
      }
      if (showFeedback) showToast('Devices synced.');
      return true;
    } catch {
      if (showFeedback) showToast('Could not reach sync server.');
      return false;
    } finally {
      isSyncing = false;
    }
  }

  function schedulePush() {
    if (!loadSyncCreds()) return;
    clearTimeout(pushTimer);
    const elapsed = Date.now() - lastAutoPushAt;
    const delay = elapsed < 30000 ? Math.max(8000, 30000 - elapsed) : 8000;
    pushTimer = setTimeout(() => {
      lastAutoPushAt = Date.now();
      push(false);
    }, delay);
  }

  async function enableNewVault() {
    try {
      const res = await fetch(`${apiUrl}/sync`, { method: 'POST' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Could not enable Device Sync. Check your connection.');
        return false;
      }
      const { syncId, syncToken } = await res.json();
      const key = generateChannelKeyB64();
      saveSyncCreds({ syncId, syncToken, key, lastSyncedAt: null });
      await push(false);
      onUIUpdate();
      showToast('Device Sync enabled.');
      return true;
    } catch {
      showToast('Could not enable Device Sync. Check your connection.');
      return false;
    }
  }

  async function linkWithKey(rawInput) {
    const parsed = parseSyncKeyString(rawInput);
    if (!parsed) {
      showToast('Invalid Sync Key or link.');
      return false;
    }
    const prevCreds = loadSyncCreds();
    // Wait briefly if a background sync is finishing so we never race with isSyncing
    const waitStart = Date.now();
    while (isSyncing && Date.now() - waitStart < 4000) {
      await new Promise((r) => setTimeout(r, 120));
    }
    isSyncing = true;
    try {
      const res = await fetch(`${apiUrl}/sync/${parsed.syncId}`, {
        headers: { 'X-Channel-Token': parsed.syncToken }
      });
      if (res.status === 404) {
        showToast('Sync vault expired or was disabled — re-enable Device Sync on your other device.');
        return false;
      }
      if (res.status === 403) {
        showToast('Invalid Sync Key.');
        return false;
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Could not reach sync server.');
        return false;
      }
      const json = await res.json();
      let needsPushBack = Boolean(json.empty);
      if (!json.empty && json.ct && json.iv) {
        let decrypted = null;
        try {
          decrypted = await decryptFromShare(json.ct, json.iv, parsed.key);
        } catch {
          showToast('Sync Key could not decrypt vault — verify the Sync Key.');
          return false;
        }
        if (decrypted && decrypted.state) {
          const merged = mergeDeviceStates(getState(), decrypted.state);
          applyMergedState(merged);
          needsPushBack = stripPinForCompare(merged) !== stripPinForCompare(decrypted.state);
        }
      }
      saveSyncCreds({ ...parsed, lastSyncedAt: Date.now() });
      onUIUpdate();
      isSyncing = false;
      if (needsPushBack) {
        await push(false);
      }
      showToast('Device linked & synced!');
      return true;
    } catch {
      saveSyncCreds(prevCreds);
      onUIUpdate();
      showToast('Could not reach sync server — check your connection.');
      return false;
    } finally {
      isSyncing = false;
    }
  }

  async function disableAndWipe() {
    const creds = loadSyncCreds();
    if (!creds) return;
    try {
      await fetch(`${apiUrl}/sync/${creds.syncId}`, {
        method: 'DELETE',
        headers: { 'X-Channel-Token': creds.syncToken }
      });
    } catch {}
    saveSyncCreds(null);
    onUIUpdate();
    showToast('Device Sync disabled.');
  }

  function getSyncKeyString() {
    const creds = loadSyncCreds();
    if (!creds) return '';
    return `${creds.syncId}.${creds.syncToken}.${creds.key}`;
  }

  function getSyncLinkUrl() {
    const k = getSyncKeyString();
    return k ? `${getCleanAppUrl()}#sync=${k}` : '';
  }

  return {
    isEnabled: () => Boolean(loadSyncCreds()),
    getCreds: loadSyncCreds,
    getSyncKeyString,
    getSyncLinkUrl,
    enableNewVault,
    linkWithKey,
    pullAndMerge,
    push,
    schedulePush,
    disableAndWipe
  };
}
