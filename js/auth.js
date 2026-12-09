// Zero-Knowledge Username + Password Account & D1 Vault Sync Controller (Devote v4.0)
// Passwords, recovery codes, security answers, and vault keys NEVER leave the device in plaintext.

import {
  bytesToBase64Url,
  generateChannelKeyB64,
  encryptWithKey,
  decryptFromShare
} from './crypto.js?v=120';
import { mergeDeviceStates } from './sync.js?v=120';

const ACCOUNT_CREDS_KEY = 'devote_account_v1';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function loadAccountSession() {
  try {
    const raw = localStorage.getItem(ACCOUNT_CREDS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.username && parsed.sessionToken && parsed.vaultKey) return parsed;
  } catch {}
  return null;
}

export function saveAccountSession(session) {
  if (!session) {
    localStorage.removeItem(ACCOUNT_CREDS_KEY);
    return;
  }
  localStorage.setItem(ACCOUNT_CREDS_KEY, JSON.stringify(session));
}

export function generateRecoveryCode() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let chars = '';
  for (let i = 0; i < 12; i++) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `DEVOTE-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

function generateSaltB64() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function normalizeRecoveryCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeSecAnswer(ans) {
  return String(ans || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

async function deriveSecretKeys(secret, saltStr, purpose) {
  const enc = new TextEncoder();
  const keyMat = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret)),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(`devote-v4::${purpose}::${saltStr}`),
      iterations: 120000,
      hash: 'SHA-256'
    },
    keyMat,
    256
  );
  const all = new Uint8Array(bits);
  return {
    wrapKey: bytesToBase64Url(all.subarray(0, 16)),
    proof: bytesToBase64Url(all.subarray(16, 32))
  };
}

function stripPinForCompare(st) {
  const c = structuredClone(st || {});
  if (c.settings) delete c.settings.pinHash;
  return JSON.stringify(c);
}

function applyVerifiedUsernameToState(st, username) {
  if (!st || !username) return st;
  if (!st.settings) st.settings = {};
  st.settings.userName = username;
  if (Array.isArray(st.pastorLinks)) {
    st.pastorLinks.forEach((p) => {
      if (p) p.myAlias = username;
    });
  }
  if (Array.isArray(st.flockLinks)) {
    st.flockLinks.forEach((f) => {
      if (f) f.myPastorName = username;
    });
  }
  return st;
}

export function createAccountController({ apiUrl, getState, applyMergedState, showToast, onAuthChange }) {
  let pushTimer = null;
  let lastAutoPushAt = 0;
  let isSyncing = false;

  function buildVaultPayload() {
    const copy = structuredClone(getState());
    if (copy.settings) {
      delete copy.settings.pinHash; // Per-device PIN stays local
    }
    return { v: 2, pushedAt: Date.now(), state: copy };
  }

  async function checkUsername(username) {
    try {
      const res = await fetch(`${apiUrl}/auth/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username })
      });
      return await res.json();
    } catch {
      return { error: 'Could not reach server — check your connection.' };
    }
  }

  async function pushVault(showFeedback = false) {
    const sess = loadAccountSession();
    if (!sess || isSyncing) return false;
    isSyncing = true;
    try {
      const enc = await encryptWithKey(buildVaultPayload(), sess.vaultKey);
      if (!enc) return false;
      const res = await fetch(`${apiUrl}/vault`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${sess.sessionToken}`
        },
        body: JSON.stringify(enc)
      });
      if (res.status === 401) {
        if (showFeedback) showToast('Session expired — please sign in again.');
        return false;
      }
      if (!res.ok) {
        if (showFeedback) showToast('Sync failed — check your connection.');
        return false;
      }
      sess.lastSyncedAt = Date.now();
      saveAccountSession(sess);
      onAuthChange?.();
      if (showFeedback) showToast('Account vault synced.');
      return true;
    } catch {
      if (showFeedback) showToast('Sync failed — offline.');
      return false;
    } finally {
      isSyncing = false;
    }
  }

  async function pullVault(showFeedback = false) {
    const sess = loadAccountSession();
    if (!sess || isSyncing) return false;
    isSyncing = true;
    try {
      const res = await fetch(`${apiUrl}/vault`, {
        headers: { 'Authorization': `Bearer ${sess.sessionToken}` }
      });
      if (res.status === 401) {
        if (showFeedback) showToast('Session expired — please sign in again.');
        return false;
      }
      if (!res.ok) return false;
      const json = await res.json();
      let needsPushBack = Boolean(json.empty);
      if (!json.empty && json.ct && json.iv) {
        const decrypted = await decryptFromShare(json.ct, json.iv, sess.vaultKey);
        if (decrypted && decrypted.state) {
          const merged = applyVerifiedUsernameToState(mergeDeviceStates(getState(), decrypted.state), sess.username);
          applyMergedState(merged);
          needsPushBack = stripPinForCompare(merged) !== stripPinForCompare(decrypted.state);
        }
      }
      sess.lastSyncedAt = Date.now();
      saveAccountSession(sess);
      onAuthChange?.();
      isSyncing = false;
      if (needsPushBack || showFeedback) {
        await pushVault(false);
      }
      if (showFeedback) showToast('Account synced.');
      return true;
    } catch {
      if (showFeedback) showToast('Could not reach sync server.');
      return false;
    } finally {
      isSyncing = false;
    }
  }

  function scheduleVaultPush() {
    if (!loadAccountSession()) return;
    clearTimeout(pushTimer);
    const elapsed = Date.now() - lastAutoPushAt;
    const delay = elapsed < 25000 ? Math.max(6000, 25000 - elapsed) : 6000;
    pushTimer = setTimeout(() => {
      lastAutoPushAt = Date.now();
      pushVault(false);
    }, delay);
  }

  async function register({ username, password, secQuestion = '', secAnswer = '' }) {
    const cleanUser = String(username || '').trim().replace(/^@+/, '');
    if (!cleanUser || !password || password.length < 6) {
      return { ok: false, error: 'Username and password (6+ characters) required.' };
    }
    try {
      const authSalt = generateSaltB64();
      const vaultKey = generateChannelKeyB64();
      const recoveryCode = generateRecoveryCode();

      const pwKeys = await deriveSecretKeys(password, authSalt, 'password');
      const recKeys = await deriveSecretKeys(normalizeRecoveryCode(recoveryCode), authSalt, 'recovery');
      const wrappedKeyPw = await encryptWithKey({ k: vaultKey }, pwKeys.wrapKey);
      const wrappedKeyRec = await encryptWithKey({ k: vaultKey }, recKeys.wrapKey);

      let secProof = '';
      let wrappedKeySec = null;
      const cleanQ = String(secQuestion || '').trim().slice(0, 140);
      const cleanA = normalizeSecAnswer(secAnswer);
      if (cleanQ && cleanA) {
        const secKeys = await deriveSecretKeys(cleanA, authSalt, 'secq');
        secProof = secKeys.proof;
        wrappedKeySec = await encryptWithKey({ k: vaultKey }, secKeys.wrapKey);
      }

      const res = await fetch(`${apiUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: cleanUser,
          authSalt,
          authProof: pwKeys.proof,
          recoveryProof: recKeys.proof,
          wrappedKeyPw,
          wrappedKeyRec,
          secQuestion: cleanQ && cleanA ? cleanQ : '',
          secProof,
          wrappedKeySec
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: json.error || 'Could not create account.' };
      }

      const session = {
        username: json.username,
        sessionToken: json.sessionToken,
        vaultKey,
        recoveryCode,
        secQuestion: cleanQ && cleanA ? cleanQ : '',
        lastSyncedAt: null
      };
      saveAccountSession(session);

      // Lock display name & existing Pastor/Flock aliases to verified username, then push existing local sanctuary into vault
      const current = applyVerifiedUsernameToState(structuredClone(getState()), json.username);
      current.settings.settingsUpdatedAt = Date.now();
      applyMergedState(current);
      const pushed = await pushVault(false);
      if (!pushed) scheduleVaultPush();
      onAuthChange?.();
      return { ok: true, username: json.username, recoveryCode };
    } catch {
      return { ok: false, error: 'Could not reach server — check your connection.' };
    }
  }

  async function login({ username, password }) {
    const cleanUser = String(username || '').trim().replace(/^@+/, '');
    if (!cleanUser || !password) {
      return { ok: false, error: 'Enter your username and password.' };
    }
    try {
      const info = await checkUsername(cleanUser);
      if (info.available || !info.authSalt) {
        return { ok: false, error: 'Invalid username or password.' };
      }
      const pwKeys = await deriveSecretKeys(password, info.authSalt, 'password');
      const res = await fetch(`${apiUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, authProof: pwKeys.proof })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: json.error || 'Invalid username or password.' };
      }

      const unwrapped = await decryptFromShare(json.wrappedKeyPw.ct, json.wrappedKeyPw.iv, pwKeys.wrapKey);
      if (!unwrapped?.k) {
        return { ok: false, error: 'Could not unlock account vault.' };
      }
      const vaultKey = unwrapped.k;

      const session = {
        username: json.username,
        sessionToken: json.sessionToken,
        vaultKey,
        recoveryCode: '',
        secQuestion: json.secQuestion || '',
        lastSyncedAt: Date.now()
      };
      saveAccountSession(session);

      if (json.vault?.ct && json.vault?.iv) {
        try {
          const dec = await decryptFromShare(json.vault.ct, json.vault.iv, vaultKey);
          if (dec && dec.state) {
            const merged = applyVerifiedUsernameToState(mergeDeviceStates(getState(), dec.state), json.username);
            applyMergedState(merged);
          }
        } catch {}
      } else {
        const current = applyVerifiedUsernameToState(structuredClone(getState()), json.username);
        applyMergedState(current);
      }

      const pushed = await pushVault(false);
      if (!pushed) scheduleVaultPush();
      onAuthChange?.();
      return { ok: true, username: json.username };
    } catch {
      return { ok: false, error: 'Could not reach server — check your connection.' };
    }
  }

  async function recoverPassword({ username, method, secret, newPassword }) {
    const cleanUser = String(username || '').trim().replace(/^@+/, '');
    if (!cleanUser || !secret || !newPassword || newPassword.length < 6) {
      return { ok: false, error: 'Enter username, recovery secret, and a new password (6+ chars).' };
    }
    try {
      const info = await checkUsername(cleanUser);
      if (info.available || !info.authSalt) {
        return { ok: false, error: 'Account not found.' };
      }
      const isQ = method === 'question';
      const normSecret = isQ ? normalizeSecAnswer(secret) : normalizeRecoveryCode(secret);
      const recKeys = await deriveSecretKeys(normSecret, info.authSalt, isQ ? 'secq' : 'recovery');

      // Step 1: verify recovery proof & retrieve wrapped vault key
      const vRes = await fetch(`${apiUrl}/auth/recover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, method, proof: recKeys.proof, verifyOnly: true })
      });
      const vJson = await vRes.json().catch(() => ({}));
      if (!vRes.ok || !vJson.wrappedKey) {
        return { ok: false, error: vJson.error || 'Verification failed.' };
      }

      const unwrapped = await decryptFromShare(vJson.wrappedKey.ct, vJson.wrappedKey.iv, recKeys.wrapKey);
      if (!unwrapped?.k) {
        return { ok: false, error: 'Could not unlock vault with that recovery secret.' };
      }
      const vaultKey = unwrapped.k;

      // Step 2: re-wrap vaultKey with new password & fresh recovery code
      const newAuthSalt = generateSaltB64();
      const newRecoveryCode = generateRecoveryCode();
      const newPwKeys = await deriveSecretKeys(newPassword, newAuthSalt, 'password');
      const newRecKeys = await deriveSecretKeys(normalizeRecoveryCode(newRecoveryCode), newAuthSalt, 'recovery');
      const newWrappedKeyPw = await encryptWithKey({ k: vaultKey }, newPwKeys.wrapKey);
      const newWrappedKeyRec = await encryptWithKey({ k: vaultKey }, newRecKeys.wrapKey);

      const cRes = await fetch(`${apiUrl}/auth/recover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: cleanUser,
          method,
          proof: recKeys.proof,
          newAuthSalt,
          newAuthProof: newPwKeys.proof,
          newWrappedKeyPw,
          newRecoveryProof: newRecKeys.proof,
          newWrappedKeyRec
        })
      });
      const cJson = await cRes.json().catch(() => ({}));
      if (!cRes.ok) {
        return { ok: false, error: cJson.error || 'Could not reset password.' };
      }

      saveAccountSession({
        username: cJson.username,
        sessionToken: cJson.sessionToken,
        vaultKey,
        recoveryCode: newRecoveryCode,
        secQuestion: info.secQuestion || '',
        lastSyncedAt: Date.now()
      });

      if (cJson.vault?.ct && cJson.vault?.iv) {
        try {
          const dec = await decryptFromShare(cJson.vault.ct, cJson.vault.iv, vaultKey);
          if (dec && dec.state) {
            const merged = applyVerifiedUsernameToState(mergeDeviceStates(getState(), dec.state), cJson.username);
            applyMergedState(merged);
          }
        } catch {}
      }

      onAuthChange?.();
      return { ok: true, username: cJson.username, recoveryCode: newRecoveryCode };
    } catch {
      return { ok: false, error: 'Could not reach server — check your connection.' };
    }
  }

  async function updateCredentialsFromSignedInDevice({ newPassword = '', secQuestion = '', secAnswer = '' }) {
    const sess = loadAccountSession();
    if (!sess) return { ok: false, error: 'Sign in first.' };
    try {
      const payload = {};
      let freshRecoveryCode = sess.recoveryCode || '';
      const info = await checkUsername(sess.username);
      const activeSalt = newPassword ? generateSaltB64() : (info.authSalt || generateSaltB64());

      if (newPassword) {
        if (newPassword.length < 6) return { ok: false, error: 'Password must be at least 6 characters.' };
        const pwKeys = await deriveSecretKeys(newPassword, activeSalt, 'password');
        payload.newAuthSalt = activeSalt;
        payload.newAuthProof = pwKeys.proof;
        payload.newWrappedKeyPw = await encryptWithKey({ k: sess.vaultKey }, pwKeys.wrapKey);

        // Refresh recovery code under new salt so it always stays valid
        freshRecoveryCode = generateRecoveryCode();
        const recKeys = await deriveSecretKeys(normalizeRecoveryCode(freshRecoveryCode), activeSalt, 'recovery');
        payload.newRecoveryProof = recKeys.proof;
        payload.newWrappedKeyRec = await encryptWithKey({ k: sess.vaultKey }, recKeys.wrapKey);
      }

      const cleanQ = String(secQuestion || '').trim().slice(0, 140);
      const cleanA = normalizeSecAnswer(secAnswer);
      if (cleanQ && cleanA) {
        const secKeys = await deriveSecretKeys(cleanA, activeSalt, 'secq');
        payload.secQuestion = cleanQ;
        payload.secProof = secKeys.proof;
        payload.wrappedKeySec = await encryptWithKey({ k: sess.vaultKey }, secKeys.wrapKey);
      }

      if (Object.keys(payload).length === 0) {
        return { ok: false, error: 'Nothing to update.' };
      }

      const res = await fetch(`${apiUrl}/auth/update-credentials`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${sess.sessionToken}`
        },
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: json.error || 'Could not update account.' };

      if (freshRecoveryCode) sess.recoveryCode = freshRecoveryCode;
      if (cleanQ && cleanA) sess.secQuestion = cleanQ;
      saveAccountSession(sess);
      onAuthChange?.();
      return { ok: true, recoveryCode: freshRecoveryCode };
    } catch {
      return { ok: false, error: 'Could not reach server — check your connection.' };
    }
  }

  async function logout() {
    const sess = loadAccountSession();
    if (sess) {
      fetch(`${apiUrl}/auth/logout`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${sess.sessionToken}` }
      }).catch(() => {});
    }
    saveAccountSession(null);
    onAuthChange?.();
    showToast('Signed out. Your local data stays safe on this device.');
  }

  // --- Direct @username Link Requests ---
  async function sendLinkRequest(toUsername, requestRole, channelKey) {
    const sess = loadAccountSession();
    if (!sess) return { ok: false, error: 'Sign in with an account to connect by @username.' };
    try {
      const res = await fetch(`${apiUrl}/links/request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${sess.sessionToken}`
        },
        body: JSON.stringify({ toUsername, requestRole, channelKey })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: json.error || 'Could not send request.' };
      return { ok: true, ...json };
    } catch {
      return { ok: false, error: 'Could not reach server — check your connection.' };
    }
  }

  async function fetchIncomingLinkRequests() {
    const sess = loadAccountSession();
    if (!sess) return [];
    try {
      const res = await fetch(`${apiUrl}/links/requests`, {
        headers: { 'Authorization': `Bearer ${sess.sessionToken}` }
      });
      if (!res.ok) return [];
      const json = await res.json();
      return Array.isArray(json.requests) ? json.requests : [];
    } catch {
      return [];
    }
  }

  async function respondToLinkRequest(requestId, accept) {
    const sess = loadAccountSession();
    if (!sess) return { ok: false, error: 'Sign in required.' };
    try {
      const res = await fetch(`${apiUrl}/links/requests/${requestId}/respond`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${sess.sessionToken}`
        },
        body: JSON.stringify({ accept: Boolean(accept) })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: json.error || 'Could not respond to request.' };
      return { ok: true, ...json };
    } catch {
      return { ok: false, error: 'Could not reach server — check your connection.' };
    }
  }

  return {
    isSignedIn: () => Boolean(loadAccountSession()),
    getSession: loadAccountSession,
    checkUsername,
    register,
    login,
    recoverPassword,
    updateCredentialsFromSignedInDevice,
    logout,
    pushVault,
    pullVault,
    scheduleVaultPush,
    sendLinkRequest,
    fetchIncomingLinkRequests,
    respondToLinkRequest
  };
}
