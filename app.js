import {
  bytesToBase64Url,
  base64UrlToBytes,
  encodeBase64Url,
  decodeBase64Url,
  compressToBase64Url,
  decompressFromBase64Url,
  hashPin,
  generateChannelKeyB64,
  encryptForShare,
  encryptWithKey,
  decryptFromShare
} from './js/crypto.js?v=127';
import {
  downloadFile,
  exportPrayerReminderIcs as exportPrayerIcsFile,
  exportConfessionReminderIcs as exportConfessionIcsFile
} from './js/reminders.js?v=127';
import { createRitualController } from './js/ritual.js?v=127';
import { createDeviceSyncController, parseSyncKeyString } from './js/sync.js?v=127';
import { createAccountController } from './js/auth.js?v=127';
import { renderQrToCanvas } from './js/qr.js?v=127';
import { createGuideController } from './js/guide.js?v=127';
import {
  ensurePastorFlockRoom,
  syncPastorFlockRoomToAllAcolytes,
  fetchFlockBoardPosts,
  publishConfessionToFlock,
  removeConfessionFromFlock,
  publishPastorAnnouncement,
  toggleFlockPostAmen,
  deleteFlockPostAsPastor
} from './js/flock-board.js?v=127';
import {
  getDailyGreeting,
  getPastorGreeting,
  getConfessionNudge,
  getCalendarEncourage,
  getActionToast
} from './js/voice.js?v=127';

(() => {
  const STORAGE_KEY = 'the_boibible_v2';
  const LEGACY_STORAGE_KEY = 'selah_prayer_app_v1';
  const SHARE_API_URL = 'https://boibible-share.troubull91.workers.dev';

  const BASE = window.BOIBIBLE_BASE || { version: 1, prayers: [], affirmations: [] };
  const THEMES = ['cobalt', 'blackout', 'leather'];
  const THEME_LABELS = {
    cobalt: 'Midnight Cobalt',
    blackout: 'Deep Blackout',
    leather: 'Leather-Bound'
  };
  const THEME_META_COLORS = {
    cobalt: '#090B10',
    blackout: '#000000',
    leather: '#120D0A'
  };

  function normalizeTheme(t) {
    return THEMES.includes(t) ? t : 'cobalt';
  }

  const DEFAULT_STATE = {
    baseVersion: 0,
    dismissedBaseIds: [],
    deletedIds: [],
    prayers: [],
    affirmations: [],
    confessions: [],
    checkins: {},
    mantraProgress: {}, // { 'YYYY-MM-DD': { [affId]: count } }
    usageSeconds: {}, // { 'YYYY-MM-DD': activeSeconds }
    pastorLinks: [], // Acolyte -> Pastors [{ channelId, key, ownerToken, myAlias, pastorAlias, shareReflections, linkedAt, lastSyncedAt, flockRoom }]
    flockLinks: [], // Pastor -> Acolytes [{ channelId, key, pastorToken, acolyteAlias, myPastorName, linkedAt }] (credentials only)
    myFlockRoom: null, // Pastor's own encrypted Flock Community Room { flockId, flockKey, pastorToken, memberToken, createdAt }
    settings: {
      theme: 'cobalt', // 'cobalt' | 'blackout'
      fontSize: 'normal',
      rotation: 'cycle',
      userName: '',
      role: 'acolyte', // 'acolyte' | 'pastor' | 'both'
      roleChosen: false,
      usageGoalMinutes: 5,
      lastCalendarSeenGoalKey: '',
      haptics: true,
      bannerDismissed: false,
      autoBlank: true,
      publicReading: false,
      pinHash: null,
      prayerReminderTime: '08:00',
      confessionCadence: 'every3', // 'off' | 'daily' | 'every3' | 'weekly'
      confessionDay: 'SU',
      confessionReminderTime: '21:00',
      browserNotifsEnabled: false,
      lastNudgeDismissedKey: ''
    }
  };

  // --- Runtime State ---
  let state = loadAndSyncState();
  let currentView = 'today';
  let currentPrayersSubtab = 'prayers'; // 'prayers' | 'micro'
  let currentConfessionsSubtab = 'confessions'; // 'confessions' | 'penance'
  let penanceStatusFilter = 'pending'; // 'pending' | 'done' | 'all'
  let todayOffset = 0;
  let mantraOffset = 0;
  let activeTagFilter = 'All';
  let activeAuthorFilter = 'All';
  let activePrayerSort = 'custom'; // 'custom' | 'favorites' | 'author' | 'title' | 'newest' | 'oldest'
  let favoritesOnlyFilter = false;
  let activeReflectionPeriod = (() => {
    const h = new Date().getHours();
    if (h < 12) return 'morning';
    if (h < 17) return 'midday';
    return 'night';
  })();
  let pendingCardSave = null; // { blob, objectUrl, filename, title }
  let prayerSearchQuery = '';
  let affirmationSearchQuery = '';
  let confessionStatusFilter = 'all';
  let saveTimer = null;
  let toastTimer = null;
  let pendingSharedPrayer = null;
  let pendingSharedConfession = null;
  let pendingSharedPenance = null;
  let pendingPastorInvite = null;
  let pendingAcolyteInvite = null;

  // Pastor Link & RAM-Only Flock Runtime State (never persisted to localStorage)
  let activePastorTab = 'pastors'; // 'pastors' | 'flock'
  const flockStatusCache = new Map(); // channelId -> { status, updatedAt, error, loading }
  const flockBoardCache = new Map(); // flockId -> { posts, loading, error }
  const expandedFlockIds = new Set();
  const selectedFlockDayMap = new Map(); // channelId -> 'YYYY-MM-DD'
  let pastorInboxItems = []; // [{ channelId, pastorAlias, itemId, data, createdAt }]
  let pastorConfFilter = 'needs'; // 'needs' | 'pending' | 'done' | 'all'
  let currentPastorConfSubtab = 'private'; // 'private' | 'board'
  let activeFlockBoardKey = null; // channelId of Pastor or 'mine'
  let pendingSendLibraryItem = null; // { kind: 'prayer'|'verse', title, tag, body, targetReps }
  let pastorSyncTimer = null;
  let suppressSyncPush = false;
  let isResettingData = false;
  let deviceSync = null;
  let accountCtrl = null;
  let incomingLinkRequests = [];

  // PIN Overlay Runtime State
  let pinMode = null; // 'unlock' | 'set-first' | 'set-confirm'
  let pinBuffer = '';
  let pinFirstEntry = '';
  let sessionUnlocked = !state.settings.pinHash;

  // Usage Calendar Runtime State
  const _initNow = new Date();
  let calendarViewYear = _initNow.getFullYear();
  let calendarViewMonth = _initNow.getMonth();
  let selectedCalendarKey = getTodayKey(_initNow);
  let activeDateKey = getTodayKey(_initNow);
  let lastUsageTick = Date.now();
  let unsavedUsageSec = 0;

  // --- Date Helpers ---
  function getTodayKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getLocalDayNumber(date = new Date()) {
    return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  }

  function formatFullDate(date = new Date()) {
    const weekday = date.toLocaleDateString(undefined, { weekday: 'long' });
    const monthDay = date.toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
    return `${weekday} · ${monthDay}`;
  }

  function formatKeyDate(key) {
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }

  function formatTimestamp(ts) {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  function getDisplayUserName() {
    if (state.settings?.publicReading) return '';
    return String(state.settings?.userName || '').trim();
  }

  function didMissYesterday(date = new Date()) {
    const todayKey = getTodayKey(date);
    const yest = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
    const yestKey = getTodayKey(yest);
    const allCheckedKeys = Object.keys(state.checkins || {}).filter((k) => state.checkins[k]?.checked);
    const hasEarlierHistory = allCheckedKeys.some((k) => k < yestKey);
    const checkedYesterday = Boolean(state.checkins?.[yestKey]?.checked);
    return hasEarlierHistory && !checkedYesterday && !state.checkins?.[todayKey]?.checked;
  }

  function getGreeting(date = new Date()) {
    const todayKey = getTodayKey(date);
    return getDailyGreeting({
      date,
      dayNumber: getLocalDayNumber(date),
      name: getDisplayUserName(),
      missedYesterday: didMissYesterday(date),
      prayedToday: Boolean(state.checkins?.[todayKey]?.checked)
    });
  }

  // --- Persistence & Non-Destructive Base Content Sync ---
  function loadAndSyncState() {
    let loaded = null;
    try {
      const rawV2 = localStorage.getItem(STORAGE_KEY);
      if (rawV2) {
        loaded = JSON.parse(rawV2);
      } else {
        const rawV1 = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (rawV1) {
          const v1 = JSON.parse(rawV1);
          loaded = {
            prayers: Array.isArray(v1.prayers) ? v1.prayers.filter((p) => !p.isExample) : [],
            checkins: v1.checkins && typeof v1.checkins === 'object' ? v1.checkins : {},
            settings: {
              fontSize: v1.settings?.fontSize || 'normal',
              rotation: v1.settings?.rotation || 'cycle'
            }
          };
        }
      }
    } catch {
      loaded = null;
    }

    const merged = {
      ...structuredClone(DEFAULT_STATE),
      ...(loaded || {}),
      dismissedBaseIds: Array.isArray(loaded?.dismissedBaseIds) ? loaded.dismissedBaseIds : [],
      deletedIds: Array.isArray(loaded?.deletedIds) ? loaded.deletedIds : [],
      prayers: Array.isArray(loaded?.prayers) ? loaded.prayers : [],
      affirmations: Array.isArray(loaded?.affirmations) ? loaded.affirmations : [],
      confessions: Array.isArray(loaded?.confessions) ? loaded.confessions : [],
      checkins: loaded?.checkins && typeof loaded.checkins === 'object' ? loaded.checkins : {},
      mantraProgress: loaded?.mantraProgress && typeof loaded.mantraProgress === 'object' ? loaded.mantraProgress : {},
      usageSeconds: loaded?.usageSeconds && typeof loaded.usageSeconds === 'object' ? loaded.usageSeconds : {},
      pastorLinks: Array.isArray(loaded?.pastorLinks) ? loaded.pastorLinks : [],
      flockLinks: Array.isArray(loaded?.flockLinks) ? loaded.flockLinks : [],
      myFlockRoom: loaded?.myFlockRoom && loaded.myFlockRoom.flockId ? loaded.myFlockRoom : null,
      settings: {
        ...DEFAULT_STATE.settings,
        ...(loaded?.settings || {})
      }
    };

    // Normalize legacy themes if imported
    merged.settings.theme = normalizeTheme(merged.settings.theme);

    // Existing users upgrading to v3.3 skip first-boot role picker automatically
    if (loaded && typeof loaded.settings?.roleChosen !== 'boolean') {
      merged.settings.roleChosen = true;
      if (!['acolyte', 'pastor', 'both'].includes(merged.settings.role)) {
        merged.settings.role = merged.flockLinks.length > 0 ? 'both' : 'acolyte';
      }
    }

    // Non-destructive merge of BASE prayers & affirmations
    const dismissed = new Set(merged.dismissedBaseIds);
    const isNewBaseVersion = (merged.baseVersion || 0) < (BASE.version || 1);

    if (isNewBaseVersion) {
      const currentBasePrayerIds = new Set((BASE.prayers || []).map((p) => p.id));
      const currentBaseAffIds = new Set((BASE.affirmations || []).map((a) => a.id));
      merged.prayers = merged.prayers.filter((p) => !(p.isBase && p.isPlaceholder && !currentBasePrayerIds.has(p.id)));
      merged.affirmations = merged.affirmations.filter((a) => !(a.isBase && a.isPlaceholder && !currentBaseAffIds.has(a.id)));
    }

    (BASE.prayers || []).forEach((bp, idx) => {
      if (dismissed.has(bp.id)) return;
      const existingIdx = merged.prayers.findIndex((p) => p.id === bp.id);
      if (existingIdx === -1) {
        merged.prayers.push({
          ...bp,
          createdAt: Date.now() - (1000 * (10 - idx)),
          updatedAt: Date.now() - (1000 * (10 - idx))
        });
      } else if (isNewBaseVersion && merged.prayers[existingIdx].isPlaceholder) {
        // Refresh unedited placeholder text when base version advances
        merged.prayers[existingIdx] = {
          ...merged.prayers[existingIdx],
          ...bp,
          updatedAt: Date.now()
        };
      }
    });

    const PREV_V3_VERSES = new Set([
      'I own my mistakes and strive to serve better',
      'Discipline brings me peace, structure sets my mind free',
      'Remove pride and resistance. Help me live only to serve, please, and provide'
    ]);

    (BASE.affirmations || []).forEach((ba, idx) => {
      if (dismissed.has(ba.id)) return;
      const existingIdx = merged.affirmations.findIndex((a) => a.id === ba.id);
      if (existingIdx === -1) {
        merged.affirmations.push({
          ...ba,
          targetReps: ba.targetReps || 5,
          createdAt: Date.now() - (1000 * (10 - idx)),
          updatedAt: Date.now() - (1000 * (10 - idx))
        });
      } else if (
        isNewBaseVersion &&
        (merged.affirmations[existingIdx].isPlaceholder || PREV_V3_VERSES.has(merged.affirmations[existingIdx].text))
      ) {
        merged.affirmations[existingIdx] = {
          ...merged.affirmations[existingIdx],
          ...ba,
          targetReps: ba.targetReps || 5,
          updatedAt: Date.now()
        };
      }
    });

    merged.baseVersion = BASE.version || 1;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage quota issues on initial load
    }
    return merged;
  }

  function recordDeletedId(id) {
    if (!id) return;
    if (!Array.isArray(state.deletedIds)) state.deletedIds = [];
    if (!state.deletedIds.includes(id)) {
      state.deletedIds.push(id);
      if (state.deletedIds.length > 500) state.deletedIds = state.deletedIds.slice(-500);
    }
  }

  function saveState({ skipDeviceSync = false } = {}) {
    if (isResettingData) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if (!skipDeviceSync && !suppressSyncPush) {
      if (accountCtrl?.isSignedIn()) {
        accountCtrl.scheduleVaultPush();
      } else if (deviceSync) {
        deviceSync.schedulePush();
      }
    }
  }

  function pushCloudSyncNow() {
    if (accountCtrl?.isSignedIn()) {
      accountCtrl.pushVault(false);
    } else {
      deviceSync?.push(false);
    }
  }

  function generateId(prefix = 'id') {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  // --- Toast ---
  function showToast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2600);
  }

  // --- Daily Rotation ---
  function getActivePrayers() {
    const active = state.prayers.filter((p) => p.active !== false);
    return active.length > 0 ? active : state.prayers;
  }

  function getActiveAffirmations() {
    const active = state.affirmations.filter((a) => a.active !== false);
    return active.length > 0 ? active : state.affirmations;
  }

  function getDeterministicDailyIndex(count, salt = 0x5f3759df, shuffle = false) {
    if (count <= 1) return 0;
    const dayNum = getLocalDayNumber();
    if (shuffle) {
      let x = ((dayNum ^ salt) >>> 0);
      x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
      x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
      x = (x ^ (x >>> 16)) >>> 0;
      return x % count;
    }
    return ((dayNum % count) + count) % count;
  }

  function getDisplayedTodayPrayer() {
    const list = getActivePrayers();
    if (list.length === 0) return { prayer: null, index: 0, total: 0 };
    const base = getDeterministicDailyIndex(list.length, 0x5f3759df, state.settings.rotation === 'shuffle');
    const idx = (((base + todayOffset) % list.length) + list.length) % list.length;
    return { prayer: list[idx], index: idx, total: list.length };
  }

  function getDisplayedTodayMantra() {
    const list = getActiveAffirmations();
    if (list.length === 0) return null;
    const base = getDeterministicDailyIndex(list.length, 0x2c1b3c6d, true);
    const idx = (((base + mantraOffset) % list.length) + list.length) % list.length;
    return list[idx];
  }

  // --- Streak / Rhythm ---
  function isDayGoalMet(key) {
    return Boolean(state.checkins?.[key]?.checked) && getUsageSecondsForKey(key) >= getDailyUsageGoalSeconds();
  }

  function computeRhythm() {
    const allKeys = new Set([
      ...Object.keys(state.checkins || {}),
      ...Object.keys(state.usageSeconds || {})
    ]);
    const checkedSet = new Set(Array.from(allKeys).filter((k) => isDayGoalMet(k)));
    const total = checkedSet.size;

    const today = new Date();
    const todayKey = getTodayKey(today);
    const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    if (!checkedSet.has(todayKey)) {
      cursor.setDate(cursor.getDate() - 1);
    }

    let streak = 0;
    while (checkedSet.has(getTodayKey(cursor))) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }

    const week = [];
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      const key = getTodayKey(dt);
      const label = dt.toLocaleDateString(undefined, { weekday: 'narrow' });
      week.push({ key, label, isToday: i === 0, done: checkedSet.has(key) });
    }

    return { streak, total, week };
  }

  const PUBLIC_FAVICON = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#111520"/><path d="M18 18h10a6 6 0 0 1 4 2 6 6 0 0 1 4-2h10v28H36a5 5 0 0 0-4 2 5 5 0 0 0-4-2H18z" fill="none" stroke="#94A3B8" stroke-width="3.5" stroke-linejoin="round"/></svg>'
  );

  // Display-only Public Reading Mode filter (never mutates saved prayers)
  const PUBLIC_REPLACEMENTS = [
    [/\bomega\s+faggots?\b/gi, 'humble servant'],
    [/\bfaggots\b/gi, 'servants'],
    [/\bfaggot\b/gi, 'servant'],
    [/\bfags\b/gi, 'servants'],
    [/\bfag\b/gi, 'servant'],
    [/\bpigs\b/gi, 'servants'],
    [/\bpig\b/gi, 'servant'],
    [/\bholes\b/gi, 'spirit'],
    [/\bhole\b/gi, 'self'],
    [/\bsirs\b/gi, 'guides'],
    [/\bsir\b/gi, 'guide'],
    [/\bmasters\b/gi, 'mentors'],
    [/\bmaster\b/gi, 'mentor'],
    [/\bdaddy\b/gi, 'guide']
  ];

  function matchCase(replacement, original) {
    if (original === original.toUpperCase() && original !== original.toLowerCase()) {
      return replacement.toUpperCase();
    }
    if (original[0] && original[0] === original[0].toUpperCase()) {
      return replacement[0].toUpperCase() + replacement.slice(1);
    }
    return replacement;
  }

  function displayPublic(text) {
    const str = String(text || '');
    if (!state.settings.publicReading) return str;
    return PUBLIC_REPLACEMENTS.reduce(
      (acc, [regex, repl]) => acc.replace(regex, (m) => matchCase(repl, m)),
      str
    );
  }

  // --- Appearance ---
  function applyAppearance() {
    const theme = normalizeTheme(state.settings.theme);
    const isPublic = Boolean(state.settings.publicReading);
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-font-size', state.settings.fontSize || 'normal');
    document.documentElement.setAttribute('data-public', isPublic ? 'true' : 'false');

    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', THEME_META_COLORS[theme] || '#090B10');

    document.title = isPublic ? 'Daily Devotions' : 'Devote — Daily Prayer & Devotion';
    document.getElementById('brand-name').textContent = isPublic ? 'Daily Devotions' : 'Devote';
    const favicon = document.getElementById('app-favicon');
    if (favicon) favicon.setAttribute('href', isPublic ? PUBLIC_FAVICON : './icon.svg?v=28');

    const pubBtn = document.getElementById('btn-public-toggle');
    if (pubBtn) {
      pubBtn.setAttribute('aria-pressed', String(isPublic));
      pubBtn.title = isPublic ? 'Public Reading Mode ON (click to turn off)' : 'Toggle Public Reading Mode';
    }

    document.getElementById('btn-lock-now').hidden = !state.settings.pinHash;
  }

  // --- Overdue Confession Nudge ---
  function isConfessionOverdue() {
    const cadence = state.settings.confessionCadence;
    if (!cadence || cadence === 'off') return false;
    const todayKey = getTodayKey();
    if (state.settings.lastNudgeDismissedKey === todayKey) return false;

    const daysThreshold = cadence === 'daily' ? 1 : cadence === 'every3' ? 3 : 7;
    if (state.confessions.length === 0) return false;

    const latestTs = Math.max(...state.confessions.map((c) => c.updatedAt || c.createdAt || 0));
    const daysSince = (Date.now() - latestTs) / 86400000;
    const hasCarried = state.confessions.some((c) => c.status === 'carried');
    return daysSince >= daysThreshold || (hasCarried && daysSince >= Math.max(1, daysThreshold - 1));
  }

  function renderBanners() {
    // Starter / Placeholder banner
    const starterBanner = document.getElementById('starter-banner');
    const hasPlaceholders = state.prayers.some((p) => p.isPlaceholder) || state.affirmations.some((a) => a.isPlaceholder);
    starterBanner.hidden = !hasPlaceholders || state.settings.bannerDismissed;

    // Overdue confession nudge
    const nudgeBanner = document.getElementById('confession-nudge-banner');
    const carriedCount = state.confessions.filter((c) => c.status === 'carried').length;
    if (isConfessionOverdue()) {
      nudgeBanner.hidden = false;
      const nudgeLine = getConfessionNudge(getLocalDayNumber());
      document.getElementById('confession-nudge-text').textContent =
        carriedCount > 0
          ? `You have ${carriedCount} carried confession${carriedCount === 1 ? '' : 's'} waiting. ${nudgeLine}`
          : nudgeLine;
    } else {
      nudgeBanner.hidden = true;
    }

    // Shared prayer import banner
    const shareBanner = document.getElementById('share-import-banner');
    if (pendingSharedPrayer) {
      shareBanner.hidden = false;
      const label = pendingSharedPrayer.kind === 'micro'
        ? `“${pendingSharedPrayer.body.slice(0, 48)}${pendingSharedPrayer.body.length > 48 ? '…' : ''}”`
        : `"${pendingSharedPrayer.title}"`;
      document.getElementById('share-import-title').textContent = label;
    } else {
      shareBanner.hidden = true;
    }
  }

  // --- Role Layout (Acolyte / Pastor / Both) ---
  function getAppRole() {
    const r = state.settings?.role;
    return ['acolyte', 'pastor', 'both'].includes(r) ? r : 'acolyte';
  }

  function applyRoleLayout() {
    const role = getAppRole();
    const isPastorOnly = role === 'pastor';
    const isBoth = role === 'both';

    const tabToday = document.getElementById('nav-tab-today');
    const tabFlock = document.getElementById('nav-tab-flock');
    const tabPrayers = document.getElementById('nav-tab-prayers');
    const tabConf = document.getElementById('nav-tab-confessions');
    const tabPastorConf = document.getElementById('nav-tab-pastor-confessions');
    const tabJournal = document.getElementById('nav-tab-journal');

    if (tabToday) tabToday.hidden = isPastorOnly;
    if (tabFlock) tabFlock.hidden = role === 'acolyte';
    if (tabPrayers) tabPrayers.textContent = isPastorOnly ? 'Library' : 'Prayers';
    if (tabConf) tabConf.hidden = isPastorOnly;
    if (tabPastorConf) tabPastorConf.hidden = !isPastorOnly;
    if (tabJournal) tabJournal.hidden = isPastorOnly;

    // Top-right icons: pure Pastor mode hides personal Calendar & Shield modal button (Flock is main tab)
    const calBtn = document.getElementById('btn-usage-calendar');
    const shieldBtn = document.getElementById('btn-pastor-link');
    if (calBtn) calBtn.hidden = isPastorOnly;
    if (shieldBtn) shieldBtn.hidden = isPastorOnly;

    // Ensure currentView is valid for the active role
    const allowedViews = isPastorOnly
      ? ['flock', 'prayers', 'pastor-confessions']
      : isBoth
      ? ['today', 'flock', 'prayers', 'confessions', 'journal']
      : ['today', 'prayers', 'confessions', 'journal'];

    if (!allowedViews.includes(currentView)) {
      switchView(isPastorOnly ? 'flock' : 'today');
    }
  }

  // --- Rendering ---
  function renderAll() {
    applyAppearance();
    applyRoleLayout();
    renderBanners();
    renderNavBadges();
    renderToday();
    renderLibrary();
    renderConfessions();
    renderJournal();
    renderFlockPage();
    renderPastorConfessions();
    syncSettingsUI();
    updateCalendarGoalDot();
    const calModal = document.getElementById('calendar-modal');
    if (calModal && !calModal.hidden) renderUsageCalendar();
  }

  function renderNavBadges() {
    const carried = state.confessions.filter((c) => c.status === 'carried').length;
    const badge = document.getElementById('nav-confessions-badge');
    badge.hidden = carried === 0;
    badge.textContent = String(carried);
  }

  function renderToday() {
    document.getElementById('today-greeting').textContent = getGreeting();
    document.getElementById('today-date').textContent = formatFullDate();

    const { prayer, index, total } = getDisplayedTodayPrayer();
    const card = document.getElementById('today-prayer-card');
    const empty = document.getElementById('today-empty');
    const quietBtn = document.getElementById('btn-quiet-mode');

    if (!prayer) {
      card.hidden = true;
      empty.hidden = false;
      quietBtn.hidden = true;
    } else {
      card.hidden = false;
      empty.hidden = true;
      quietBtn.hidden = false;

      document.getElementById('today-prayer-tag').textContent = prayer.tag || 'Daily Prayer';
      const todayAssigned = document.getElementById('today-prayer-assigned');
      if (prayer.assignedBy) {
        todayAssigned.textContent = `Assigned by ${displayPublic(prayer.assignedBy)}`;
        todayAssigned.hidden = false;
      } else {
        todayAssigned.hidden = true;
      }
      document.getElementById('today-prayer-title').textContent = displayPublic(prayer.title);
      document.getElementById('today-prayer-body').textContent = displayPublic(prayer.body);

      const switcher = document.getElementById('prayer-switcher');
      switcher.hidden = total <= 1;
      document.getElementById('today-prayer-counter').textContent = `${index + 1} of ${total}`;

      document.getElementById('quiet-tag').textContent = prayer.tag || 'Daily Prayer';
      const quietAssigned = document.getElementById('quiet-assigned');
      if (prayer.assignedBy) {
        quietAssigned.textContent = `Assigned by ${displayPublic(prayer.assignedBy)}`;
        quietAssigned.hidden = false;
      } else {
        quietAssigned.hidden = true;
      }
      document.getElementById('quiet-title').textContent = displayPublic(prayer.title);
      document.getElementById('quiet-body').textContent = displayPublic(prayer.body);
    }

    // Check-in & Favorite button state (per-prayer so multiple prayers can be marked read each day)
    const todayKey = getTodayKey();
    const todayEntry = state.checkins[todayKey];
    const isDone = prayer ? isPrayerReadInEntry(todayEntry, prayer) : Boolean(todayEntry?.checked);
    updateCheckinButton(document.getElementById('btn-checkin'), isDone);
    updateCheckinButton(document.getElementById('btn-quiet-checkin'), isDone);
    const todayFavBtn = document.getElementById('btn-fav-today-prayer');
    if (todayFavBtn && prayer) {
      const isFav = Boolean(prayer.favorite);
      todayFavBtn.textContent = isFav ? '★' : '☆';
      todayFavBtn.classList.toggle('is-fav', isFav);
      todayFavBtn.setAttribute('aria-pressed', String(isFav));
      todayFavBtn.title = isFav ? 'Remove from favorites' : 'Add to favorites';
    }

    // Begin Service button completed indicator
    const serviceBtn = document.getElementById('btn-begin-ritual');
    if (serviceBtn) {
      const svcCount = Number(todayEntry?.servicesCompleted) || 0;
      serviceBtn.classList.toggle('is-service-done', svcCount > 0);
      serviceBtn.textContent = svcCount === 0
        ? 'Begin Service'
        : (svcCount === 1 ? 'Service Done ✓' : `Service ✓ (${svcCount})`);
    }

    // Daily Micro-Prayer / Mantra card
    renderTodayMantra();

    // Rhythm strip
    renderRhythmStrip();

    // Multi-period Reflection input (Morning / Midday / Night)
    renderTodayReflectionEditor(todayEntry);
  }

  function renderRhythmStrip() {
    const { streak, total: totalDays, week } = computeRhythm();
    const streakEl = document.getElementById('stat-streak');
    const totalEl = document.getElementById('stat-total');
    const weekContainer = document.getElementById('week-dots');
    if (streakEl) streakEl.textContent = String(streak);
    if (totalEl) totalEl.textContent = String(totalDays);
    if (!weekContainer) return;
    weekContainer.innerHTML = '';
    week.forEach((day) => {
      const col = document.createElement('div');
      col.className = 'day-dot-col';
      col.title = `${formatKeyDate(day.key)}${day.done ? ' — Completed' : ''}`;
      col.innerHTML = `
        <span class="day-dot-label">${day.label}</span>
        <span class="day-dot ${day.isToday ? 'is-today' : ''} ${day.done ? 'is-done' : ''}"></span>
      `;
      weekContainer.appendChild(col);
    });
  }

  function getDefaultReflectionPeriod() {
    const h = new Date().getHours();
    if (h < 12) return 'morning';
    if (h < 17) return 'midday';
    return 'night';
  }

  function getCheckinNotesMap(entry) {
    if (entry && entry.notes && typeof entry.notes === 'object') {
      return {
        morning: String(entry.notes.morning || ''),
        midday: String(entry.notes.midday || ''),
        night: String(entry.notes.night || '')
      };
    }
    const legacy = String(entry?.note || '');
    const map = { morning: '', midday: '', night: '' };
    if (legacy) {
      map[activeReflectionPeriod || getDefaultReflectionPeriod()] = legacy;
    }
    return map;
  }

  function composeCombinedNote(notesMap) {
    const parts = [];
    const labels = [
      ['morning', 'Morning'],
      ['midday', 'Midday'],
      ['night', 'Night']
    ];
    labels.forEach(([key, label]) => {
      const t = String(notesMap?.[key] || '').trim();
      if (t) parts.push({ label, text: t });
    });
    if (parts.length === 0) return '';
    if (parts.length === 1) return parts[0].text;
    return parts.map((p) => `${p.label}: ${p.text}`).join('\n\n');
  }

  function renderTodayReflectionEditor(todayEntry = state.checkins[getTodayKey()]) {
    const notesMap = getCheckinNotesMap(todayEntry);
    document.querySelectorAll('#reflection-period-tabs [data-refl-period]').forEach((btn) => {
      const p = btn.dataset.reflPeriod;
      const isActive = p === activeReflectionPeriod;
      btn.classList.toggle('is-active', isActive);
      btn.classList.toggle('has-note', Boolean(notesMap[p] && notesMap[p].trim()));
      btn.setAttribute('aria-selected', String(isActive));
    });
    const input = document.getElementById('reflection-input');
    if (input) {
      const periodLabel = activeReflectionPeriod === 'morning' ? 'this morning' : activeReflectionPeriod === 'midday' ? 'midday' : 'tonight';
      input.placeholder = `Write a brief thought, intention, or check-in note for ${periodLabel}...`;
      if (document.activeElement !== input) {
        input.value = notesMap[activeReflectionPeriod] || '';
      }
    }
  }

  function renderTodayMantra() {
    const card = document.getElementById('today-mantra-card');
    const mantra = getDisplayedTodayMantra();
    if (!mantra) {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    const todayKey = getTodayKey();
    const target = Math.max(1, Number(mantra.targetReps) || 5);
    const count = Number(state.mantraProgress[todayKey]?.[mantra.id] || 0);
    const pct = Math.min(100, Math.round((count / target) * 100));
    const isComplete = count >= target;

    card.classList.toggle('is-complete', isComplete);
    document.getElementById('mantra-tag').textContent = mantra.tag || 'Affirmation';
    const mantraAssigned = document.getElementById('mantra-assigned');
    if (mantra.assignedBy) {
      mantraAssigned.textContent = `Assigned by ${displayPublic(mantra.assignedBy)}`;
      mantraAssigned.hidden = false;
    } else {
      mantraAssigned.hidden = true;
    }
    document.getElementById('mantra-text').textContent = `“${displayPublic(mantra.text)}”`;
    document.getElementById('mantra-count').textContent = `${count} / ${target}`;
    document.getElementById('mantra-hint').textContent = isComplete
      ? '✓ Verse complete — tap to keep going'
      : 'Tap card to repeat';
    document.getElementById('mantra-progress-fill').style.width = `${pct}%`;
  }

  function updateCheckinButton(btn, isDone) {
    if (!btn) return;
    btn.classList.toggle('is-done', isDone);
    btn.querySelector('.checkin-icon').textContent = isDone ? '✓' : '○';
    btn.querySelector('.checkin-label').textContent = isDone ? 'Read today' : 'Mark as read today';
  }

  // --- Prayers & Micro-Prayers Sub-Tabs ---
  function renderLibrary() {
    const isMicro = currentPrayersSubtab === 'micro';
    document.querySelectorAll('.sub-tab').forEach((tab) => {
      const active = tab.dataset.subtab === currentPrayersSubtab;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });

    document.getElementById('subview-prayers').hidden = isMicro;
    document.getElementById('subview-micro').hidden = !isMicro;
    document.getElementById('btn-new-prayer').hidden = isMicro;
    document.getElementById('btn-new-affirmation').hidden = !isMicro;

    document.getElementById('prayers-view-title').textContent = isMicro ? 'Verses' : 'Your Prayers';
    document.getElementById('prayers-view-subtitle').textContent = isMicro
      ? 'Short daily verses with tap-to-repeat counters.'
      : 'Active prayers rotate automatically each day.';

    if (isMicro) {
      renderAffirmationsList();
    } else {
      renderPrayersList();
    }
  }

  function closeAllCardMoreMenus() {
    document.querySelectorAll('.card-more-menu:not([hidden])').forEach((m) => {
      m.hidden = true;
      const btn = m.parentElement?.querySelector('.card-more-btn');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    });
  }

  function togglePrayerFavorite(prayerId) {
    const p = (state.prayers || []).find((x) => x.id === prayerId);
    if (!p) return;
    p.favorite = !p.favorite;
    p.updatedAt = Date.now();
    saveState();
    renderPrayersList();
    renderToday();
    showToast(p.favorite ? 'Added to Favorites.' : 'Removed from Favorites.');
  }

  function renderPrayersList() {
    // Populate Tag dropdown
    const tagSelect = document.getElementById('select-prayer-tag');
    const tags = ['All', ...Array.from(new Set(state.prayers.map((p) => p.tag).filter(Boolean))).sort((a, b) => a.localeCompare(b))];
    if (!tags.includes(activeTagFilter)) activeTagFilter = 'All';
    if (tagSelect) {
      tagSelect.innerHTML = tags
        .map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t === 'All' ? 'All Tags' : t)}</option>`)
        .join('');
      tagSelect.value = activeTagFilter;
    }

    // Populate Author dropdown
    const authorSelect = document.getElementById('select-prayer-author');
    const authors = Array.from(new Set(state.prayers.map((p) => (p.assignedBy || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
    const hasPersonal = state.prayers.some((p) => !(p.assignedBy || '').trim());
    const validAuthors = new Set(['All', ...authors, ...(hasPersonal ? ['__personal__'] : [])]);
    if (!validAuthors.has(activeAuthorFilter)) activeAuthorFilter = 'All';
    if (authorSelect) {
      const opts = [
        '<option value="All">All Authors</option>',
        ...authors.map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`),
        ...(hasPersonal ? ['<option value="__personal__">Personal / Unassigned</option>'] : [])
      ];
      authorSelect.innerHTML = opts.join('');
      authorSelect.value = activeAuthorFilter;
    }

    // Sync Sort dropdown & Favorites filter button
    const sortSelect = document.getElementById('select-prayer-sort');
    if (sortSelect) sortSelect.value = activePrayerSort;
    const favFilterBtn = document.getElementById('btn-filter-fav-prayers');
    if (favFilterBtn) {
      favFilterBtn.classList.toggle('is-active', favoritesOnlyFilter);
      favFilterBtn.setAttribute('aria-pressed', String(favoritesOnlyFilter));
    }

    const listEl = document.getElementById('prayers-list');
    listEl.innerHTML = '';

    const q = prayerSearchQuery.trim().toLowerCase();
    let filtered = state.prayers.filter((p) => {
      const matchesTag = activeTagFilter === 'All' || p.tag === activeTagFilter;
      const authorVal = (p.assignedBy || '').trim();
      const matchesAuthor =
        activeAuthorFilter === 'All' ||
        (activeAuthorFilter === '__personal__' ? !authorVal : authorVal === activeAuthorFilter);
      const matchesFav = !favoritesOnlyFilter || Boolean(p.favorite);
      const matchesQuery =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q) ||
        (p.tag || '').toLowerCase().includes(q) ||
        authorVal.toLowerCase().includes(q);
      return matchesTag && matchesAuthor && matchesFav && matchesQuery;
    });

    if (activePrayerSort === 'favorites') {
      filtered = [...filtered].sort((a, b) => (Number(Boolean(b.favorite)) - Number(Boolean(a.favorite))) || a.title.localeCompare(b.title));
    } else if (activePrayerSort === 'author') {
      filtered = [...filtered].sort((a, b) => {
        const aa = (a.assignedBy || 'zzz').toLowerCase();
        const bb = (b.assignedBy || 'zzz').toLowerCase();
        return aa.localeCompare(bb) || a.title.localeCompare(b.title);
      });
    } else if (activePrayerSort === 'title') {
      filtered = [...filtered].sort((a, b) => a.title.localeCompare(b.title));
    } else if (activePrayerSort === 'newest') {
      filtered = [...filtered].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } else if (activePrayerSort === 'oldest') {
      filtered = [...filtered].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    }

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-card">
          <h2>${state.prayers.length === 0 ? 'No prayers yet' : 'No matching prayers'}</h2>
          <p>${state.prayers.length === 0 ? 'Create your first personal prayer to start your daily rhythm.' : 'Try clearing your search or filter.'}</p>
        </div>
      `;
      return;
    }

    const canReorder = activePrayerSort === 'custom' && activeTagFilter === 'All' && activeAuthorFilter === 'All' && !favoritesOnlyFilter && !q;

    filtered.forEach((prayer) => {
      const realIndex = state.prayers.findIndex((p) => p.id === prayer.id);
      const card = document.createElement('article');
      card.className = `prayer-item ${prayer.active === false ? 'is-paused' : ''}`;

      const badges = [];
      if (prayer.tag) badges.push(`<span class="prayer-badge is-tag">${escapeHtml(prayer.tag)}</span>`);
      if (prayer.assignedBy) badges.push(`<span class="assigned-pill">Assigned by ${escapeHtml(prayer.assignedBy)}</span>`);
      if (prayer.isPlaceholder) badges.push(`<span class="prayer-badge">Placeholder</span>`);
      else if (prayer.isBase) badges.push(`<span class="prayer-badge">Base</span>`);
      if (prayer.active === false) badges.push(`<span class="prayer-badge">Paused</span>`);

      const canSendToFlock = getAppRole() !== 'acolyte';
      const isPastorOnly = getAppRole() === 'pastor';
      const isFav = Boolean(prayer.favorite);

      card.innerHTML = `
        <div class="prayer-item-top">
          <div class="prayer-item-title-row">
            <h2 class="prayer-item-title">${escapeHtml(displayPublic(prayer.title))}</h2>
            ${badges.join('')}
          </div>
        </div>
        <p class="prayer-item-preview">${escapeHtml(displayPublic(prayer.body))}</p>
        <div class="prayer-item-actions">
          <span></span>
          <div class="prayer-item-buttons">
            <button class="icon-btn icon-btn-sm fav-star-btn${isFav ? ' is-fav' : ''}" data-action="fav" type="button" title="${isFav ? 'Remove from favorites' : 'Add to favorites'}" aria-label="Toggle favorite" aria-pressed="${isFav ? 'true' : 'false'}">${isFav ? '★' : '☆'}</button>
            <div class="card-more-wrap">
              <button class="icon-btn icon-btn-sm card-more-btn" data-action="more" type="button" title="More options" aria-label="More prayer options" aria-expanded="false">⋯</button>
              <div class="card-more-menu" hidden>
                ${!isPastorOnly ? '<button class="card-more-item" data-action="read" type="button">Read Now</button>' : ''}
                <button class="card-more-item" data-action="edit" type="button">Edit</button>
                <button class="card-more-item" data-action="card" type="button">Save Card to Phone</button>
                <button class="card-more-item" data-action="share" type="button">Share Link</button>
                ${canSendToFlock ? '<button class="card-more-item" data-action="send-acolyte" type="button">Send to Acolyte</button>' : ''}
                ${canReorder ? `
                  <div class="card-more-divider"></div>
                  <button class="card-more-item" data-action="up" ${realIndex === 0 ? 'disabled' : ''} type="button">Move Up ↑</button>
                  <button class="card-more-item" data-action="down" ${realIndex === state.prayers.length - 1 ? 'disabled' : ''} type="button">Move Down ↓</button>
                ` : ''}
              </div>
            </div>
          </div>
        </div>
      `;

      const moreBtn = card.querySelector('[data-action="more"]');
      const moreMenu = card.querySelector('.card-more-menu');
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const wasOpen = !moreMenu.hidden;
        closeAllCardMoreMenus();
        moreMenu.hidden = wasOpen;
        moreBtn.setAttribute('aria-expanded', String(!wasOpen));
      });

      card.querySelector('[data-action="fav"]').addEventListener('click', () => togglePrayerFavorite(prayer.id));
      const sendBtn = card.querySelector('[data-action="send-acolyte"]');
      if (sendBtn) {
        sendBtn.addEventListener('click', () => {
          closeAllCardMoreMenus();
          openSendToAcolyteModal({
            kind: 'prayer',
            title: prayer.title,
            tag: prayer.tag || '',
            body: prayer.body
          });
        });
      }
      card.querySelector('[data-action="card"]').addEventListener('click', () => {
        closeAllCardMoreMenus();
        openCardSaveModal(prayer, 'prayer');
      });
      card.querySelector('[data-action="share"]').addEventListener('click', () => {
        closeAllCardMoreMenus();
        sharePrayerText(prayer);
      });
      card.querySelector('[data-action="edit"]').addEventListener('click', () => {
        closeAllCardMoreMenus();
        openPrayerModal(prayer);
      });
      const readBtn = card.querySelector('[data-action="read"]');
      if (readBtn) {
        readBtn.addEventListener('click', () => {
          closeAllCardMoreMenus();
          const activeList = getActivePrayers();
          const activeIdx = activeList.findIndex((p) => p.id === prayer.id);
          if (activeIdx !== -1) {
            const base = getDeterministicDailyIndex(activeList.length, 0x5f3759df, state.settings.rotation === 'shuffle');
            todayOffset = activeIdx - base;
          }
          switchView('today');
          renderToday();
        });
      }

      const upBtn = card.querySelector('[data-action="up"]');
      if (upBtn) upBtn.addEventListener('click', () => { closeAllCardMoreMenus(); moveItem(state.prayers, realIndex, -1); });
      const downBtn = card.querySelector('[data-action="down"]');
      if (downBtn) downBtn.addEventListener('click', () => { closeAllCardMoreMenus(); moveItem(state.prayers, realIndex, 1); });

      listEl.appendChild(card);
    });
  }

  function renderAffirmationsList() {
    const listEl = document.getElementById('affirmations-list');
    listEl.innerHTML = '';

    const q = affirmationSearchQuery.trim().toLowerCase();
    const filtered = state.affirmations.filter((a) => {
      return !q || a.text.toLowerCase().includes(q) || (a.tag || '').toLowerCase().includes(q) || (a.assignedBy || '').toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-card">
          <h2>${state.affirmations.length === 0 ? 'No verses yet' : 'No matching verses'}</h2>
          <p>Add short daily verses to repeat on your Today screen.</p>
        </div>
      `;
      return;
    }

    const canReorder = !q;

    filtered.forEach((aff) => {
      const realIndex = state.affirmations.findIndex((a) => a.id === aff.id);
      const card = document.createElement('article');
      card.className = `prayer-item ${aff.active === false ? 'is-paused' : ''}`;

      const badges = [];
      if (aff.tag) badges.push(`<span class="prayer-badge is-tag">${escapeHtml(aff.tag)}</span>`);
      if (aff.assignedBy) badges.push(`<span class="assigned-pill">Assigned by ${escapeHtml(aff.assignedBy)}</span>`);
      badges.push(`<span class="prayer-badge">${aff.targetReps || 5}× reps</span>`);
      if (aff.isPlaceholder) badges.push(`<span class="prayer-badge">Placeholder</span>`);
      if (aff.active === false) badges.push(`<span class="prayer-badge">Paused</span>`);

      const canSendToFlock = getAppRole() !== 'acolyte';

      card.innerHTML = `
        <div class="prayer-item-top">
          <div class="prayer-item-title-row">
            ${badges.join('')}
          </div>
        </div>
        <p class="prayer-item-preview" style="font-style: italic; color: var(--ink);">“${escapeHtml(displayPublic(aff.text))}”</p>
        <div class="prayer-item-actions">
          <span></span>
          <div class="prayer-item-buttons">
            <div class="card-more-wrap">
              <button class="icon-btn icon-btn-sm card-more-btn" data-action="more" type="button" title="More options" aria-label="More verse options" aria-expanded="false">⋯</button>
              <div class="card-more-menu" hidden>
                <button class="card-more-item" data-action="edit" type="button">Edit</button>
                <button class="card-more-item" data-action="card" type="button">Save Card to Phone</button>
                <button class="card-more-item" data-action="share" type="button">Share Link</button>
                ${canSendToFlock ? '<button class="card-more-item" data-action="send-acolyte" type="button">Send to Acolyte</button>' : ''}
                ${canReorder ? `
                  <div class="card-more-divider"></div>
                  <button class="card-more-item" data-action="up" ${realIndex === 0 ? 'disabled' : ''} type="button">Move Up ↑</button>
                  <button class="card-more-item" data-action="down" ${realIndex === state.affirmations.length - 1 ? 'disabled' : ''} type="button">Move Down ↓</button>
                ` : ''}
              </div>
            </div>
          </div>
        </div>
      `;

      const moreBtn = card.querySelector('[data-action="more"]');
      const moreMenu = card.querySelector('.card-more-menu');
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const wasOpen = !moreMenu.hidden;
        closeAllCardMoreMenus();
        moreMenu.hidden = wasOpen;
        moreBtn.setAttribute('aria-expanded', String(!wasOpen));
      });

      const sendBtn = card.querySelector('[data-action="send-acolyte"]');
      if (sendBtn) {
        sendBtn.addEventListener('click', () => {
          closeAllCardMoreMenus();
          openSendToAcolyteModal({
            kind: 'verse',
            title: '',
            tag: aff.tag || 'Verse',
            body: aff.text,
            targetReps: aff.targetReps || 5
          });
        });
      }

      card.querySelector('[data-action="card"]').addEventListener('click', () => {
        closeAllCardMoreMenus();
        openCardSaveModal(aff, 'micro');
      });
      card.querySelector('[data-action="share"]').addEventListener('click', () => {
        closeAllCardMoreMenus();
        shareAffirmationText(aff);
      });
      card.querySelector('[data-action="edit"]').addEventListener('click', () => {
        closeAllCardMoreMenus();
        openAffirmationModal(aff);
      });

      const upBtn = card.querySelector('[data-action="up"]');
      if (upBtn) upBtn.addEventListener('click', () => { closeAllCardMoreMenus(); moveItem(state.affirmations, realIndex, -1); });
      const downBtn = card.querySelector('[data-action="down"]');
      if (downBtn) downBtn.addEventListener('click', () => { closeAllCardMoreMenus(); moveItem(state.affirmations, realIndex, 1); });

      listEl.appendChild(card);
    });
  }

  // --- Confessions & Penance Rendering ---
  function isStandalonePenance(conf) {
    if (!conf) return false;
    return Boolean(
      conf.isStandalonePenance ||
      conf.body === '(Assigned by Pastor)' ||
      conf.body === '(Assigned penance)'
    );
  }

  function getAvailableFlockBoards() {
    const boards = [];
    (state.pastorLinks || []).forEach((l) => {
      if (l.flockRoom && l.flockRoom.flockId && l.flockRoom.flockKey && l.flockRoom.memberToken) {
        boards.push({
          key: l.channelId,
          label: `${l.pastorAlias || 'Pastor'}'s Flock`,
          room: l.flockRoom,
          token: l.flockRoom.memberToken,
          isPastor: false
        });
      }
    });
    if (getAppRole() !== 'acolyte' && state.myFlockRoom && state.myFlockRoom.flockId) {
      boards.push({
        key: 'mine',
        label: 'My Flock',
        room: state.myFlockRoom,
        token: state.myFlockRoom.pastorToken,
        isPastor: true
      });
    }
    return boards;
  }

  function renderConfessions() {
    const boards = getAvailableFlockBoards();
    const hasFlockBoard = boards.length > 0;
    if (currentConfessionsSubtab === 'flock' && !hasFlockBoard) {
      currentConfessionsSubtab = 'confessions';
    }
    const isPenanceTab = currentConfessionsSubtab === 'penance';
    const isFlockTab = currentConfessionsSubtab === 'flock';
    const subConfBtn = document.getElementById('subtab-confessions');
    const subPenBtn = document.getElementById('subtab-penance');
    const subFlockBtn = document.getElementById('subtab-flock-board');
    if (subFlockBtn) subFlockBtn.hidden = !hasFlockBoard;
    if (subConfBtn && subPenBtn) {
      subConfBtn.classList.toggle('is-active', !isPenanceTab && !isFlockTab);
      subPenBtn.classList.toggle('is-active', isPenanceTab);
      subConfBtn.setAttribute('aria-selected', String(!isPenanceTab && !isFlockTab));
      subPenBtn.setAttribute('aria-selected', String(isPenanceTab));
      if (subFlockBtn) {
        subFlockBtn.classList.toggle('is-active', isFlockTab);
        subFlockBtn.setAttribute('aria-selected', String(isFlockTab));
      }
    }
    const subviewConf = document.getElementById('subview-confessions');
    const subviewPen = document.getElementById('subview-penance');
    const subviewFlock = document.getElementById('subview-flock-board');
    if (subviewConf && subviewPen) {
      subviewConf.hidden = isPenanceTab || isFlockTab;
      subviewPen.hidden = !isPenanceTab;
    }
    if (subviewFlock) subviewFlock.hidden = !isFlockTab;

    const titleEl = document.getElementById('confessions-view-title');
    const subEl = document.getElementById('confessions-view-subtitle');
    if (titleEl && subEl) {
      if (isFlockTab) {
        titleEl.textContent = 'Flock Board';
        subEl.textContent = 'Pastor messages and shared Flock confessions. Penance stays strictly private.';
      } else if (isPenanceTab) {
        titleEl.textContent = 'Penance';
        subEl.textContent = 'Track assigned penances and resolutions. Complete honestly and share proof when done.';
      } else {
        titleEl.textContent = 'Confessions';
        subEl.textContent = "Get it off your chest. Keep it private, or share when you're ready.";
      }
    }

    const realConfessions = state.confessions.filter((c) => !isStandalonePenance(c));
    const carried = realConfessions.filter((c) => c.status === 'carried');
    const bundleBtn = document.getElementById('btn-share-bundle');
    bundleBtn.hidden = isPenanceTab || isFlockTab || carried.length === 0;
    bundleBtn.textContent = `Share Carried (${carried.length})`;
    document.getElementById('btn-new-confession').hidden = isPenanceTab || isFlockTab;
    const newPenBtn = document.getElementById('btn-new-penance');
    if (newPenBtn) newPenBtn.hidden = !isPenanceTab;

    // Update pending penance badge
    const pendingPenances = state.confessions.filter((c) => c.penance && !c.penanceDone);
    const penBadge = document.getElementById('subtab-penance-badge');
    if (penBadge) {
      penBadge.hidden = pendingPenances.length === 0;
      penBadge.textContent = String(pendingPenances.length);
    }

    if (isFlockTab) {
      renderAcolyteFlockBoard();
      return;
    }

    if (isPenanceTab) {
      renderPenanceList();
      return;
    }

    document.querySelectorAll('#confession-status-filter .filter-pill').forEach((pill) => {
      pill.classList.toggle('is-active', pill.dataset.status === confessionStatusFilter);
    });

    const listEl = document.getElementById('confessions-list');
    listEl.innerHTML = '';

    const filtered = realConfessions
      .filter((c) => confessionStatusFilter === 'all' || c.status === confessionStatusFilter)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-card">
          <h2>${realConfessions.length === 0 ? 'Nothing carried right now' : 'No confessions in this view'}</h2>
          <p>${realConfessions.length === 0 ? 'Write down what is weighing on you. Keep it private here, or share it when you are ready.' : 'Try another status filter above.'}</p>
        </div>
      `;
      return;
    }

    filtered.forEach((conf) => {
      const card = document.createElement('article');
      card.className = 'confession-item';

      const statusLabel =
        conf.status === 'resolved' ? 'Resolved' : conf.status === 'confessed' ? 'Confessed' : 'Carried';
      const statusClass =
        conf.status === 'resolved' ? 'is-resolved' : conf.status === 'confessed' ? 'is-confessed' : 'is-carried';

      const penanceBy = conf.assignedBy ? ` (${escapeHtml(conf.assignedBy)})` : '';
      const penanceHtml = conf.penance
        ? `
          <label class="penance-box ${conf.penanceDone ? 'is-completed' : ''}">
            <input type="checkbox" data-action="toggle-penance" ${conf.penanceDone ? 'checked' : ''} />
            <span class="penance-label"><strong>Penance / Resolution${penanceBy}:</strong> ${escapeHtml(conf.penance)}</span>
          </label>
        `
        : '';

      const confAssignedBadge = !conf.penance && conf.assignedBy
        ? `<span class="assigned-pill">Assigned by ${escapeHtml(conf.assignedBy)}</span>`
        : '';

      card.innerHTML = `
        <div class="prayer-item-top">
          <div class="prayer-item-title-row">
            <span class="prayer-badge is-tag">${escapeHtml(conf.category || 'Confession')}</span>
            <span class="prayer-badge ${statusClass}">${statusLabel}</span>
            ${confAssignedBadge}
          </div>
          <span class="confession-time">${escapeHtml(formatTimestamp(conf.createdAt))}</span>
        </div>
        <p class="confession-body">${escapeHtml(conf.body)}</p>
        ${penanceHtml}
        <div class="prayer-item-actions">
          <div class="prayer-item-order">
            <select class="select-input btn-sm" data-action="status" aria-label="Confession status">
              <option value="carried" ${conf.status === 'carried' ? 'selected' : ''}>Carried</option>
              <option value="confessed" ${conf.status === 'confessed' ? 'selected' : ''}>Confessed</option>
              <option value="resolved" ${conf.status === 'resolved' ? 'selected' : ''}>Resolved</option>
            </select>
          </div>
          <div class="prayer-item-buttons">
            ${conf.penance && (conf.penanceDone || conf.status === 'resolved') ? `<button class="text-btn" data-action="share-proof" type="button">Share Proof</button>` : ''}
            <button class="text-btn" data-action="share" type="button">Share</button>
            <button class="ghost-btn btn-sm" data-action="edit" type="button">Edit</button>
          </div>
        </div>
      `;

      const penanceChk = card.querySelector('[data-action="toggle-penance"]');
      if (penanceChk) {
        penanceChk.addEventListener('change', () => {
          if (penanceChk.checked) {
            const ok = confirm('Have you honestly completed this penance and are ready to mark it Resolved?');
            if (!ok) {
              penanceChk.checked = false;
              return;
            }
            conf.penanceDone = true;
            conf.status = 'resolved';
            conf.resolvedAt = Date.now();
          } else {
            conf.penanceDone = false;
            conf.resolvedAt = null;
          }
          conf.updatedAt = Date.now();
          saveState();
          renderConfessions();
          renderNavBadges();
          renderJournal();
          schedulePastorSync();
        });
      }

      card.querySelector('[data-action="status"]').addEventListener('change', (e) => {
        const nextStatus = e.target.value;
        if (nextStatus === 'resolved' && conf.penance && !conf.penanceDone) {
          const ok = confirm('Have you honestly completed this penance and are ready to mark it Resolved?');
          if (!ok) {
            e.target.value = conf.status;
            return;
          }
          conf.penanceDone = true;
          conf.resolvedAt = Date.now();
        }
        conf.status = nextStatus;
        if (conf.status === 'resolved' && !conf.resolvedAt) conf.resolvedAt = Date.now();
        conf.updatedAt = Date.now();
        saveState();
        renderConfessions();
        renderNavBadges();
        renderJournal();
        renderBanners();
        schedulePastorSync();
      });

      const proofBtn = card.querySelector('[data-action="share-proof"]');
      if (proofBtn) proofBtn.addEventListener('click', () => sharePenanceProof(conf));
      card.querySelector('[data-action="share"]').addEventListener('click', () => shareSingleConfession(conf));
      card.querySelector('[data-action="edit"]').addEventListener('click', () => openConfessionModal(conf));

      listEl.appendChild(card);
    });
  }

  function renderPenanceList() {
    document.querySelectorAll('#penance-status-filter .filter-pill').forEach((pill) => {
      pill.classList.toggle('is-active', pill.dataset.penanceStatus === penanceStatusFilter);
    });

    const listEl = document.getElementById('penance-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    const allPenances = state.confessions
      .filter((c) => c.penance && c.penance.trim())
      .sort((a, b) => {
        if (Boolean(a.penanceDone) !== Boolean(b.penanceDone)) {
          return a.penanceDone ? 1 : -1;
        }
        return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
      });

    const filtered = allPenances.filter((c) => {
      if (penanceStatusFilter === 'pending') return !c.penanceDone;
      if (penanceStatusFilter === 'done') return Boolean(c.penanceDone);
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-card">
          <h2>${allPenances.length === 0 ? 'No penances assigned' : (penanceStatusFilter === 'pending' ? 'All penances completed' : 'No penances in this view')}</h2>
          <p>${allPenances.length === 0 ? 'Penances assigned by your Pastor — or added to a confession — will appear here as an accountability checklist.' : 'Switch filters above to view your full penance history.'}</p>
        </div>
      `;
      return;
    }

    filtered.forEach((conf) => {
      const card = document.createElement('article');
      card.className = 'confession-item';
      const standalone = isStandalonePenance(conf);
      const assignedBadge = conf.assignedBy
        ? `<span class="assigned-pill">Assigned by ${escapeHtml(displayPublic(conf.assignedBy))}</span>`
        : '';
      const statusBadge = conf.penanceDone
        ? `<span class="prayer-badge is-resolved">Completed ✓</span>`
        : `<span class="prayer-badge is-confessed">Pending</span>`;
      const contextLine = !standalone && conf.body
        ? `<p class="setting-desc" style="margin: 0 0 8px;">From [${escapeHtml(conf.category || 'Confession')}]: ${escapeHtml(conf.body.slice(0, 110))}${conf.body.length > 110 ? '…' : ''}</p>`
        : '';

      card.innerHTML = `
        <div class="prayer-item-top">
          <div class="prayer-item-title-row">
            ${statusBadge}
            ${assignedBadge}
          </div>
          <span class="confession-time">${escapeHtml(formatTimestamp(conf.updatedAt || conf.createdAt))}</span>
        </div>
        ${contextLine}
        <label class="penance-box ${conf.penanceDone ? 'is-completed' : ''}">
          <input type="checkbox" data-action="toggle-penance" ${conf.penanceDone ? 'checked' : ''} />
          <span class="penance-label">${escapeHtml(conf.penance)}</span>
        </label>
        <div class="prayer-item-actions">
          ${conf.penanceDone ? '<button class="text-btn" data-action="share-proof" type="button">Share Proof</button>' : ''}
          <button class="text-btn" data-action="edit" type="button">Edit</button>
        </div>
      `;

      const penCheck = card.querySelector('[data-action="toggle-penance"]');
      penCheck.addEventListener('change', (e) => {
        if (e.target.checked) {
          const ok = confirm('Have you honestly completed this penance and are ready to mark it Completed?');
          if (!ok) {
            e.target.checked = false;
            return;
          }
          conf.penanceDone = true;
          conf.status = 'resolved';
          conf.resolvedAt = Date.now();
          showToast(getActionToast('penance'));
        } else {
          conf.penanceDone = false;
          if (conf.status === 'resolved') conf.status = 'confessed';
          conf.resolvedAt = null;
        }
        conf.updatedAt = Date.now();
        saveState();
        renderConfessions();
        renderNavBadges();
        renderJournal();
        schedulePastorSync();
      });

      const proofBtn = card.querySelector('[data-action="share-proof"]');
      if (proofBtn) proofBtn.addEventListener('click', () => sharePenanceProof(conf));
      card.querySelector('[data-action="edit"]').addEventListener('click', () => openConfessionModal(conf));

      listEl.appendChild(card);
    });
  }

  // --- Reflections Journal & Daily Check-In Sharing ---
  function getDayVerseStats(dateKey) {
    const dayMap = state.mantraProgress[dateKey];
    if (!dayMap || typeof dayMap !== 'object') {
      return { totalReps: 0, versesTouched: 0, versesCompleted: 0 };
    }
    let totalReps = 0;
    let versesTouched = 0;
    let versesCompleted = 0;
    Object.entries(dayMap).forEach(([affId, rawCount]) => {
      const count = Number(rawCount) || 0;
      if (count > 0) {
        totalReps += count;
        versesTouched++;
        const aff = state.affirmations.find((a) => a.id === affId);
        const target = Math.max(1, Number(aff?.targetReps) || 5);
        if (count >= target) versesCompleted++;
      }
    });
    return { totalReps, versesTouched, versesCompleted };
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    const paragraphs = String(text || '').split(/\r?\n/);
    const lines = [];
    paragraphs.forEach((para) => {
      if (!para.trim()) {
        lines.push('');
        return;
      }
      const words = para.split(/\s+/);
      let current = '';
      words.forEach((word) => {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width > maxWidth && current) {
          lines.push(current);
          current = word;
        } else {
          current = test;
        }
      });
      if (current) lines.push(current);
    });
    return lines;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function loadImageSafe(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function renderCheckinCardBlob(dateKey) {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }

    const theme = normalizeTheme(state.settings.theme);
    const isPublic = Boolean(state.settings.publicReading);
    const palettes = {
      cobalt: {
        bg: '#090B10',
        glow: 'rgba(37, 99, 235, 0.24)',
        surface: '#111520',
        inset: '#0C1018',
        border: 'rgba(59, 130, 246, 0.28)',
        borderStrong: 'rgba(59, 130, 246, 0.5)',
        ink: '#ECF2FA',
        secondary: '#94A3B8',
        muted: '#64748B',
        accent: '#38BDF8',
        stitch: null
      },
      blackout: {
        bg: '#000000',
        glow: 'rgba(37, 99, 235, 0.16)',
        surface: '#0A0D14',
        inset: '#05070B',
        border: 'rgba(59, 130, 246, 0.3)',
        borderStrong: 'rgba(96, 165, 250, 0.5)',
        ink: '#ECF2FA',
        secondary: '#94A3B8',
        muted: '#64748B',
        accent: '#38BDF8',
        stitch: null
      },
      leather: {
        bg: '#120D0A',
        glow: 'rgba(200, 155, 84, 0.22)',
        surface: '#1C1410',
        inset: '#150F0B',
        border: 'rgba(200, 155, 84, 0.3)',
        borderStrong: 'rgba(200, 155, 84, 0.55)',
        ink: '#F4ECE1',
        secondary: '#BCA995',
        muted: '#847261',
        accent: '#E5C27A',
        stitch: 'rgba(200, 155, 84, 0.25)'
      }
    };
    const p = palettes[theme] || palettes.cobalt;

    const entry = state.checkins[dateKey] || {};
    const { totalReps, versesCompleted } = getDayVerseStats(dateKey);
    const { streak } = computeRhythm();
    const note = (entry.note || '').trim();
    const prayerTitle = entry.prayerTitle ? displayPublic(entry.prayerTitle) : 'Daily Prayer';

    const W = 1080;
    const pad = 64;
    const cardX = pad;
    const cardW = W - pad * 2;
    const innerPad = 48;

    // Pre-measure wrapped reflection lines to compute dynamic canvas height
    const measureCanvas = document.createElement('canvas');
    const mCtx = measureCanvas.getContext('2d');
    mCtx.font = '500 32px "Source Serif 4", Georgia, serif';
    const noteLines = note ? wrapCanvasText(mCtx, note, cardW - innerPad * 2 - 56).slice(0, 18) : [];
    const noteLineH = 48;
    const noteBoxH = noteLines.length > 0 ? 74 + noteLines.length * noteLineH + 34 : 0;

    const headerH = 92;
    const statsH = 148;
    const footerH = 74;
    const contentH = headerH + 28 + statsH + (noteBoxH ? 32 + noteBoxH : 0) + 34 + footerH;
    const H = pad * 2 + innerPad * 2 + contentH;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Background + radial glow
    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, W, H);
    const grad = ctx.createRadialGradient(W / 2, 0, 40, W / 2, 0, W * 0.72);
    grad.addColorStop(0, p.glow);
    grad.addColorStop(1, 'transparent');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Main Card
    const cardY = pad;
    const cardH = H - pad * 2;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 16);
    ctx.fillStyle = p.surface;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = p.border;
    ctx.stroke();

    // Subtle stitched inner frame for Leather-Bound theme
    if (p.stitch) {
      ctx.save();
      drawRoundedRect(ctx, cardX + 14, cardY + 14, cardW - 28, cardH - 28, 10);
      ctx.setLineDash([8, 8]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = p.stitch;
      ctx.stroke();
      ctx.restore();
    }

    // Top shimmer line
    const shimmer = ctx.createLinearGradient(cardX + 40, 0, cardX + cardW - 40, 0);
    shimmer.addColorStop(0, 'transparent');
    shimmer.addColorStop(0.5, p.accent);
    shimmer.addColorStop(1, 'transparent');
    ctx.fillStyle = shimmer;
    ctx.fillRect(cardX + 40, cardY, cardW - 80, 2);

    let y = cardY + innerPad;
    const leftX = cardX + innerPad;
    const rightX = cardX + cardW - innerPad;

    // Header: Icon + Brand + Date
    let brandOffsetX = leftX;
    if (!isPublic) {
      const iconImg = await loadImageSafe('./icon.svg?v=28');
      if (iconImg) {
        ctx.drawImage(iconImg, leftX, y + 2, 54, 54);
        brandOffsetX = leftX + 70;
      }
    }

    ctx.fillStyle = p.ink;
    ctx.font = '400 40px "DM Serif Display", Georgia, serif';
    ctx.textBaseline = 'top';
    ctx.fillText(isPublic ? 'Daily Devotions' : 'Devote', brandOffsetX, y + 6);

    ctx.fillStyle = p.muted;
    ctx.font = '600 18px "Inter", sans-serif';
    ctx.fillText('DAILY CHECK-IN', brandOffsetX, y + 54);

    // Date on right
    const dateLabel = formatKeyDate(dateKey).toUpperCase();
    ctx.textAlign = 'right';
    ctx.fillStyle = p.secondary;
    ctx.font = '600 20px "Inter", sans-serif';
    ctx.fillText(dateLabel, rightX, y + 22);
    ctx.textAlign = 'left';

    y += headerH + 28;

    // 3-Column Stat Boxes
    const gap = 18;
    const boxW = (cardW - innerPad * 2 - gap * 2) / 3;
    const stats = [
      {
        label: 'PRAYER',
        value: entry.checked ? '✓ Read' : '○ Open',
        sub: prayerTitle.length > 22 ? prayerTitle.slice(0, 21) + '…' : prayerTitle,
        highlight: Boolean(entry.checked)
      },
      {
        label: 'VERSES',
        value: `${totalReps} rep${totalReps === 1 ? '' : 's'}`,
        sub: versesCompleted > 0 ? `${versesCompleted} completed` : 'In progress',
        highlight: totalReps > 0
      },
      {
        label: 'RHYTHM',
        value: `${streak} day${streak === 1 ? '' : 's'}`,
        sub: 'Current streak',
        highlight: streak > 0
      }
    ];

    stats.forEach((st, idx) => {
      const bx = leftX + idx * (boxW + gap);
      drawRoundedRect(ctx, bx, y, boxW, statsH, 10);
      ctx.fillStyle = p.inset;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = st.highlight ? p.borderStrong : p.border;
      ctx.stroke();

      ctx.fillStyle = p.muted;
      ctx.font = '600 17px "Inter", sans-serif';
      ctx.fillText(st.label, bx + 22, y + 22);

      ctx.fillStyle = st.highlight ? p.accent : p.ink;
      ctx.font = '400 34px "DM Serif Display", Georgia, serif';
      ctx.fillText(st.value, bx + 22, y + 54);

      ctx.fillStyle = p.secondary;
      ctx.font = '500 18px "Inter", sans-serif';
      ctx.fillText(st.sub, bx + 22, y + 104);
    });

    y += statsH;

    // Reflection Quote Box
    if (noteBoxH > 0) {
      y += 32;
      drawRoundedRect(ctx, leftX, y, cardW - innerPad * 2, noteBoxH, 10);
      ctx.fillStyle = p.inset;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = p.border;
      ctx.stroke();

      ctx.fillStyle = p.accent;
      ctx.font = '600 17px "Inter", sans-serif';
      ctx.fillText('REFLECTION', leftX + 28, y + 24);

      ctx.fillStyle = p.ink;
      ctx.font = '500 32px "Source Serif 4", Georgia, serif';
      let lineY = y + 66;
      noteLines.forEach((line) => {
        if (line) ctx.fillText(line, leftX + 28, lineY);
        lineY += noteLineH;
      });
      y += noteBoxH;
    }

    // Footer divider + stamp
    y += 34;
    ctx.fillStyle = p.border;
    ctx.fillRect(leftX, y, cardW - innerPad * 2, 1.5);

    ctx.fillStyle = p.muted;
    ctx.font = '600 18px "Inter", sans-serif';
    ctx.fillText(isPublic ? 'DAILY DEVOTIONS' : 'DEVOTE', leftX, y + 26);

    ctx.textAlign = 'right';
    ctx.fillStyle = p.secondary;
    ctx.font = '500 18px "Inter", sans-serif';
    ctx.fillText('omegapig-clay.github.io/devote', rightX, y + 26);
    ctx.textAlign = 'left';

    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  }

  async function renderPenanceProofCardBlob(conf) {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }

    const theme = normalizeTheme(state.settings.theme);
    const isPublic = Boolean(state.settings.publicReading);
    const palettes = {
      cobalt: {
        bg: '#090B10',
        glow: 'rgba(37, 99, 235, 0.24)',
        surface: '#111520',
        inset: '#0C1018',
        border: 'rgba(59, 130, 246, 0.28)',
        borderStrong: 'rgba(56, 189, 248, 0.55)',
        ink: '#ECF2FA',
        secondary: '#94A3B8',
        muted: '#64748B',
        accent: '#38BDF8',
        stitch: null
      },
      blackout: {
        bg: '#000000',
        glow: 'rgba(37, 99, 235, 0.16)',
        surface: '#0A0D14',
        inset: '#05070B',
        border: 'rgba(59, 130, 246, 0.3)',
        borderStrong: 'rgba(56, 189, 248, 0.55)',
        ink: '#ECF2FA',
        secondary: '#94A3B8',
        muted: '#64748B',
        accent: '#38BDF8',
        stitch: null
      },
      leather: {
        bg: '#120D0A',
        glow: 'rgba(200, 155, 84, 0.22)',
        surface: '#1C1410',
        inset: '#150F0B',
        border: 'rgba(200, 155, 84, 0.3)',
        borderStrong: 'rgba(229, 194, 122, 0.6)',
        ink: '#F4ECE1',
        secondary: '#BCA995',
        muted: '#847261',
        accent: '#E5C27A',
        stitch: 'rgba(200, 155, 84, 0.25)'
      }
    };
    const p = palettes[theme] || palettes.cobalt;

    const W = 1080;
    const pad = 64;
    const cardX = pad;
    const cardW = W - pad * 2;
    const innerPad = 48;
    const completedTs = conf.resolvedAt || conf.updatedAt || Date.now();
    const completedStr = formatTimestamp(completedTs).toUpperCase();
    const confSummary = (conf.body || '').trim();
    const penanceText = (conf.penance || '').trim();

    const measureCanvas = document.createElement('canvas');
    const mCtx = measureCanvas.getContext('2d');
    mCtx.font = '500 32px "Source Serif 4", Georgia, serif';
    const penanceLines = wrapCanvasText(mCtx, penanceText, cardW - innerPad * 2 - 56).slice(0, 12);
    mCtx.font = '400 24px "Source Serif 4", Georgia, serif';
    const confLines = confSummary && confSummary !== '(Assigned penance)'
      ? wrapCanvasText(mCtx, confSummary, cardW - innerPad * 2 - 56).slice(0, 4)
      : [];

    const headerH = 92;
    const metaH = 54;
    const confBoxH = confLines.length > 0 ? 58 + confLines.length * 36 + 24 : 0;
    const penanceBoxH = 78 + penanceLines.length * 46 + 34;
    const footerH = 74;
    const contentH = headerH + 26 + metaH + (confBoxH ? 24 + confBoxH : 0) + 26 + penanceBoxH + 34 + footerH;
    const H = pad * 2 + innerPad * 2 + contentH;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, W, H);
    const grad = ctx.createRadialGradient(W / 2, 0, 40, W / 2, 0, W * 0.72);
    grad.addColorStop(0, p.glow);
    grad.addColorStop(1, 'transparent');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    const cardY = pad;
    const cardH = H - pad * 2;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 16);
    ctx.fillStyle = p.surface;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = p.borderStrong;
    ctx.stroke();

    if (p.stitch) {
      ctx.save();
      drawRoundedRect(ctx, cardX + 14, cardY + 14, cardW - 28, cardH - 28, 10);
      ctx.setLineDash([8, 8]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = p.stitch;
      ctx.stroke();
      ctx.restore();
    }

    const shimmer = ctx.createLinearGradient(cardX + 40, 0, cardX + cardW - 40, 0);
    shimmer.addColorStop(0, 'transparent');
    shimmer.addColorStop(0.5, p.accent);
    shimmer.addColorStop(1, 'transparent');
    ctx.fillStyle = shimmer;
    ctx.fillRect(cardX + 40, cardY, cardW - 80, 2);

    let y = cardY + innerPad;
    const leftX = cardX + innerPad;
    const rightX = cardX + cardW - innerPad;

    let brandOffsetX = leftX;
    if (!isPublic) {
      const iconImg = await loadImageSafe('./icon.svg?v=28');
      if (iconImg) {
        ctx.drawImage(iconImg, leftX, y + 2, 54, 54);
        brandOffsetX = leftX + 70;
      }
    }

    ctx.fillStyle = p.ink;
    ctx.font = '400 40px "DM Serif Display", Georgia, serif';
    ctx.textBaseline = 'top';
    ctx.fillText(isPublic ? 'Daily Devotions' : 'Devote', brandOffsetX, y + 6);

    ctx.fillStyle = p.accent;
    ctx.font = '600 18px "Inter", sans-serif';
    ctx.fillText('PROOF OF COMPLETION', brandOffsetX, y + 54);

    ctx.textAlign = 'right';
    ctx.fillStyle = p.secondary;
    ctx.font = '600 18px "Inter", sans-serif';
    ctx.fillText(completedStr, rightX, y + 24);
    ctx.textAlign = 'left';

    y += headerH + 26;

    // Status & Assigned By Row
    const pills = [
      { text: '✓ RESOLVED', accent: true },
      { text: (conf.category || 'CONFESSION').toUpperCase(), accent: false }
    ];
    if (conf.assignedBy) {
      pills.push({ text: `ASSIGNED BY ${displayPublic(conf.assignedBy).toUpperCase()}`, accent: false });
    }

    let px = leftX;
    ctx.font = '600 17px "Inter", sans-serif';
    pills.forEach((pill) => {
      const tw = ctx.measureText(pill.text).width;
      const pw = tw + 30;
      drawRoundedRect(ctx, px, y + 6, pw, 38, 6);
      ctx.fillStyle = p.inset;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = pill.accent ? p.borderStrong : p.border;
      ctx.stroke();
      ctx.fillStyle = pill.accent ? p.accent : p.secondary;
      ctx.fillText(pill.text, px + 15, y + 16);
      px += pw + 12;
    });

    y += metaH;

    // Optional Confession Excerpt Box
    if (confBoxH > 0) {
      y += 24;
      drawRoundedRect(ctx, leftX, y, cardW - innerPad * 2, confBoxH, 10);
      ctx.fillStyle = p.inset;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = p.border;
      ctx.stroke();

      ctx.fillStyle = p.muted;
      ctx.font = '600 16px "Inter", sans-serif';
      ctx.fillText('CONFESSION', leftX + 28, y + 20);

      ctx.fillStyle = p.secondary;
      ctx.font = '400 24px "Source Serif 4", Georgia, serif';
      let cy = y + 52;
      confLines.forEach((line) => {
        if (line) ctx.fillText(line, leftX + 28, cy);
        cy += 36;
      });
      y += confBoxH;
    }

    // Completed Penance Box
    y += 26;
    drawRoundedRect(ctx, leftX, y, cardW - innerPad * 2, penanceBoxH, 10);
    ctx.fillStyle = p.inset;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = p.borderStrong;
    ctx.stroke();

    ctx.fillStyle = p.accent;
    ctx.font = '600 18px "Inter", sans-serif';
    ctx.fillText('✓ PENANCE / RESOLUTION COMPLETED', leftX + 28, y + 26);

    ctx.fillStyle = p.ink;
    ctx.font = '500 32px "Source Serif 4", Georgia, serif';
    let py = y + 68;
    penanceLines.forEach((line) => {
      if (line) ctx.fillText(line, leftX + 28, py);
      py += 46;
    });
    y += penanceBoxH;

    // Footer
    y += 34;
    ctx.fillStyle = p.border;
    ctx.fillRect(leftX, y, cardW - innerPad * 2, 1.5);

    ctx.fillStyle = p.muted;
    ctx.font = '600 18px "Inter", sans-serif';
    ctx.fillText(isPublic ? 'DAILY DEVOTIONS' : 'DEVOTE', leftX, y + 26);

    ctx.textAlign = 'right';
    ctx.fillStyle = p.secondary;
    ctx.font = '500 18px "Inter", sans-serif';
    ctx.fillText('omegapig-clay.github.io/devote', rightX, y + 26);
    ctx.textAlign = 'left';

    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  }

  async function sharePenanceProof(conf) {
    try {
      const blob = await renderPenanceProofCardBlob(conf);
      if (!blob) throw new Error('Could not render proof card');
      const filename = `devote-penance-proof-${getTodayKey()}.png`;
      const file = new File([blob], filename, { type: 'image/png' });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            title: 'Penance Completed — Devote',
            files: [file]
          });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Proof of completion saved (PNG).');
    } catch {
      showToast('Could not generate proof card.');
    }
  }

  async function shareReflectionEntry(dateKey) {
    try {
      const blob = await renderCheckinCardBlob(dateKey);
      if (!blob) throw new Error('Could not generate card');
      const filename = `devote-checkin-${dateKey}.png`;
      const file = new File([blob], filename, { type: 'image/png' });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            title: `Daily Check-In — ${formatKeyDate(dateKey)}`,
            files: [file]
          });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Check-In card saved (PNG).');
    } catch {
      showToast('Could not generate check-in card.');
    }
  }

  function getDayConfessionStats(dateKey) {
    let logged = 0;
    let penancesCompleted = 0;
    (state.confessions || []).forEach((c) => {
      if (c.createdAt && getTodayKey(new Date(c.createdAt)) === dateKey) {
        logged++;
      }
      if (c.penance && (c.penanceDone || c.status === 'resolved')) {
        const doneTs = c.resolvedAt || c.updatedAt || c.createdAt;
        if (doneTs && getTodayKey(new Date(doneTs)) === dateKey) {
          penancesCompleted++;
        }
      }
    });
    return { logged, penancesCompleted };
  }

  function getDayDevotionBreakdown(key) {
    const entry = state.checkins[key] || {};
    const prayersRead = Array.isArray(entry.prayersRead) && entry.prayersRead.length > 0
      ? entry.prayersRead
      : (entry.checked && entry.prayerTitle ? [entry.prayerTitle] : []);

    const progressMap = state.mantraProgress?.[key] || {};
    const versesPracticed = [];
    Object.entries(progressMap).forEach(([affId, count]) => {
      const reps = Number(count) || 0;
      if (reps <= 0) return;
      const aff = (state.affirmations || []).find((a) => a.id === affId);
      const target = aff ? (Number(aff.targetReps) || 5) : 5;
      versesPracticed.push({
        tag: aff?.tag || 'Verse',
        text: aff?.text || '(Removed verse)',
        reps,
        target,
        done: reps >= target
      });
    });

    return { entry, prayersRead, versesPracticed };
  }

  function createReflectionCardElement(key, { showDate = true } = {}) {
    const entry = state.checkins[key] || {};
    const verseStats = getDayVerseStats(key);
    const confStats = getDayConfessionStats(key);
    const { prayersRead, versesPracticed } = getDayDevotionBreakdown(key);

    const servicesCount = Number(entry.servicesCompleted) || 0;
    const hasActivity = Boolean(
      entry.checked ||
      servicesCount > 0 ||
      (entry.note && entry.note.trim()) ||
      verseStats.totalReps > 0 ||
      confStats.logged > 0 ||
      confStats.penancesCompleted > 0
    );
    if (!hasActivity) return null;

    const card = document.createElement('article');
    card.className = 'journal-entry';
    const hasNote = Boolean(entry.note && entry.note.trim());
    const hasDetails = prayersRead.length > 0 || versesPracticed.length > 0;

    const badges = [];
    if (servicesCount > 0) {
      badges.push(`<span class="prayer-badge is-resolved">✓ ${servicesCount} service${servicesCount === 1 ? '' : 's'}</span>`);
    }
    const prayerCount = prayersRead.length || (entry.checked ? 1 : 0);
    if (prayerCount > 0) {
      badges.push(`<span class="prayer-badge is-resolved">✓ ${prayerCount} prayer${prayerCount === 1 ? '' : 's'} read</span>`);
    }
    if (verseStats.totalReps > 0) {
      const compText = verseStats.versesCompleted > 0 ? ` (${verseStats.versesCompleted} done)` : '';
      badges.push(`<span class="prayer-badge is-tag">✓ ${verseStats.totalReps} verse rep${verseStats.totalReps === 1 ? '' : 's'}${compText}</span>`);
    }
    if (confStats.logged > 0) {
      badges.push(`<span class="prayer-badge">${confStats.logged} confession${confStats.logged === 1 ? '' : 's'}</span>`);
    }
    if (confStats.penancesCompleted > 0) {
      badges.push(`<span class="prayer-badge is-resolved">✓ ${confStats.penancesCompleted} penance done</span>`);
    }

    const prayersDetailHtml = prayersRead.length > 0
      ? `<div class="journal-detail-group">
           <span class="journal-detail-label">Prayers Read</span>
           <ul class="journal-detail-list">${prayersRead.map((t) => `<li>${escapeHtml(displayPublic(t))}</li>`).join('')}</ul>
         </div>`
      : '';

    const versesDetailHtml = versesPracticed.length > 0
      ? `<div class="journal-detail-group">
           <span class="journal-detail-label">Verses &amp; Mantras</span>
           <ul class="journal-detail-list">${versesPracticed.map((v) => `
             <li>
               <strong>${escapeHtml(displayPublic(v.tag))}:</strong>
               “${escapeHtml(displayPublic(v.text))}”
               <span class="journal-verse-meta">${v.reps}/${v.target}${v.done ? ' ✓' : ''}</span>
             </li>`).join('')}</ul>
         </div>`
      : '';

    card.innerHTML = `
      <div class="journal-entry-head">
        ${showDate ? `<span class="journal-date">${escapeHtml(formatKeyDate(key))}</span>` : `<span class="journal-date">Daily Reflection</span>`}
        <div class="journal-entry-head-right">
          ${entry.prayerTitle ? `<span class="journal-prayer-ref">${escapeHtml(displayPublic(entry.prayerTitle))}</span>` : ''}
        </div>
      </div>
      ${badges.length > 0 ? `<div class="journal-stats-row">${badges.join('')}</div>` : ''}
      ${hasNote ? `<p class="journal-note">${escapeHtml(entry.note.trim())}</p>` : ''}
      ${hasDetails ? `<div class="journal-details" hidden>${prayersDetailHtml}${versesDetailHtml}</div>` : ''}
      <div class="journal-entry-foot">
        ${hasDetails ? `
          <button class="journal-expand-btn" data-action="toggle-details" type="button" aria-expanded="false">
            <span>Prayers &amp; Verses</span>
            <svg class="journal-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
          </button>
        ` : '<span></span>'}
        <button class="text-btn" data-action="share-reflection" type="button">Share</button>
      </div>
    `;

    const toggleBtn = card.querySelector('[data-action="toggle-details"]');
    if (toggleBtn) {
      const detailsEl = card.querySelector('.journal-details');
      toggleBtn.addEventListener('click', () => {
        const nextOpen = detailsEl.hidden;
        detailsEl.hidden = !nextOpen;
        card.classList.toggle('is-expanded', nextOpen);
        toggleBtn.setAttribute('aria-expanded', String(nextOpen));
      });
    }
    card.querySelector('[data-action="share-reflection"]').addEventListener('click', () => shareReflectionEntry(key));
    return card;
  }

  function renderJournal() {
    const listEl = document.getElementById('journal-list');
    listEl.innerHTML = '';

    const allKeys = new Set([
      ...Object.keys(state.checkins || {}),
      ...Object.keys(state.mantraProgress || {})
    ]);
    (state.confessions || []).forEach((c) => {
      if (c.createdAt) allKeys.add(getTodayKey(new Date(c.createdAt)));
      if (c.resolvedAt) allKeys.add(getTodayKey(new Date(c.resolvedAt)));
    });

    const sortedKeys = Array.from(allKeys).sort((a, b) => (a < b ? 1 : -1));
    let rendered = 0;

    sortedKeys.forEach((key) => {
      const card = createReflectionCardElement(key, { showDate: true });
      if (card) {
        listEl.appendChild(card);
        rendered++;
      }
    });

    if (rendered === 0) {
      listEl.innerHTML = `
        <div class="empty-card">
          <h2>No reflections yet</h2>
          <p>When you mark a prayer as read, repeat verses, log a confession, or jot down a daily note, it will be kept here.</p>
        </div>
      `;
    }
  }

  function syncSettingsUI() {
    const role = getAppRole();
    const roleWrap = document.getElementById('role-select-wrap');
    const roleLock = document.getElementById('role-acolyte-lock');
    const roleLockBadge = document.getElementById('role-lock-badge');
    const roleSelect = document.getElementById('select-role');
    const roleDesc = document.getElementById('role-setting-desc');
    const unlockBtn = document.getElementById('btn-unlock-pastor-role');
    if (roleWrap && roleLock && roleSelect) {
      const hasLinkedPastor = (state.pastorLinks || []).length > 0;
      const isLockedRole = role === 'acolyte' || (role === 'both' && hasLinkedPastor);
      const isPendingApproval = state.settings.roleRequest?.status === 'pending';
      roleWrap.hidden = isLockedRole;
      roleLock.hidden = !isLockedRole;
      roleSelect.value = role;
      if (roleLockBadge) {
        roleLockBadge.textContent = role === 'both' ? 'Disciple' : 'Acolyte';
      }
      if (isLockedRole && unlockBtn) {
        if (hasLinkedPastor) {
          const nextRoleLabel = role === 'both' ? 'Pastor' : 'Disciple';
          const reqPastorName = state.settings.roleRequest?.pastorAlias || 'your Pastor';
          unlockBtn.textContent = isPendingApproval ? 'Cancel Request' : `Request ${nextRoleLabel} Role`;
          if (roleDesc) {
            roleDesc.textContent = isPendingApproval
              ? `Waiting for ${reqPastorName} to approve upgrading to ${nextRoleLabel}.`
              : `Upgrading to ${nextRoleLabel} requires approval from your current Pastor.`;
          }
        } else {
          unlockBtn.textContent = 'Unlock Disciple / Pastor';
          if (roleDesc) {
            roleDesc.textContent = 'Choose your workspace layout (Acolyte, Disciple, or Pastor).';
          }
        }
      } else if (roleDesc) {
        roleDesc.textContent = 'Choose your workspace layout (Acolyte, Disciple, or Pastor).';
      }
    }

    const nameRow = document.getElementById('display-name-row');
    const nameInput = document.getElementById('input-user-name');
    const signedInSess = accountCtrl?.getSession();
    if (nameRow) nameRow.hidden = Boolean(signedInSess);
    if (nameInput) {
      nameInput.readOnly = Boolean(signedInSess);
      nameInput.title = signedInSess ? 'Managed by your signed-in Devote account' : '';
      if (signedInSess) {
        nameInput.value = signedInSess.username;
      } else if (document.activeElement !== nameInput) {
        nameInput.value = state.settings.userName || '';
      }
    }
    const goalSelect = document.getElementById('select-usage-goal');
    if (goalSelect) {
      goalSelect.value = String(state.settings.usageGoalMinutes || 5);
    }
    document.getElementById('select-theme').value = state.settings.theme;
    document.getElementById('select-font-size').value = state.settings.fontSize;
    document.getElementById('select-rotation').value = state.settings.rotation;
    document.getElementById('input-prayer-time').value = state.settings.prayerReminderTime || '08:00';
    document.getElementById('select-confession-cadence').value = state.settings.confessionCadence || 'every3';
    document.getElementById('select-confession-day').value = state.settings.confessionDay || 'SU';
    document.getElementById('select-confession-day').hidden = state.settings.confessionCadence !== 'weekly';
    document.getElementById('input-confession-time').value = state.settings.confessionReminderTime || '21:00';

    const hasPin = Boolean(state.settings.pinHash);
    document.getElementById('pin-status-desc').textContent = hasPin
      ? 'Active. App locks on reload or via the top-bar Lock button.'
      : 'Not set.';
    document.getElementById('btn-set-pin').textContent = hasPin ? 'Change PIN' : 'Set PIN';
    document.getElementById('btn-remove-pin').hidden = !hasPin;
    document.getElementById('btn-settings-autoblank').textContent = state.settings.autoBlank !== false ? 'On' : 'Off';
    document.getElementById('btn-settings-public').textContent = state.settings.publicReading ? 'On' : 'Off';
    const hapticsBtn = document.getElementById('btn-settings-haptics');
    if (hapticsBtn) hapticsBtn.textContent = state.settings.haptics !== false ? 'On' : 'Off';

    const notifBtn = document.getElementById('btn-enable-notifs');
    const notifDesc = document.getElementById('notif-status-desc');
    if (!('Notification' in window)) {
      notifBtn.disabled = true;
      notifBtn.textContent = 'Unsupported';
      notifDesc.textContent = 'Use the .ics calendar export above for phone alerts.';
    } else if (Notification.permission === 'granted' && state.settings.browserNotifsEnabled) {
      notifBtn.textContent = 'Enabled';
      notifDesc.textContent = 'Browser alerts active while the app is open.';
    } else if (Notification.permission === 'denied') {
      notifBtn.textContent = 'Blocked';
      notifDesc.textContent = 'Notifications are blocked in browser settings. Use .ics export above.';
    } else {
      notifBtn.textContent = 'Enable';
      notifDesc.textContent = 'Fires local alerts while the app is open.';
    }

    syncDeviceSyncUI();
    syncAccountUI();
  }

  function syncAccountUI() {
    const signedOutBox = document.getElementById('account-signed-out');
    const signedInBox = document.getElementById('account-signed-in');
    const legacySyncSec = document.getElementById('legacy-sync-section');
    const addPastorUserBox = document.getElementById('add-pastor-by-username-box');
    const addAcolyteUserBox = document.getElementById('add-acolyte-by-username-box');
    const sess = accountCtrl?.getSession();
    const signedIn = Boolean(sess);
    if (signedOutBox) signedOutBox.hidden = signedIn;
    if (signedInBox) signedInBox.hidden = !signedIn;
    if (legacySyncSec) legacySyncSec.hidden = signedIn;
    if (addPastorUserBox) addPastorUserBox.hidden = !signedIn;
    if (addAcolyteUserBox) addAcolyteUserBox.hidden = !signedIn;
    if (signedIn) {
      const label = document.getElementById('account-username-label');
      const desc = document.getElementById('account-sync-desc');
      if (label) label.textContent = `@${sess.username}`;
      if (desc) {
        desc.textContent = sess.lastSyncedAt
          ? `Synced ${formatRelativeTime(sess.lastSyncedAt)}. Your @username is verified across links.`
          : 'Signed in. Syncing your encrypted sanctuary across devices.';
      }
    }
  }

  function syncDeviceSyncUI() {
    const setupBox = document.getElementById('sync-setup-box');
    const activeBox = document.getElementById('sync-active-box');
    const statusEl = document.getElementById('sync-status-desc');
    if (!setupBox || !activeBox || !deviceSync) return;
    const enabled = deviceSync.isEnabled();
    setupBox.hidden = enabled;
    activeBox.hidden = !enabled;
    if (!enabled) {
      const qrPanel = document.getElementById('sync-qr-panel');
      const qrBtn = document.getElementById('btn-show-sync-qr');
      if (qrPanel) qrPanel.hidden = true;
      if (qrBtn) qrBtn.textContent = 'Show QR Code';
    }
    if (enabled && statusEl) {
      const creds = deviceSync.getCreds();
      statusEl.textContent = creds?.lastSyncedAt
        ? `Sync active · Last synced ${formatRelativeTime(creds.lastSyncedAt)}`
        : 'Sync active';
    }
  }

  // --- Navigation & Core Actions ---
  function switchView(viewName) {
    currentView = viewName;
    document.querySelectorAll('.nav-tab').forEach((tab) => {
      tab.classList.toggle('is-active', tab.dataset.view === viewName);
    });
    document.querySelectorAll('.view').forEach((sec) => {
      sec.classList.toggle('is-active', sec.id === `view-${viewName}`);
    });
    if (viewName === 'journal') renderJournal();
    if (viewName === 'flock' || viewName === 'pastor-confessions') {
      if (accountCtrl?.isSignedIn()) pollIncomingLinkRequests();
      if (flockStatusCache.size === 0 && (state.flockLinks || []).length > 0) {
        refreshFlockStatuses();
      } else {
        renderFlockPage();
        renderPastorConfessions();
      }
    }
    if (viewName === 'prayers') renderLibrary();
    if (viewName === 'confessions') renderConfessions();
    if (viewName === 'today') renderToday();
  }

  function getTodayPrayersReadIds(entry) {
    if (!entry) return [];
    if (Array.isArray(entry.prayersReadIds)) return entry.prayersReadIds;
    if (entry.checked && entry.prayerId) return [entry.prayerId];
    return [];
  }

  function isPrayerReadInEntry(entry, prayer) {
    if (!entry || !prayer) return false;
    const ids = getTodayPrayersReadIds(entry);
    if (ids.includes(prayer.id)) return true;
    if (Array.isArray(entry.prayersRead) && prayer.title && entry.prayersRead.includes(prayer.title)) return true;
    return false;
  }

  function toggleTodayCheckin() {
    const todayKey = getTodayKey();
    const { prayer } = getDisplayedTodayPrayer();
    const prev = state.checkins[todayKey] || {};

    let ids = [...getTodayPrayersReadIds(prev)];
    let titles = Array.isArray(prev.prayersRead)
      ? [...prev.prayersRead]
      : (prev.checked && prev.prayerTitle ? [prev.prayerTitle] : []);

    if (prayer) {
      const alreadyRead = isPrayerReadInEntry(prev, prayer);
      if (alreadyRead) {
        ids = ids.filter((id) => id !== prayer.id);
        if (prayer.title) titles = titles.filter((t) => t !== prayer.title);
      } else {
        if (!ids.includes(prayer.id)) ids.push(prayer.id);
        if (prayer.title && !titles.includes(prayer.title)) titles.push(prayer.title);
      }
    }

    const anyChecked = ids.length > 0 || titles.length > 0;
    state.checkins[todayKey] = {
      ...prev,
      checked: anyChecked,
      prayerId: prayer?.id || ids[ids.length - 1] || null,
      prayerTitle: titles[titles.length - 1] || '',
      prayersReadIds: ids,
      prayersRead: titles,
      updatedAt: Date.now()
    };

    saveState();
    renderToday();
    renderJournal();
    updateCalendarGoalDot();
    schedulePastorSync();
  }

  function handleReflectionInput(value) {
    const statusEl = document.getElementById('reflection-status');
    statusEl.textContent = 'Saving...';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const todayKey = getTodayKey();
      const { prayer } = getDisplayedTodayPrayer();
      const prev = state.checkins[todayKey] || {};
      const notesMap = getCheckinNotesMap(prev);
      notesMap[activeReflectionPeriod] = value;
      state.checkins[todayKey] = {
        ...prev,
        checked: Boolean(prev.checked),
        prayerId: prayer?.id || prev.prayerId || null,
        prayerTitle: prayer?.title || prev.prayerTitle || '',
        notes: notesMap,
        note: composeCombinedNote(notesMap),
        updatedAt: Date.now()
      };
      saveState();
      statusEl.textContent = 'Saved';
      renderTodayReflectionEditor(state.checkins[todayKey]);
      schedulePastorSync();
    }, 350);
  }

  function moveItem(arr, index, delta) {
    const target = index + delta;
    if (target < 0 || target >= arr.length) return;
    const [item] = arr.splice(index, 1);
    arr.splice(target, 0, item);
    saveState();
    renderLibrary();
    renderToday();
  }

  // --- Mantra Counter Actions ---
  function tapMantraCounter() {
    const mantra = getDisplayedTodayMantra();
    if (!mantra) return;
    const todayKey = getTodayKey();
    if (!state.mantraProgress[todayKey]) state.mantraProgress[todayKey] = {};
    const prev = Number(state.mantraProgress[todayKey][mantra.id] || 0);
    const next = prev + 1;
    state.mantraProgress[todayKey][mantra.id] = next;
    saveState();
    renderTodayMantra();
    schedulePastorSync();

    if (next === (Number(mantra.targetReps) || 5)) {
      showToast(getActionToast('verse'));
    }
  }

  function resetMantraCounter() {
    const mantra = getDisplayedTodayMantra();
    if (!mantra) return;
    const todayKey = getTodayKey();
    if (state.mantraProgress[todayKey]) {
      state.mantraProgress[todayKey][mantra.id] = 0;
      saveState();
    }
    renderTodayMantra();
  }

  // --- Sharing Helpers (Uniform Clean Text + Bare App URL) ---
  function getCleanAppUrl() {
    const path = window.location.pathname.replace(/\/index\.html$/, '/');
    return `${window.location.origin}${path}`;
  }

  async function shareText(title, bodyText) {
    const fullText = `${String(bodyText).trim()}\n\n— Devote\n${getCleanAppUrl()}`;
    if (navigator.share) {
      try {
        await navigator.share({ title, text: fullText });
        return true;
      } catch (err) {
        if (err && err.name === 'AbortError') return false;
      }
    }
    try {
      await navigator.clipboard.writeText(fullText);
      showToast('Copied to clipboard.');
      return true;
    } catch {
      prompt('Copy this text:', fullText);
      return true;
    }
  }

  function formatConfessionForShare(conf) {
    const lines = [
      `[${conf.category || 'Confession'}] — ${formatTimestamp(conf.createdAt)}`,
      conf.body
    ];
    if (conf.penance) {
      const by = conf.assignedBy ? ` (${conf.assignedBy})` : '';
      lines.push(`Penance / Resolution${by}: ${conf.penance}${conf.penanceDone ? ' (Done)' : ''}`);
    } else if (conf.assignedBy) {
      lines.push(`Assigned by: ${conf.assignedBy}`);
    }
    return lines.join('\n');
  }

  async function shareSingleConfession(conf) {
    const encHash = await createEncryptedShareHash({
      kind: 'confession',
      confessionId: conf.id,
      category: conf.category || 'Confession',
      body: conf.body,
      createdAt: conf.createdAt || Date.now()
    });

    let ok = false;
    if (encHash) {
      const url = `${getCleanAppUrl()}${encHash}`;
      ok = await shareWithImportLink({
        title: `Confession [${conf.category || 'Confession'}] — Devote`,
        previewText: `Confession [${conf.category || 'Confession'}] — Open to read & assign penance`,
        url
      });
    } else {
      ok = await shareText('Confession — Devote', formatConfessionForShare(conf));
    }

    if (ok && conf.status === 'carried') {
      if (confirm('Mark this confession as Confessed?')) {
        conf.status = 'confessed';
        conf.updatedAt = Date.now();
        saveState();
        renderConfessions();
        renderNavBadges();
        renderBanners();
      }
    }
  }

  async function shareCarriedBundle() {
    const carried = state.confessions
      .filter((c) => c.status === 'carried')
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    if (carried.length === 0) return;

    const bundleText =
      `Confessions (${carried.length})\n` +
      `────────────────────\n\n` +
      carried.map(formatConfessionForShare).join('\n\n────────────────────\n\n');

    const ok = await shareText('Confessions — Devote', bundleText);
    if (ok && confirm(`Mark all ${carried.length} carried confession${carried.length === 1 ? '' : 's'} as Confessed?`)) {
      const now = Date.now();
      carried.forEach((c) => {
        c.status = 'confessed';
        c.updatedAt = now;
      });
      saveState();
      renderConfessions();
      renderNavBadges();
      renderBanners();
    }
  }

  // --- Shareable Prayers (Clean Text + Compact Compressed Import Links) ---
  function isUneditedBasePrayer(prayer) {
    if (!prayer || !prayer.isBase) return false;
    const baseMatch = (BASE.prayers || []).find((bp) => bp.id === prayer.id);
    return Boolean(baseMatch && baseMatch.title === prayer.title && baseMatch.body === prayer.body);
  }

  function isUneditedBaseAffirmation(aff) {
    if (!aff || !aff.isBase) return false;
    const baseMatch = (BASE.affirmations || []).find((ba) => ba.id === aff.id);
    return Boolean(baseMatch && baseMatch.text === aff.text);
  }

  async function createEncryptedShareHash(payload) {
    try {
      const enc = await encryptForShare(payload);
      if (!enc) return null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(`${SHARE_API_URL}/share`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ct: enc.ct, iv: enc.iv }),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = await res.json();
      return data && typeof data.id === 'string' ? `#e=${data.id}.${enc.key}` : null;
    } catch {
      return null;
    }
  }

  async function buildPrayerImportUrl(prayer) {
    const baseUrl = getCleanAppUrl();
    if (isUneditedBasePrayer(prayer) && !prayer.assignedBy) {
      return `${baseUrl}#bp=${encodeURIComponent(prayer.id)}`;
    }
    const encHash = await createEncryptedShareHash({
      kind: 'prayer',
      title: prayer.title,
      tag: prayer.tag || '',
      assignedBy: prayer.assignedBy || '',
      body: prayer.body
    });
    if (encHash) {
      return `${baseUrl}${encHash}`;
    }
    const compact = JSON.stringify([prayer.title, prayer.tag || '', prayer.body, prayer.assignedBy || '']);
    const compressed = await compressToBase64Url(compact).catch(() => null);
    return compressed ? `${baseUrl}#zp=${compressed}` : `${baseUrl}#share=${encodeBase64Url(JSON.stringify({ t: prayer.title, g: prayer.tag || '', b: prayer.body }))}`;
  }

  async function buildAffirmationImportUrl(aff) {
    const baseUrl = getCleanAppUrl();
    if (isUneditedBaseAffirmation(aff) && !aff.assignedBy) {
      return `${baseUrl}#ba=${encodeURIComponent(aff.id)}`;
    }
    const encHash = await createEncryptedShareHash({
      kind: 'micro',
      title: '',
      tag: aff.tag || '',
      assignedBy: aff.assignedBy || '',
      body: aff.text,
      targetReps: aff.targetReps || 5
    });
    if (encHash) {
      return `${baseUrl}${encHash}`;
    }
    const compact = JSON.stringify([aff.text, aff.tag || '', aff.targetReps || 5, aff.assignedBy || '']);
    const compressed = await compressToBase64Url(compact).catch(() => null);
    return compressed ? `${baseUrl}#za=${compressed}` : `${baseUrl}#za0=${encodeBase64Url(compact)}`;
  }

  async function shareWithImportLink({ title, previewText, url }) {
    const combinedText = `${previewText}\n${url}`;
    if (navigator.share) {
      try {
        // Embed url directly inside text so apps like Telegram never drop the separate url field
        await navigator.share({ title, text: combinedText });
        return true;
      } catch (err) {
        if (err && err.name === 'AbortError') return false;
      }
    }
    try {
      await navigator.clipboard.writeText(combinedText);
      showToast('Share link copied!');
      return true;
    } catch {
      prompt('Copy to share:', combinedText);
      return true;
    }
  }

  async function renderPrayerOrVerseCardBlob(item, kind) {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }

    const theme = normalizeTheme(state.settings.theme);
    const isPublic = Boolean(state.settings.publicReading);
    const palettes = {
      cobalt: {
        bg: '#090B10',
        glow: 'rgba(37, 99, 235, 0.24)',
        surface: '#111520',
        inset: '#0C1018',
        border: 'rgba(59, 130, 246, 0.28)',
        borderStrong: 'rgba(56, 189, 248, 0.5)',
        ink: '#ECF2FA',
        secondary: '#94A3B8',
        muted: '#64748B',
        accent: '#38BDF8',
        stitch: null
      },
      blackout: {
        bg: '#000000',
        glow: 'rgba(37, 99, 235, 0.16)',
        surface: '#0A0D14',
        inset: '#05070B',
        border: 'rgba(59, 130, 246, 0.3)',
        borderStrong: 'rgba(56, 189, 248, 0.5)',
        ink: '#ECF2FA',
        secondary: '#94A3B8',
        muted: '#64748B',
        accent: '#38BDF8',
        stitch: null
      },
      leather: {
        bg: '#120D0A',
        glow: 'rgba(200, 155, 84, 0.22)',
        surface: '#1C1410',
        inset: '#150F0B',
        border: 'rgba(200, 155, 84, 0.3)',
        borderStrong: 'rgba(229, 194, 122, 0.58)',
        ink: '#F4ECE1',
        secondary: '#BCA995',
        muted: '#847261',
        accent: '#E5C27A',
        stitch: 'rgba(200, 155, 84, 0.25)'
      }
    };
    const p = palettes[theme] || palettes.cobalt;
    const isMicro = kind === 'micro';

    const W = 1080;
    const pad = 64;
    const cardX = pad;
    const cardW = W - pad * 2;
    const innerPad = 52;
    const textMaxW = cardW - innerPad * 2;

    const titleText = isMicro ? '' : displayPublic(item.title || 'Prayer');
    const bodyText = displayPublic(isMicro ? `“${item.text}”` : item.body);
    const tagText = (item.tag || (isMicro ? 'VERSE' : 'PRAYER')).toUpperCase();
    const assignedText = item.assignedBy ? `ASSIGNED BY ${displayPublic(item.assignedBy).toUpperCase()}` : '';

    // Dynamically adjust prayer font size for very long prayers so 100% fits cleanly
    const measureCanvas = document.createElement('canvas');
    const mCtx = measureCanvas.getContext('2d');
    let bodyFontSize = isMicro ? 44 : 30;
    let bodyLineH = isMicro ? 64 : 46;
    if (!isMicro && bodyText.length > 1400) {
      bodyFontSize = 26;
      bodyLineH = 40;
    }

    mCtx.font = isMicro
      ? `italic 500 ${bodyFontSize}px "Source Serif 4", Georgia, serif`
      : `500 ${bodyFontSize}px "Source Serif 4", Georgia, serif`;
    const bodyLines = wrapCanvasText(mCtx, bodyText, isMicro ? textMaxW - 56 : textMaxW);

    let titleLines = [];
    if (!isMicro) {
      mCtx.font = '400 52px "DM Serif Display", Georgia, serif';
      titleLines = wrapCanvasText(mCtx, titleText, textMaxW);
    }

    const headerH = 84;
    const pillsH = 52;
    const titleH = titleLines.length > 0 ? titleLines.length * 62 + 24 : 0;
    const bodyBlockH = isMicro
      ? 48 + bodyLines.length * bodyLineH + 48
      : bodyLines.length * bodyLineH + 16;
    const footerH = 70;
    const contentH = headerH + 22 + pillsH + 22 + titleH + bodyBlockH + 34 + footerH;
    const H = pad * 2 + innerPad * 2 + contentH;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, W, H);
    const grad = ctx.createRadialGradient(W / 2, 0, 40, W / 2, 0, W * 0.72);
    grad.addColorStop(0, p.glow);
    grad.addColorStop(1, 'transparent');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    const cardY = pad;
    const cardH = H - pad * 2;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 16);
    ctx.fillStyle = p.surface;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = p.border;
    ctx.stroke();

    if (p.stitch) {
      ctx.save();
      drawRoundedRect(ctx, cardX + 14, cardY + 14, cardW - 28, cardH - 28, 10);
      ctx.setLineDash([8, 8]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = p.stitch;
      ctx.stroke();
      ctx.restore();
    }

    const shimmer = ctx.createLinearGradient(cardX + 40, 0, cardX + cardW - 40, 0);
    shimmer.addColorStop(0, 'transparent');
    shimmer.addColorStop(0.5, p.accent);
    shimmer.addColorStop(1, 'transparent');
    ctx.fillStyle = shimmer;
    ctx.fillRect(cardX + 40, cardY, cardW - 80, 2);

    let y = cardY + innerPad;
    const leftX = cardX + innerPad;
    const rightX = cardX + cardW - innerPad;

    let brandOffsetX = leftX;
    if (!isPublic) {
      const iconImg = await loadImageSafe('./icon.svg?v=28');
      if (iconImg) {
        ctx.drawImage(iconImg, leftX, y, 50, 50);
        brandOffsetX = leftX + 66;
      }
    }

    ctx.textBaseline = 'top';
    ctx.fillStyle = p.ink;
    ctx.font = '400 38px "DM Serif Display", Georgia, serif';
    ctx.fillText(isPublic ? 'Daily Devotions' : 'Devote', brandOffsetX, y + 4);

    ctx.textAlign = 'right';
    ctx.fillStyle = p.muted;
    ctx.font = '600 18px "Inter", sans-serif';
    ctx.fillText(isMicro ? 'DAILY VERSE' : 'DAILY PRAYER', rightX, y + 18);
    ctx.textAlign = 'left';

    y += headerH + 22;

    // Pills row
    const pills = [{ text: tagText, accent: true }];
    if (assignedText) pills.push({ text: assignedText, accent: false });
    if (isMicro) pills.push({ text: `${item.targetReps || 5}× REPS`, accent: false });

    let px = leftX;
    ctx.font = '600 17px "Inter", sans-serif';
    pills.forEach((pill) => {
      const pw = ctx.measureText(pill.text).width + 30;
      drawRoundedRect(ctx, px, y + 4, pw, 38, 6);
      ctx.fillStyle = p.inset;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = pill.accent ? p.borderStrong : p.border;
      ctx.stroke();
      ctx.fillStyle = pill.accent ? p.accent : p.secondary;
      ctx.fillText(pill.text, px + 15, y + 14);
      px += pw + 12;
    });

    y += pillsH + 22;

    // Title (for prayers)
    if (titleLines.length > 0) {
      ctx.fillStyle = p.ink;
      ctx.font = '400 52px "DM Serif Display", Georgia, serif';
      titleLines.forEach((line) => {
        ctx.fillText(line, leftX, y);
        y += 62;
      });
      y += 24;
    }

    // Body (framed quote box for Verses, clean editorial flow for Prayers)
    if (isMicro) {
      drawRoundedRect(ctx, leftX, y, textMaxW, bodyBlockH, 10);
      ctx.fillStyle = p.inset;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = p.border;
      ctx.stroke();

      ctx.fillStyle = p.ink;
      ctx.font = `italic 500 ${bodyFontSize}px "Source Serif 4", Georgia, serif`;
      let by = y + 48;
      bodyLines.forEach((line) => {
        if (line) ctx.fillText(line, leftX + 28, by);
        by += bodyLineH;
      });
      y += bodyBlockH;
    } else {
      ctx.fillStyle = p.ink;
      ctx.font = `500 ${bodyFontSize}px "Source Serif 4", Georgia, serif`;
      bodyLines.forEach((line) => {
        if (line) ctx.fillText(line, leftX, y);
        y += bodyLineH;
      });
      y += 16;
    }

    // Footer
    y += 34;
    ctx.fillStyle = p.border;
    ctx.fillRect(leftX, y, textMaxW, 1.5);

    ctx.fillStyle = p.muted;
    ctx.font = '600 18px "Inter", sans-serif';
    ctx.fillText(isPublic ? 'DAILY DEVOTIONS' : 'DEVOTE', leftX, y + 24);

    ctx.textAlign = 'right';
    ctx.fillStyle = p.secondary;
    ctx.font = '500 18px "Inter", sans-serif';
    ctx.fillText('omegapig-clay.github.io/devote', rightX, y + 24);
    ctx.textAlign = 'left';

    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  }

  function closeCardSaveModal() {
    const modal = document.getElementById('card-save-modal');
    if (modal) modal.hidden = true;
    if (pendingCardSave?.objectUrl) {
      URL.revokeObjectURL(pendingCardSave.objectUrl);
    }
    pendingCardSave = null;
  }

  async function openCardSaveModal(item, kind) {
    if (!item) return;
    try {
      const isMicro = kind === 'micro';
      const blob = await renderPrayerOrVerseCardBlob(item, kind);
      if (!blob) throw new Error('Could not generate card');
      if (pendingCardSave?.objectUrl) URL.revokeObjectURL(pendingCardSave.objectUrl);
      const objectUrl = URL.createObjectURL(blob);
      const slug = (isMicro ? 'verse' : (item.title || 'prayer'))
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 36) || 'card';
      const filename = `devote-${slug}.png`;
      const title = isMicro ? 'Devote — Daily Verse' : `Devote — ${item.title || 'Prayer'}`;
      pendingCardSave = { blob, objectUrl, filename, title };

      const img = document.getElementById('card-save-preview-img');
      if (img) img.src = objectUrl;
      const modal = document.getElementById('card-save-modal');
      if (modal) modal.hidden = false;
    } catch {
      showToast('Could not render card image.');
    }
  }

  async function sharePrayerOrVerseCard(item, kind) {
    if (!item) return;
    try {
      const isMicro = kind === 'micro';
      const [blob, url] = await Promise.all([
        renderPrayerOrVerseCardBlob(item, kind),
        isMicro ? buildAffirmationImportUrl(item) : buildPrayerImportUrl(item)
      ]);
      if (!blob) throw new Error('Could not generate card');

      // Copy short import link to clipboard as backup in case a social app strips caption text
      if (navigator.clipboard && url) {
        navigator.clipboard.writeText(url).catch(() => {});
      }

      const slug = (isMicro ? 'verse' : (item.title || 'prayer'))
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32) || 'item';
      const filename = `devote-${slug}.png`;
      const file = new File([blob], filename, { type: 'image/png' });
      const byLine = item.assignedBy ? ` (Assigned by ${item.assignedBy})` : '';
      const caption = isMicro
        ? `“${item.text}”\n${url}`
        : `${item.title}${byLine} — Devote\n${url}`;

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            title: isMicro ? 'Devote — Verse' : `Devote — ${item.title}`,
            text: caption,
            files: [file]
          });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }

      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(objUrl);
      showToast('Card saved (PNG) — import link copied!');
    } catch {
      showToast('Could not generate card.');
    }
  }

  async function sharePrayerText(prayer) {
    if (!prayer) return;
    const url = await buildPrayerImportUrl(prayer);
    const byLine = prayer.assignedBy ? ` (Assigned by ${prayer.assignedBy})` : '';
    await shareWithImportLink({
      title: `Devote — ${prayer.title}`,
      previewText: `${prayer.title}${byLine} — Devote`,
      url
    });
  }

  async function shareAffirmationText(aff) {
    if (!aff) return;
    const url = await buildAffirmationImportUrl(aff);
    const byLine = aff.assignedBy ? ` — ${aff.assignedBy}` : '';
    await shareWithImportLink({
      title: 'Devote — Verse',
      previewText: `“${aff.text}”${byLine}`,
      url
    });
  }

  function openSharedPreviewModal() {
    if (!pendingSharedPrayer) return;
    const isMicro = pendingSharedPrayer.kind === 'micro';
    document.getElementById('shared-preview-kicker').textContent = isMicro ? 'Shared Verse' : 'Shared Prayer';

    const tagEl = document.getElementById('shared-preview-tag');
    if (pendingSharedPrayer.tag) {
      tagEl.textContent = pendingSharedPrayer.tag;
      tagEl.hidden = false;
    } else {
      tagEl.hidden = true;
    }

    const assignedEl = document.getElementById('shared-preview-assigned');
    if (pendingSharedPrayer.assignedBy) {
      assignedEl.textContent = `Assigned by ${pendingSharedPrayer.assignedBy}`;
      assignedEl.hidden = false;
    } else {
      assignedEl.hidden = true;
    }

    const headingEl = document.getElementById('shared-preview-heading');
    headingEl.textContent = isMicro ? 'Daily Verse' : pendingSharedPrayer.title;
    headingEl.hidden = isMicro;

    const bodyEl = document.getElementById('shared-preview-body');
    bodyEl.textContent = isMicro ? `“${pendingSharedPrayer.body}”` : pendingSharedPrayer.body;
    bodyEl.style.fontStyle = isMicro ? 'italic' : 'normal';

    document.getElementById('input-shared-assigned').value = pendingSharedPrayer.assignedBy || '';
    document.getElementById('input-shared-active').checked = true;
    document.getElementById('btn-confirm-shared').textContent = isMicro ? 'Add to My Verses' : 'Add to My Prayers';
    document.getElementById('shared-preview-modal').hidden = false;
  }

  function openConfessionReviewModal() {
    if (!pendingSharedConfession) return;
    document.getElementById('review-conf-category').textContent = pendingSharedConfession.category || 'Confession';
    document.getElementById('review-conf-time').textContent = pendingSharedConfession.createdAt
      ? formatTimestamp(pendingSharedConfession.createdAt)
      : '';
    document.getElementById('review-conf-body').textContent = pendingSharedConfession.body;
    document.getElementById('input-reply-penance').value = '';
    document.getElementById('input-reply-assigned').value = '';
    document.getElementById('confession-review-modal').hidden = false;
  }

  function closeConfessionReviewModal() {
    pendingSharedConfession = null;
    document.getElementById('confession-review-modal').hidden = true;
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  async function sendPenanceReply(event) {
    event.preventDefault();
    if (!pendingSharedConfession) return;
    const penance = document.getElementById('input-reply-penance').value.trim();
    const assignedBy = document.getElementById('input-reply-assigned').value.trim();
    if (!penance) return;

    const encHash = await createEncryptedShareHash({
      kind: 'penance',
      confessionId: pendingSharedConfession.confessionId || '',
      category: pendingSharedConfession.category || 'Confession',
      penance,
      assignedBy
    });

    if (!encHash) {
      showToast('Could not create encrypted penance link (check connection).');
      return;
    }

    const url = `${getCleanAppUrl()}${encHash}`;
    const byText = assignedBy ? ` (by ${assignedBy})` : '';
    const ok = await shareWithImportLink({
      title: `Penance Assigned${byText} — Devote`,
      previewText: `Penance Assigned${byText} — Tap to accept in Devote`,
      url
    });
    if (ok) {
      closeConfessionReviewModal();
    }
  }

  function openPenanceReceivedModal() {
    if (!pendingSharedPenance) return;
    const assignedEl = document.getElementById('received-penance-assigned');
    if (pendingSharedPenance.assignedBy) {
      assignedEl.textContent = `Assigned by ${pendingSharedPenance.assignedBy}`;
      assignedEl.hidden = false;
    } else {
      assignedEl.hidden = true;
    }

    const match = state.confessions.find((c) => c.id === pendingSharedPenance.confessionId);
    const ctxEl = document.getElementById('received-penance-context');
    if (match) {
      ctxEl.textContent = `For your [${match.category || 'Confession'}] confession: “${match.body.slice(0, 80)}${match.body.length > 80 ? '…' : ''}”`;
      ctxEl.hidden = false;
    } else {
      ctxEl.textContent = `For [${pendingSharedPenance.category || 'Confession'}] (will be added to your Confessions log).`;
      ctxEl.hidden = false;
    }

    document.getElementById('received-penance-body').textContent = pendingSharedPenance.penance;
    document.getElementById('penance-received-modal').hidden = false;
  }

  function closePenanceReceivedModal() {
    pendingSharedPenance = null;
    document.getElementById('penance-received-modal').hidden = true;
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function acceptReceivedPenance() {
    if (!pendingSharedPenance) return;
    const match = state.confessions.find((c) => c.id === pendingSharedPenance.confessionId);
    if (match) {
      match.penance = pendingSharedPenance.penance;
      if (pendingSharedPenance.assignedBy) match.assignedBy = pendingSharedPenance.assignedBy;
      match.penanceDone = false;
      if (match.status === 'carried') match.status = 'confessed';
      match.updatedAt = Date.now();
    } else {
      state.confessions.push({
        id: generateId('conf'),
        category: pendingSharedPenance.category || 'Confession',
        status: 'confessed',
        body: '(Assigned penance)',
        penance: pendingSharedPenance.penance,
        assignedBy: pendingSharedPenance.assignedBy || '',
        penanceDone: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
    }

    closePenanceReceivedModal();
    saveState();
    renderAll();
    switchView('confessions');
    showToast('Penance accepted and added to Confessions.');
  }

  async function checkIncomingSharedPrayer() {
    const hash = window.location.hash || '';
    if (!hash) return;
    if (hash.startsWith('#sync=')) {
      const parsed = parseSyncKeyString(hash);
      history.replaceState(null, '', window.location.pathname + window.location.search);
      if (!parsed || !deviceSync) {
        return;
      }
      const existing = deviceSync.getCreds();
      if (existing && existing.syncId === parsed.syncId) {
        // Already linked to this exact sync vault — silently ignore stale URL hash
        return;
      }
      let ignored = [];
      try {
        ignored = JSON.parse(localStorage.getItem('devote_ignored_sync_ids') || '[]');
        if (!Array.isArray(ignored)) ignored = [];
      } catch { ignored = []; }
      if (ignored.includes(parsed.syncId)) {
        return;
      }
      const rememberIgnored = () => {
        try {
          const next = Array.from(new Set([...ignored, parsed.syncId])).slice(-30);
          localStorage.setItem('devote_ignored_sync_ids', JSON.stringify(next));
        } catch {}
      };
      if (confirm('Link this device to your encrypted Devote Sync vault and merge your data?')) {
        const ok = await deviceSync.linkWithKey(`${parsed.syncId}.${parsed.syncToken}.${parsed.key}`);
        if (!ok) rememberIgnored();
      } else {
        rememberIgnored();
      }
      return;
    }
    try {
      if (hash.startsWith('#i=')) {
        const parts = hash.slice('#i='.length).split('.');
        const shortCode = (parts[0] || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const keyB64 = parts[1] || '';
        if (shortCode && keyB64) {
          const res = await fetch(`${SHARE_API_URL}/invite/${shortCode}`);
          if (!res.ok) {
            history.replaceState(null, '', window.location.pathname + window.location.search);
            showToast('Invite link expired or already used.');
            return;
          }
          const info = await res.json();
          let senderName = '';
          if (info?.metaEnc?.ct && info?.metaEnc?.iv) {
            try {
              const dec = await decryptFromShare(info.metaEnc.ct, info.metaEnc.iv, keyB64);
              if (typeof dec?.name === 'string') senderName = dec.name.trim().slice(0, 40);
            } catch {}
          }
          if (info?.inviteRole === 'acolyte') {
            pendingAcolyteInvite = { shortCode, key: keyB64, pastorName: senderName || 'Pastor' };
            if (sessionUnlocked) openAcolyteInviteModal();
          } else {
            pendingPastorInvite = { shortCode, key: keyB64, acolyteAlias: senderName || 'Acolyte' };
            if (sessionUnlocked) openPastorInviteModal();
          }
          return;
        }
      } else if (hash.startsWith('#pl=')) {
        const parts = hash.slice('#pl='.length).split('.');
        const channelId = (parts[0] || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const inviteCode = (parts[1] || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const keyB64 = parts[2] || '';
        let acolyteAlias = 'Acolyte';
        if (parts[3]) {
          try {
            acolyteAlias = new TextDecoder().decode(base64UrlToBytes(parts[3])).slice(0, 40) || 'Acolyte';
          } catch {}
        }
        if (channelId && inviteCode && keyB64) {
          pendingPastorInvite = { channelId, inviteCode, key: keyB64, acolyteAlias };
          if (sessionUnlocked) openPastorInviteModal();
          return;
        }
      } else if (hash.startsWith('#al=')) {
        const parts = hash.slice('#al='.length).split('.');
        const channelId = (parts[0] || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const inviteCode = (parts[1] || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const keyB64 = parts[2] || '';
        let pastorName = 'Pastor';
        if (parts[3]) {
          try {
            pastorName = new TextDecoder().decode(base64UrlToBytes(parts[3])).slice(0, 40) || 'Pastor';
          } catch {}
        }
        if (channelId && inviteCode && keyB64) {
          pendingAcolyteInvite = { channelId, inviteCode, key: keyB64, pastorName };
          if (sessionUnlocked) openAcolyteInviteModal();
          return;
        }
      } else if (hash.startsWith('#e=')) {
        const [rawId, keyB64] = hash.slice('#e='.length).split('.');
        const id = (rawId || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        if (id && keyB64) {
          const res = await fetch(`${SHARE_API_URL}/share/${id}`);
          if (res.ok) {
            const blob = await res.json();
            if (blob && blob.ct && blob.iv) {
              const data = await decryptFromShare(blob.ct, blob.iv, keyB64);
              if (data && data.kind === 'confession' && typeof data.body === 'string') {
                pendingSharedConfession = {
                  confessionId: typeof data.confessionId === 'string' ? data.confessionId : '',
                  category: typeof data.category === 'string' ? data.category.slice(0, 40) : 'Confession',
                  body: data.body.slice(0, 5000),
                  createdAt: Number(data.createdAt) || Date.now()
                };
                if (sessionUnlocked) openConfessionReviewModal();
                return;
              }
              if (data && data.kind === 'penance' && typeof data.penance === 'string') {
                pendingSharedPenance = {
                  confessionId: typeof data.confessionId === 'string' ? data.confessionId : '',
                  category: typeof data.category === 'string' ? data.category.slice(0, 40) : 'Confession',
                  penance: data.penance.slice(0, 280),
                  assignedBy: typeof data.assignedBy === 'string' ? data.assignedBy.slice(0, 60) : ''
                };
                if (sessionUnlocked) openPenanceReceivedModal();
                return;
              }
              if (data && typeof data.body === 'string') {
                pendingSharedPrayer = {
                  kind: data.kind === 'micro' ? 'micro' : 'prayer',
                  title: typeof data.title === 'string' ? data.title.slice(0, 120) : '',
                  tag: typeof data.tag === 'string' ? data.tag.slice(0, 40) : '',
                  assignedBy: typeof data.assignedBy === 'string' ? data.assignedBy.slice(0, 60) : '',
                  body: data.body.slice(0, 5000),
                  targetReps: Math.max(1, Math.min(99, Number(data.targetReps) || 5))
                };
              }
            }
          } else {
            showToast('That shared link has expired or could not be found.');
          }
        }
      } else if (hash.startsWith('#bp=') || hash.startsWith('#b=')) {
        const prefix = hash.startsWith('#bp=') ? '#bp=' : '#b=';
        const id = decodeURIComponent(hash.slice(prefix.length));
        const bp = (BASE.prayers || []).find((p) => p.id === id);
        if (bp) {
          pendingSharedPrayer = { kind: 'prayer', title: bp.title, tag: bp.tag || '', body: bp.body };
        }
      } else if (hash.startsWith('#ba=')) {
        const id = decodeURIComponent(hash.slice('#ba='.length));
        const ba = (BASE.affirmations || []).find((a) => a.id === id);
        if (ba) {
          pendingSharedPrayer = { kind: 'micro', title: '', tag: ba.tag || '', body: ba.text, targetReps: ba.targetReps || 5 };
        }
      } else if (hash.startsWith('#zp=')) {
        const raw = await decompressFromBase64Url(hash.slice('#zp='.length));
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && typeof arr[0] === 'string' && typeof arr[2] === 'string') {
          pendingSharedPrayer = {
            kind: 'prayer',
            title: arr[0].slice(0, 100),
            tag: typeof arr[1] === 'string' ? arr[1].slice(0, 32) : '',
            body: arr[2].slice(0, 4000)
          };
        }
      } else if (hash.startsWith('#za=') || hash.startsWith('#za0=')) {
        const raw = hash.startsWith('#za=')
          ? await decompressFromBase64Url(hash.slice('#za='.length))
          : decodeBase64Url(hash.slice('#za0='.length));
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && typeof arr[0] === 'string') {
          pendingSharedPrayer = {
            kind: 'micro',
            title: '',
            tag: typeof arr[1] === 'string' ? arr[1].slice(0, 28) : '',
            body: arr[0].slice(0, 280),
            targetReps: Math.max(1, Math.min(99, Number(arr[2]) || 5))
          };
        }
      } else if (hash.startsWith('#z=') || hash.startsWith('#share=')) {
        const rawJson = hash.startsWith('#z=')
          ? await decompressFromBase64Url(hash.slice('#z='.length))
          : decodeBase64Url(hash.slice('#share='.length));
        const parsed = JSON.parse(rawJson);
        if (parsed && typeof parsed.t === 'string' && typeof parsed.b === 'string') {
          pendingSharedPrayer = {
            kind: 'prayer',
            title: parsed.t.slice(0, 100),
            tag: typeof parsed.g === 'string' ? parsed.g.slice(0, 32) : '',
            body: parsed.b.slice(0, 4000)
          };
        }
      }

      if (pendingSharedPrayer) {
        renderBanners();
        if (sessionUnlocked) openSharedPreviewModal();
      }
    } catch {
      pendingSharedPrayer = null;
    }
  }

  function acceptSharedPrayer() {
    if (!pendingSharedPrayer) return;
    const active = document.getElementById('input-shared-active')?.checked !== false;
    const assignedInput = document.getElementById('input-shared-assigned');
    const assignedBy = assignedInput ? assignedInput.value.trim() : (pendingSharedPrayer.assignedBy || '');
    const isMicro = pendingSharedPrayer.kind === 'micro';

    if (isMicro) {
      state.affirmations.push({
        id: generateId('aff'),
        text: pendingSharedPrayer.body,
        tag: pendingSharedPrayer.tag,
        assignedBy,
        targetReps: pendingSharedPrayer.targetReps || 5,
        active,
        isBase: false,
        isPlaceholder: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
    } else {
      state.prayers.push({
        id: generateId('p'),
        title: pendingSharedPrayer.title,
        tag: pendingSharedPrayer.tag,
        assignedBy,
        body: pendingSharedPrayer.body,
        active,
        isBase: false,
        isPlaceholder: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
    }

    pendingSharedPrayer = null;
    document.getElementById('shared-preview-modal').hidden = true;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    saveState();
    renderAll();
    showToast(isMicro ? 'Shared verse added!' : 'Shared prayer added to your rotation!');
  }

  function dismissSharedPrayer() {
    pendingSharedPrayer = null;
    document.getElementById('shared-preview-modal').hidden = true;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    renderBanners();
  }

  // --- Reminders & RFC 5545 .ics Calendar Export ---
  function exportPrayerReminderIcs() {
    exportPrayerIcsFile(state.settings, showToast);
  }

  function exportConfessionReminderIcs() {
    exportConfessionIcsFile(state.settings, showToast);
  }

  async function enableBrowserNotifications() {
    if (!('Notification' in window)) return;
    if (Notification.permission === 'granted') {
      state.settings.browserNotifsEnabled = !state.settings.browserNotifsEnabled;
      saveState();
      syncSettingsUI();
      showToast(state.settings.browserNotifsEnabled ? 'Browser alerts enabled.' : 'Browser alerts paused.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      state.settings.browserNotifsEnabled = true;
      saveState();
      syncSettingsUI();
      new Notification('Devote', { body: 'Local notifications are active.' });
    } else {
      syncSettingsUI();
    }
  }

  function maybeFireLocalNotification() {
    if (!state.settings.browserNotifsEnabled) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (isConfessionOverdue()) {
      new Notification('Devote', { body: 'Confession check-in is due.' });
    }
  }

  // --- Modals: Prayer, Micro-Prayer, Confession ---
  function openPrayerModal(prayer = null) {
    document.getElementById('edit-prayer-id').value = prayer ? prayer.id : '';
    document.getElementById('input-prayer-title').value = prayer ? prayer.title : '';
    document.getElementById('input-prayer-tag').value = prayer ? (prayer.tag || '') : '';
    document.getElementById('input-prayer-assigned').value = prayer ? (prayer.assignedBy || '') : '';
    document.getElementById('input-prayer-body').value = prayer ? prayer.body : '';
    document.getElementById('input-prayer-active').checked = prayer ? prayer.active !== false : true;
    document.getElementById('prayer-modal-title').textContent = prayer ? 'Edit Prayer' : 'New Prayer';
    document.getElementById('btn-delete-prayer').hidden = !prayer;
    document.getElementById('btn-copy-prayer-text').hidden = !prayer;
    document.getElementById('prayer-modal').hidden = false;
    document.getElementById('input-prayer-title').focus();
  }

  function savePrayerForm(event) {
    event.preventDefault();
    const id = document.getElementById('edit-prayer-id').value;
    const title = document.getElementById('input-prayer-title').value.trim();
    const tag = document.getElementById('input-prayer-tag').value.trim();
    const assignedBy = document.getElementById('input-prayer-assigned').value.trim();
    const body = document.getElementById('input-prayer-body').value.trim();
    const active = document.getElementById('input-prayer-active').checked;
    if (!title || !body) return;

    if (id) {
      const idx = state.prayers.findIndex((p) => p.id === id);
      if (idx !== -1) {
        state.prayers[idx] = {
          ...state.prayers[idx],
          title,
          tag,
          assignedBy,
          body,
          active,
          isPlaceholder: false,
          updatedAt: Date.now()
        };
      }
    } else {
      state.prayers.push({
        id: generateId('p'),
        title,
        tag,
        assignedBy,
        body,
        active,
        isBase: false,
        isPlaceholder: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
    }

    saveState();
    document.getElementById('prayer-modal').hidden = true;
    renderAll();
  }

  function deleteCurrentPrayer() {
    const id = document.getElementById('edit-prayer-id').value;
    if (!id) return;
    if (!confirm('Delete this prayer? Your past reflections will still be kept.')) return;
    const target = state.prayers.find((p) => p.id === id);
    if (target?.isBase && !state.dismissedBaseIds.includes(id)) {
      state.dismissedBaseIds.push(id);
    }
    recordDeletedId(id);
    state.prayers = state.prayers.filter((p) => p.id !== id);
    todayOffset = 0;
    saveState();
    pushCloudSyncNow();
    document.getElementById('prayer-modal').hidden = true;
    renderAll();
  }

  function openAffirmationModal(aff = null) {
    document.getElementById('edit-affirmation-id').value = aff ? aff.id : '';
    document.getElementById('input-affirmation-text').value = aff ? aff.text : '';
    document.getElementById('input-affirmation-tag').value = aff ? (aff.tag || '') : '';
    document.getElementById('input-affirmation-assigned').value = aff ? (aff.assignedBy || '') : '';
    document.getElementById('input-affirmation-reps').value = aff ? (aff.targetReps || 5) : 5;
    document.getElementById('input-affirmation-active').checked = aff ? aff.active !== false : true;
    document.getElementById('affirmation-modal-title').textContent = aff ? 'Edit Verse' : 'New Verse';
    document.getElementById('btn-delete-affirmation').hidden = !aff;
    document.getElementById('affirmation-modal').hidden = false;
    document.getElementById('input-affirmation-text').focus();
  }

  function saveAffirmationForm(event) {
    event.preventDefault();
    const id = document.getElementById('edit-affirmation-id').value;
    const text = document.getElementById('input-affirmation-text').value.trim();
    const tag = document.getElementById('input-affirmation-tag').value.trim();
    const assignedBy = document.getElementById('input-affirmation-assigned').value.trim();
    const targetReps = Math.max(1, Math.min(99, parseInt(document.getElementById('input-affirmation-reps').value, 10) || 5));
    const active = document.getElementById('input-affirmation-active').checked;
    if (!text) return;

    if (id) {
      const idx = state.affirmations.findIndex((a) => a.id === id);
      if (idx !== -1) {
        state.affirmations[idx] = {
          ...state.affirmations[idx],
          text,
          tag,
          assignedBy,
          targetReps,
          active,
          isPlaceholder: false,
          updatedAt: Date.now()
        };
      }
    } else {
      state.affirmations.push({
        id: generateId('aff'),
        text,
        tag,
        assignedBy,
        targetReps,
        active,
        isBase: false,
        isPlaceholder: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
    }

    saveState();
    document.getElementById('affirmation-modal').hidden = true;
    renderAll();
  }

  function deleteCurrentAffirmation() {
    const id = document.getElementById('edit-affirmation-id').value;
    if (!id) return;
    if (!confirm('Delete this verse?')) return;
    const target = state.affirmations.find((a) => a.id === id);
    if (target?.isBase && !state.dismissedBaseIds.includes(id)) {
      state.dismissedBaseIds.push(id);
    }
    recordDeletedId(id);
    state.affirmations = state.affirmations.filter((a) => a.id !== id);
    mantraOffset = 0;
    saveState();
    pushCloudSyncNow();
    document.getElementById('affirmation-modal').hidden = true;
    renderAll();
  }

  function openConfessionModal(conf = null) {
    document.getElementById('edit-confession-id').value = conf ? conf.id : '';
    document.getElementById('input-confession-category').value = conf ? (conf.category || '') : '';
    document.getElementById('input-confession-status').value = conf ? (conf.status || 'carried') : 'carried';
    document.getElementById('input-confession-body').value = conf ? conf.body : '';
    document.getElementById('input-confession-penance').value = conf ? (conf.penance || '') : '';
    document.getElementById('input-confession-assigned').value = conf ? (conf.assignedBy || '') : '';
    document.getElementById('confession-modal-title').textContent = conf ? 'Edit Confession' : 'New Confession';
    document.getElementById('btn-delete-confession').hidden = !conf;

    // Render per-Pastor sharing checkboxes when ≥ 1 Pastor is linked
    const pastorsField = document.getElementById('confession-pastors-field');
    const pastorsList = document.getElementById('confession-pastors-list');
    const showAliasBox = document.getElementById('input-confession-show-alias');
    if (showAliasBox) showAliasBox.checked = Boolean(conf?.shareAliasToFlock);
    if (pastorsField && pastorsList) {
      const links = state.pastorLinks || [];
      if (links.length > 0) {
        const selected = new Set(Array.isArray(conf?.sharedPastorIds) ? conf.sharedPastorIds : []);
        pastorsList.innerHTML = links.map((l) => `
          <label class="pastor-share-chip">
            <input type="checkbox" value="${escapeHtml(l.channelId)}" ${selected.has(l.channelId) ? 'checked' : ''} />
            <span>${escapeHtml(l.pastorAlias)}</span>
          </label>
        `).join('');
        pastorsField.hidden = false;
      } else {
        pastorsList.innerHTML = '';
        pastorsField.hidden = true;
      }
    }

    document.getElementById('confession-modal').hidden = false;
    document.getElementById('input-confession-body').focus();
  }

  function syncConfessionToFlockBoards(conf, prevSharedIds = []) {
    const links = state.pastorLinks || [];
    if (links.length === 0 || !conf) return;
    const nowSet = new Set(Array.isArray(conf.sharedPastorIds) ? conf.sharedPastorIds : []);
    const prevSet = new Set(Array.isArray(prevSharedIds) ? prevSharedIds : []);
    links.forEach((l) => {
      if (!l.flockRoom) return;
      if (nowSet.has(l.channelId)) {
        publishConfessionToFlock(SHARE_API_URL, l, conf);
      } else if (prevSet.has(l.channelId)) {
        removeConfessionFromFlock(SHARE_API_URL, l, conf.id);
      }
    });
  }

  function saveConfessionForm(event) {
    event.preventDefault();
    const id = document.getElementById('edit-confession-id').value;
    const category = document.getElementById('input-confession-category').value.trim() || 'Honesty';
    const status = document.getElementById('input-confession-status').value;
    const body = document.getElementById('input-confession-body').value.trim();
    const penance = document.getElementById('input-confession-penance').value.trim();
    const assignedBy = document.getElementById('input-confession-assigned').value.trim();
    const sharedPastorIds = Array.from(
      document.querySelectorAll('#confession-pastors-list input[type="checkbox"]:checked')
    ).map((el) => el.value);
    const shareAliasToFlock = Boolean(document.getElementById('input-confession-show-alias')?.checked);
    if (!body) return;

    let savedConf = null;
    let prevSharedIds = [];
    if (id) {
      const idx = state.confessions.findIndex((c) => c.id === id);
      if (idx !== -1) {
        prevSharedIds = Array.isArray(state.confessions[idx].sharedPastorIds) ? state.confessions[idx].sharedPastorIds : [];
        state.confessions[idx] = {
          ...state.confessions[idx],
          category,
          status,
          body,
          penance,
          assignedBy,
          sharedPastorIds,
          shareAliasToFlock,
          updatedAt: Date.now()
        };
        savedConf = state.confessions[idx];
      }
    } else {
      savedConf = {
        id: generateId('conf'),
        category,
        status,
        body,
        penance,
        assignedBy,
        sharedPastorIds,
        shareAliasToFlock,
        penanceDone: status === 'resolved',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      state.confessions.push(savedConf);
    }

    saveState();
    document.getElementById('confession-modal').hidden = true;
    renderAll();
    schedulePastorSync();
    syncConfessionToFlockBoards(savedConf, prevSharedIds);
  }

  function deleteCurrentConfession() {
    const id = document.getElementById('edit-confession-id').value;
    if (!id) return;
    const existing = state.confessions.find((c) => c.id === id);
    if (existing && Array.isArray(existing.sharedPastorIds) && existing.sharedPastorIds.length > 0) {
      (state.pastorLinks || []).forEach((l) => {
        if (l.flockRoom && existing.sharedPastorIds.includes(l.channelId)) {
          removeConfessionFromFlock(SHARE_API_URL, l, id);
        }
      });
    }
    if (!confirm('Delete this confession permanently?')) return;
    recordDeletedId(id);
    state.confessions = state.confessions.filter((c) => c.id !== id);
    saveState();
    pushCloudSyncNow();
    document.getElementById('confession-modal').hidden = true;
    renderAll();
    schedulePastorSync();
  }

  // --- 4-Digit PIN Overlay Logic ---
  function openPinOverlay(mode) {
    pinMode = mode;
    pinBuffer = '';
    if (mode !== 'set-confirm') pinFirstEntry = '';

    const overlay = document.getElementById('pin-overlay');
    const titleEl = document.getElementById('pin-overlay-title');
    const subEl = document.getElementById('pin-overlay-subtitle');
    const cancelBtn = document.getElementById('btn-pin-cancel');
    const spacer = document.getElementById('pin-key-spacer');
    const forgotBtn = document.getElementById('btn-pin-forgot');

    document.getElementById('pin-error').textContent = '';

    if (mode === 'unlock') {
      titleEl.textContent = 'Enter PIN';
      subEl.textContent = 'Unlock Devote';
      cancelBtn.hidden = true;
      spacer.hidden = false;
      forgotBtn.hidden = false;
    } else if (mode === 'set-first') {
      titleEl.textContent = 'Set 4-Digit PIN';
      subEl.textContent = 'Choose a 4-digit passcode for this device';
      cancelBtn.hidden = false;
      spacer.hidden = true;
      forgotBtn.hidden = true;
    } else if (mode === 'set-confirm') {
      titleEl.textContent = 'Confirm PIN';
      subEl.textContent = 'Re-enter your 4-digit passcode';
      cancelBtn.hidden = false;
      spacer.hidden = true;
      forgotBtn.hidden = true;
    }

    updatePinDots();
    overlay.hidden = false;
  }

  function closePinOverlay() {
    document.getElementById('pin-overlay').hidden = true;
    pinMode = null;
    pinBuffer = '';
    pinFirstEntry = '';
  }

  function updatePinDots() {
    const dots = document.querySelectorAll('#pin-dots .pin-dot');
    dots.forEach((dot, idx) => {
      dot.classList.toggle('is-filled', idx < pinBuffer.length);
    });
  }

  function shakePinDots(errorMsg) {
    const dotsEl = document.getElementById('pin-dots');
    document.getElementById('pin-error').textContent = errorMsg;
    dotsEl.classList.remove('is-shake');
    void dotsEl.offsetWidth;
    dotsEl.classList.add('is-shake');
    pinBuffer = '';
    updatePinDots();
  }

  async function handlePinDigit(digit) {
    if (!pinMode || pinBuffer.length >= 4) return;
    pinBuffer += digit;
    document.getElementById('pin-error').textContent = '';
    updatePinDots();

    if (pinBuffer.length < 4) return;

    const entered = pinBuffer;
    if (pinMode === 'unlock') {
      const hashed = await hashPin(entered);
      if (hashed === state.settings.pinHash) {
        sessionUnlocked = true;
        closePinOverlay();
        if (pendingSharedPrayer) openSharedPreviewModal();
        else if (pendingSharedConfession) openConfessionReviewModal();
        else if (pendingSharedPenance) openPenanceReceivedModal();
        else if (pendingPastorInvite) openPastorInviteModal();
        else if (pendingAcolyteInvite) openAcolyteInviteModal();
        else if (!state.settings.roleChosen) document.getElementById('role-onboarding-modal').hidden = false;
        else maybePromptAccountOnBoot();
      } else {
        shakePinDots('Incorrect PIN. Try again.');
      }
    } else if (pinMode === 'set-first') {
      pinFirstEntry = entered;
      setTimeout(() => openPinOverlay('set-confirm'), 140);
    } else if (pinMode === 'set-confirm') {
      if (entered === pinFirstEntry) {
        state.settings.pinHash = await hashPin(entered);
        sessionUnlocked = true;
        saveState();
        closePinOverlay();
        applyAppearance();
        syncSettingsUI();
        showToast('4-digit PIN lock enabled.');
      } else {
        shakePinDots('PINs did not match. Try again.');
      }
    }
  }

  // --- Backup Export / Import ---
  function exportBackup() {
    const payload = {
      app: 'Devote',
      version: 2,
      exportedAt: new Date().toISOString(),
      data: state
    };
    downloadFile(
      `devote-backup-${getTodayKey()}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    document.getElementById('backup-feedback').textContent = 'Backup downloaded.';
  }

  function importBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const incoming = parsed.data || parsed;
        if (!Array.isArray(incoming.prayers)) throw new Error('Invalid backup');

        state = {
          ...structuredClone(DEFAULT_STATE),
          ...incoming,
          prayers: incoming.prayers,
          affirmations: Array.isArray(incoming.affirmations) ? incoming.affirmations : state.affirmations,
          confessions: Array.isArray(incoming.confessions) ? incoming.confessions : [],
          checkins: incoming.checkins && typeof incoming.checkins === 'object' ? incoming.checkins : {},
          mantraProgress: incoming.mantraProgress && typeof incoming.mantraProgress === 'object' ? incoming.mantraProgress : {},
          usageSeconds: incoming.usageSeconds && typeof incoming.usageSeconds === 'object' ? incoming.usageSeconds : {},
          pastorLinks: Array.isArray(incoming.pastorLinks) ? incoming.pastorLinks : [],
          flockLinks: Array.isArray(incoming.flockLinks) ? incoming.flockLinks : [],
          dismissedBaseIds: Array.isArray(incoming.dismissedBaseIds) ? incoming.dismissedBaseIds : [],
          deletedIds: Array.isArray(incoming.deletedIds) ? incoming.deletedIds : [],
          myFlockRoom: incoming.myFlockRoom && incoming.myFlockRoom.flockId ? incoming.myFlockRoom : null,
          settings: {
            ...DEFAULT_STATE.settings,
            ...(incoming.settings || {})
          }
        };
        state.settings.theme = normalizeTheme(state.settings.theme);
        todayOffset = 0;
        mantraOffset = 0;
        saveState();
        renderAll();
        document.getElementById('backup-feedback').textContent = 'Backup restored successfully.';
      } catch {
        document.getElementById('backup-feedback').textContent = 'Could not read that backup file.';
      }
    };
    reader.readAsText(file);
  }

  // --- Usage Calendar & Active Time Tracking ---
  function getDailyUsageGoalSeconds() {
    const mins = Number(state.settings?.usageGoalMinutes);
    return Math.max(1, Number.isFinite(mins) && mins > 0 ? mins : 5) * 60;
  }

  function formatUsageDuration(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const rem = sec % 60;
    if (hrs > 0) {
      return `${hrs}h ${String(mins).padStart(2, '0')}m`;
    }
    return `${mins}m ${String(rem).padStart(2, '0')}s`;
  }

  function getUsageSecondsForKey(key) {
    return Math.max(0, Math.floor(Number(state.usageSeconds?.[key]) || 0));
  }

  function getUsageStreak() {
    const today = new Date();
    let streak = 0;
    const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    // If today hasn't hit the goal yet, check whether yesterday continues an active streak
    if (!isDayGoalMet(getTodayKey(cursor))) {
      cursor.setDate(cursor.getDate() - 1);
    }

    while (isDayGoalMet(getTodayKey(cursor))) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function updateCalendarGoalDot() {
    const dot = document.getElementById('calendar-goal-dot');
    if (!dot) return;
    const todayKey = getTodayKey();
    const reached = isDayGoalMet(todayKey);
    const alreadySeen = state.settings?.lastCalendarSeenGoalKey === todayKey;
    dot.hidden = !reached || alreadySeen;
  }

  function updateCalendarTodayBanner() {
    const todayKey = getTodayKey();
    if (todayKey !== activeDateKey) {
      activeDateKey = todayKey;
      todayOffset = 0;
      mantraOffset = 0;
      renderAll();
    }
    const goal = getDailyUsageGoalSeconds();
    const goalMins = Math.round(goal / 60);
    const todaySec = getUsageSecondsForKey(todayKey);
    const prayedToday = Boolean(state.checkins?.[todayKey]?.checked);
    const pct = Math.min(100, Math.round((todaySec / goal) * 100));
    const reached = todaySec >= goal && prayedToday;

    const card = document.getElementById('calendar-today-card');
    const timeEl = document.getElementById('calendar-today-time');
    const fillEl = document.getElementById('calendar-progress-fill');
    const msgEl = document.getElementById('calendar-encourage');
    if (!card || !timeEl || !fillEl || !msgEl) return;

    card.classList.toggle('is-goal', reached);
    timeEl.textContent = reached
      ? `${formatUsageDuration(todaySec)} · Goal met`
      : todaySec >= goal
      ? `${formatUsageDuration(todaySec)} · Prayer needed`
      : `${formatUsageDuration(todaySec)} / ${goalMins}m`;
    fillEl.style.width = `${pct}%`;

    const streak = getUsageStreak();
    const remaining = Math.max(0, goal - todaySec);
    if (!reached && todaySec >= goal && !prayedToday) {
      msgEl.textContent = `You've hit ${goalMins}m today — mark a prayer read or finish Service to lock in the day.`;
    } else {
      msgEl.textContent = getCalendarEncourage({
        dayNumber: getLocalDayNumber(),
        streak,
        goalMet: reached,
        goalMins,
        todaySec,
        remStr: formatUsageDuration(remaining),
        name: getDisplayUserName()
      });
    }
  }

  function updateSelectedDayTimeText() {
    const detailEl = document.getElementById('calendar-day-detail');
    if (!detailEl || !selectedCalendarKey) return;
    const goal = getDailyUsageGoalSeconds();
    const goalMins = Math.round(goal / 60);
    const sec = getUsageSecondsForKey(selectedCalendarKey);
    const prayed = Boolean(state.checkins?.[selectedCalendarKey]?.checked);
    const label = formatKeyDate(selectedCalendarKey);

    if (sec >= goal && prayed) {
      detailEl.textContent = `${label} · ${formatUsageDuration(sec)} · Goal met`;
    } else if (sec >= goal && !prayed) {
      detailEl.textContent = `${label} · ${formatUsageDuration(sec)} · Prayer not marked`;
    } else if (sec > 0 || prayed) {
      detailEl.textContent = `${label} · ${formatUsageDuration(sec)}${prayed ? ' · Prayed' : ''} (${formatUsageDuration(Math.max(0, goal - sec))} to ${goalMins}m)`;
    } else {
      detailEl.textContent = `${label} · No devotion logged`;
    }
  }

  function renderSelectedDayDetail() {
    updateSelectedDayTimeText();
    const cardHost = document.getElementById('calendar-day-card');
    if (cardHost && selectedCalendarKey) {
      cardHost.innerHTML = '';
      const card = createReflectionCardElement(selectedCalendarKey, { showDate: false });
      if (card) {
        cardHost.appendChild(card);
        cardHost.hidden = false;
      } else {
        cardHost.hidden = true;
      }
    }
  }

  function renderUsageCalendar() {
    const grid = document.getElementById('calendar-grid');
    if (!grid) return;

    const now = new Date();
    const todayKey = getTodayKey(now);
    const goal = getDailyUsageGoalSeconds();
    const isCurrentMonth =
      calendarViewYear === now.getFullYear() && calendarViewMonth === now.getMonth();

    // Update header & nav
    const monthDate = new Date(calendarViewYear, calendarViewMonth, 1);
    document.getElementById('calendar-month-title').textContent =
      monthDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    document.getElementById('btn-cal-next').disabled = isCurrentMonth;
    document.getElementById('btn-cal-today').hidden = isCurrentMonth;

    // Update Today's live card
    updateCalendarTodayBanner();

    // Build month grid
    const daysInMonth = new Date(calendarViewYear, calendarViewMonth + 1, 0).getDate();
    const firstWeekday = monthDate.getDay();
    let daysMetInMonth = 0;

    grid.innerHTML = '';
    for (let i = 0; i < firstWeekday; i++) {
      const spacer = document.createElement('span');
      spacer.className = 'calendar-day-spacer';
      spacer.setAttribute('aria-hidden', 'true');
      grid.appendChild(spacer);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const y = calendarViewYear;
      const m = String(calendarViewMonth + 1).padStart(2, '0');
      const d = String(day).padStart(2, '0');
      const key = `${y}-${m}-${d}`;
      const sec = getUsageSecondsForKey(key);
      const prayed = Boolean(state.checkins?.[key]?.checked);
      const isFuture = key > todayKey;
      const isToday = key === todayKey;
      const isGoal = !isFuture && sec >= goal && prayed;
      const isPartial = !isFuture && !isGoal && (sec > 0 || prayed);

      if (isGoal) daysMetInMonth++;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'calendar-day';
      btn.dataset.key = key;
      btn.textContent = String(day);
      if (isFuture) {
        btn.classList.add('is-future');
        btn.disabled = true;
      }
      if (isPartial) btn.classList.add('is-partial');
      if (isGoal) btn.classList.add('is-goal');
      if (isToday) btn.classList.add('is-today');
      if (key === selectedCalendarKey) btn.classList.add('is-selected');

      btn.setAttribute(
        'aria-label',
        `${formatKeyDate(key)}: ${sec > 0 ? formatUsageDuration(sec) : 'no time logged'}`
      );
      if (!isFuture) {
        btn.addEventListener('click', () => {
          selectedCalendarKey = key;
          grid.querySelectorAll('.calendar-day.is-selected').forEach((el) => el.classList.remove('is-selected'));
          btn.classList.add('is-selected');
          renderSelectedDayDetail();
        });
      }
      grid.appendChild(btn);
    }

    // Update monthly & streak stats
    const goalMins = Math.round(goal / 60);
    document.getElementById('calendar-month-count').textContent = `${daysMetInMonth} / ${daysInMonth}`;
    const streak = getUsageStreak();
    document.getElementById('calendar-streak-count').textContent =
      streak === 1 ? '1 day' : `${streak} days`;
    const streakLabel = document.getElementById('calendar-streak-label');
    if (streakLabel) streakLabel.textContent = `${goalMins}m+ & Prayer streak`;
    const legUnder = document.getElementById('calendar-legend-under');
    const legOver = document.getElementById('calendar-legend-over');
    if (legUnder) legUnder.textContent = 'Partial';
    if (legOver) legOver.textContent = `${goalMins}m+ & Prayer`;

    renderSelectedDayDetail();
  }

  function openUsageCalendar() {
    const now = new Date();
    const todayKey = getTodayKey(now);
    calendarViewYear = now.getFullYear();
    calendarViewMonth = now.getMonth();
    selectedCalendarKey = todayKey;

    if (
      isDayGoalMet(todayKey) &&
      state.settings.lastCalendarSeenGoalKey !== todayKey
    ) {
      state.settings.lastCalendarSeenGoalKey = todayKey;
      saveState();
      updateCalendarGoalDot();
    }

    renderUsageCalendar();
    document.getElementById('calendar-modal').hidden = false;
  }

  function tickActiveUsage(forceSave = false) {
    if (isResettingData) return;
    const now = Date.now();
    const isVisible = document.visibilityState === 'visible';
    const pinOverlay = document.getElementById('pin-overlay');
    const isUnlocked = sessionUnlocked && (!pinOverlay || pinOverlay.hidden);

    if (!isVisible || !isUnlocked) {
      lastUsageTick = now;
      if (forceSave && unsavedUsageSec > 0) {
        unsavedUsageSec = 0;
        saveState({ skipDeviceSync: true });
      }
      return;
    }

    const rawDelta = Math.floor((now - lastUsageTick) / 1000);
    if (rawDelta <= 0) {
      if (forceSave && unsavedUsageSec > 0) {
        unsavedUsageSec = 0;
        saveState({ skipDeviceSync: true });
      }
      return;
    }

    // Clamp delta to avoid counting laptop/phone sleep intervals
    const delta = Math.min(rawDelta, 10);
    lastUsageTick = now;

    if (!state.usageSeconds || typeof state.usageSeconds !== 'object') {
      state.usageSeconds = {};
    }

    const todayKey = getTodayKey();
    if (todayKey !== activeDateKey) {
      activeDateKey = todayKey;
      todayOffset = 0;
      mantraOffset = 0;
      renderAll();
    }
    const goal = getDailyUsageGoalSeconds();
    const prev = getUsageSecondsForKey(todayKey);
    const next = prev + delta;
    state.usageSeconds[todayKey] = next;
    unsavedUsageSec += delta;

    const crossedGoal = prev < goal && next >= goal;
    if (crossedGoal) {
      unsavedUsageSec = 0;
      saveState();
      updateCalendarGoalDot();
      renderRhythmStrip();
      if (Boolean(state.checkins?.[todayKey]?.checked)) {
        showToast(getActionToast('goal', {
          name: getDisplayUserName(),
          streak: getUsageStreak(),
          goalMins: Math.round(goal / 60)
        }));
      }
      schedulePastorSync();
    } else if (forceSave || unsavedUsageSec >= 10) {
      unsavedUsageSec = 0;
      saveState({ skipDeviceSync: true });
    }

    // Live-refresh the modal if open
    const calModal = document.getElementById('calendar-modal');
    if (calModal && !calModal.hidden) {
      if (crossedGoal || (prev === 0 && next > 0)) {
        renderUsageCalendar();
      } else {
        updateCalendarTodayBanner();
        if (selectedCalendarKey === todayKey) updateSelectedDayTimeText();
      }
    }
  }

  // --- Pastor Link & Flock (Zero-Knowledge E2E Channels) ---
  function formatRelativeTime(ts) {
    if (!ts) return 'Never';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'just now';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  }

  function getMonthUsageMetCount(date = new Date()) {
    const y = date.getFullYear();
    const m = date.getMonth();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    let count = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (isDayGoalMet(key)) count++;
    }
    return { count, daysInMonth };
  }

  function filterPrayersReadForPastor(entry, rawTitles, link) {
    const titles = Array.isArray(rawTitles) ? rawTitles : [];
    if (titles.length === 0) return [];
    const links = state.pastorLinks || [];
    const hasMultiplePastors = links.length > 1;
    const myPastorNorm = String(link.pastorAlias || '').trim().toLowerCase();
    const otherPastorNames = new Set(
      links
        .filter((l) => l.channelId !== link.channelId)
        .map((l) => String(l.pastorAlias || '').trim().toLowerCase())
        .filter(Boolean)
    );

    const isVisible = (prayer) => {
      if (!prayer) return true;
      if (prayer.isBase) return true;
      if (prayer.assignedChannelId) {
        return prayer.assignedChannelId === link.channelId;
      }
      if (!hasMultiplePastors) return true;
      const assignedNorm = String(prayer.assignedBy || '').trim().toLowerCase();
      if (!assignedNorm) return true;
      if (myPastorNorm && assignedNorm === myPastorNorm) return true;
      if (otherPastorNames.has(assignedNorm)) return false;
      return false;
    };

    const readIds = Array.isArray(entry?.prayersReadIds) ? entry.prayersReadIds : [];
    return titles.filter((title, idx) => {
      let match = null;
      if (readIds[idx]) {
        match = (state.prayers || []).find((p) => p.id === readIds[idx]) || null;
      }
      if (!match) {
        match = (state.prayers || []).find((p) => p.title === title) || null;
      }
      return isVisible(match);
    });
  }

  function buildStatusPayloadForPastor(link) {
    const todayKey = getTodayKey();
    const checkin = state.checkins[todayKey] || {};
    const rawPrayersRead = Array.isArray(checkin.prayersRead) && checkin.prayersRead.length > 0
      ? checkin.prayersRead
      : (checkin.checked && checkin.prayerTitle ? [checkin.prayerTitle] : []);
    const prayersRead = filterPrayersReadForPastor(checkin, rawPrayersRead, link);

    const todayMantra = getDisplayedTodayMantra();
    const mantraMap = state.mantraProgress[todayKey] || {};
    const verseReps = todayMantra ? Number(mantraMap[todayMantra.id] || 0) : 0;
    const verseTarget = todayMantra ? (Number(todayMantra.targetReps) || 5) : 5;

    const todaySec = getUsageSecondsForKey(todayKey);
    const goalSec = getDailyUsageGoalSeconds();
    const { count: daysMetMonth, daysInMonth } = getMonthUsageMetCount();

    const weekUsage = [];
    const nowDate = new Date();
    const startOfWeek = new Date(
      nowDate.getFullYear(),
      nowDate.getMonth(),
      nowDate.getDate() - nowDate.getDay() // Sunday
    );
    for (let i = 0; i < 7; i++) {
      const dt = new Date(startOfWeek.getFullYear(), startOfWeek.getMonth(), startOfWeek.getDate() + i);
      const k = getTodayKey(dt);
      const isFuture = k > todayKey;
      const sec = isFuture ? 0 : getUsageSecondsForKey(k);
      const dayBreakdown = isFuture ? { entry: {}, prayersRead: [] } : getDayDevotionBreakdown(k);
      const dayVerse = isFuture ? { totalReps: 0, versesCompleted: 0 } : getDayVerseStats(k);
      const dayPrayed = Boolean(dayBreakdown.entry.checked);
      weekUsage.push({
        key: k,
        label: dt.toLocaleDateString(undefined, { weekday: 'narrow' }),
        isFuture,
        isToday: k === todayKey,
        state: isFuture ? 'future' : (sec >= goalSec && dayPrayed ? 'goal' : (sec > 0 || dayPrayed ? 'partial' : 'none')),
        usageSec: sec,
        prayed: dayPrayed,
        prayersRead: filterPrayersReadForPastor(dayBreakdown.entry, dayBreakdown.prayersRead, link),
        servicesCompleted: Number(dayBreakdown.entry.servicesCompleted) || 0,
        verseReps: dayVerse.totalReps,
        versesCompleted: dayVerse.versesCompleted,
        reflection: isFuture
          ? null
          : (link.shareReflections !== false ? String(dayBreakdown.entry.note || '').slice(0, 350) : null)
      });
    }

    const sharedConfessions = (state.confessions || [])
      .filter((c) => Array.isArray(c.sharedPastorIds) && c.sharedPastorIds.includes(link.channelId))
      .slice(-8)
      .map((c) => ({
        id: c.id,
        category: c.category || 'Confession',
        status: c.status || 'carried',
        body: String(c.body || '').slice(0, 2500),
        penance: String(c.penance || '').slice(0, 200),
        penanceDone: Boolean(c.penanceDone),
        createdAt: c.createdAt || Date.now()
      }));

    // Full read-only devotion history (up to 180 active days, newest first)
    const historyKeySet = new Set([
      ...Object.keys(state.checkins || {}),
      ...Object.keys(state.usageSeconds || {}),
      ...Object.keys(state.mantraProgress || {})
    ]);
    const sortedHistoryKeys = Array.from(historyKeySet)
      .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k <= todayKey)
      .sort()
      .reverse()
      .slice(0, 180);

    const historyDays = sortedHistoryKeys.map((k) => {
      const sec = getUsageSecondsForKey(k);
      const dayBreakdown = getDayDevotionBreakdown(k);
      const dayVerse = getDayVerseStats(k);
      const filteredPrayers = filterPrayersReadForPastor(dayBreakdown.entry, dayBreakdown.prayersRead, link);
      const rawNote = String(dayBreakdown.entry.note || '');
      return {
        key: k,
        usageSec: sec,
        prayed: Boolean(dayBreakdown.entry.checked || filteredPrayers.length > 0),
        prayersRead: filteredPrayers,
        servicesCompleted: Number(dayBreakdown.entry.servicesCompleted) || 0,
        verseReps: dayVerse.totalReps,
        versesCompleted: dayVerse.versesCompleted,
        reflection: link.shareReflections !== false ? rawNote.slice(0, 400) : null
      };
    }).filter((d) =>
      d.usageSec > 0 ||
      d.prayed ||
      d.servicesCompleted > 0 ||
      d.verseReps > 0 ||
      (d.reflection && d.reflection.trim().length > 0)
    );

    // Full read-only past confessions archive (up to 40 newest; never exposes another Pastor's penance)
    const confessionHistory = (state.confessions || [])
      .slice()
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, 40)
      .map((c) => {
        const sharedWithMe = Array.isArray(c.sharedPastorIds) && c.sharedPastorIds.includes(link.channelId);
        return {
          category: c.category || 'Confession',
          status: c.status || 'carried',
          body: String(c.body || '').slice(0, 1500),
          penance: sharedWithMe ? String(c.penance || '').slice(0, 200) : '',
          penanceDone: sharedWithMe ? Boolean(c.penanceDone) : false,
          createdAt: c.createdAt || Date.now()
        };
      });

    return {
      v: 2,
      dateKey: todayKey,
      acolyteAlias: link.myAlias || 'Acolyte',
      verifiedAccount: Boolean(accountCtrl?.isSignedIn()),
      prayedToday: Boolean(checkin.checked),
      prayersRead,
      servicesToday: Number(checkin.servicesCompleted) || 0,
      verseReps,
      verseTarget,
      usageTodaySec: todaySec,
      usageGoalSec: goalSec,
      usageStreak: getUsageStreak(),
      daysMetMonth,
      daysInMonth,
      weekUsage,
      historyDays,
      confessionHistory,
      reflection: link.shareReflections !== false ? String(checkin.note || '').slice(0, 800) : null,
      confessions: sharedConfessions,
      roleRequest: (
        state.settings.roleRequest?.status === 'pending' &&
        (!state.settings.roleRequest.pastorChannelId || state.settings.roleRequest.pastorChannelId === link.channelId)
      )
        ? {
            targetRole: state.settings.roleRequest.targetRole || (getAppRole() === 'both' ? 'pastor' : 'both'),
            requestedAt: state.settings.roleRequest.requestedAt || Date.now()
          }
        : null,
      syncedAt: Date.now()
    };
  }

  async function syncPastorChannel(link) {
    try {
      const payload = buildStatusPayloadForPastor(link);
      const enc = await encryptWithKey(payload, link.key);
      if (!enc) return false;
      const res = await fetch(`${SHARE_API_URL}/channel/${link.channelId}/status`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Channel-Token': link.ownerToken
        },
        body: JSON.stringify(enc)
      });
      if (res.ok) {
        link.lastSyncedAt = Date.now();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async function syncAllPastorChannels(showFeedback = false) {
    const links = state.pastorLinks || [];
    if (links.length === 0) return;
    const results = await Promise.all(links.map((l) => syncPastorChannel(l)));
    saveState();
    const modal = document.getElementById('pastor-modal');
    if (modal && !modal.hidden && activePastorTab === 'pastors') {
      renderPastorLinks();
    }
    if (showFeedback) {
      const okCount = results.filter(Boolean).length;
      showToast(okCount > 0 ? `Synced with ${okCount} Pastor${okCount === 1 ? '' : 's'}.` : 'Could not reach sync server.');
    }
  }

  function schedulePastorSync() {
    if (!state.pastorLinks || state.pastorLinks.length === 0) return;
    clearTimeout(pastorSyncTimer);
    pastorSyncTimer = setTimeout(() => {
      syncAllPastorChannels(false);
    }, 1200);
  }

  function updatePastorInboxBadge() {
    const count = pastorInboxItems.length + incomingLinkRequests.length;
    const dot = document.getElementById('pastor-inbox-dot');
    const badge = document.getElementById('pastor-inbox-count');
    if (dot) dot.hidden = count === 0;
    if (badge) {
      badge.hidden = count === 0;
      badge.textContent = String(count);
    }
  }

  async function pollPastorInboxes() {
    const links = state.pastorLinks || [];
    if (links.length === 0) {
      pastorInboxItems = [];
      updatePastorInboxBadge();
      return;
    }

    const collected = [];
    let profileUpdated = false;
    await Promise.all(links.map(async (link) => {
      try {
        const res = await fetch(`${SHARE_API_URL}/channel/${link.channelId}/inbox`, {
          headers: { 'X-Channel-Token': link.ownerToken }
        });
        if (!res.ok) return;
        const json = await res.json();
        const items = Array.isArray(json.items) ? json.items : [];
        for (const item of items) {
          try {
            const data = await decryptFromShare(item.ct, item.iv, link.key);
            if (data && data.kind === 'pastor_profile' && typeof data.pastorName === 'string' && data.pastorName.trim()) {
              link.pastorAlias = data.pastorName.trim().slice(0, 40);
              profileUpdated = true;
              fetch(`${SHARE_API_URL}/channel/${link.channelId}/inbox/${item.id}`, {
                method: 'DELETE',
                headers: { 'X-Channel-Token': link.ownerToken }
              }).catch(() => {});
              continue;
            }
            if (data && data.kind === 'flock_room' && data.flockId && data.flockKey && data.memberToken) {
              link.flockRoom = {
                flockId: data.flockId,
                flockKey: data.flockKey,
                memberToken: data.memberToken
              };
              if (typeof data.pastorName === 'string' && data.pastorName.trim() && link.pastorAlias === 'Pending Pastor') {
                link.pastorAlias = data.pastorName.trim().slice(0, 40);
              }
              profileUpdated = true;
              fetch(`${SHARE_API_URL}/channel/${link.channelId}/inbox/${item.id}`, {
                method: 'DELETE',
                headers: { 'X-Channel-Token': link.ownerToken }
              }).catch(() => {});
              continue;
            }
            if (data && data.kind === 'role_approval') {
              const approver = (data.assignedBy || link.pastorAlias || 'Your Pastor').trim();
              const targetRole = data.targetRole === 'pastor' ? 'pastor' : 'both';
              const targetLabel = targetRole === 'pastor' ? 'Pastor' : 'Disciple';
              state.settings.roleRequest = null;
              if (data.approved === true) {
                state.settings.role = targetRole;
                state.settings.roleChosen = true;
                state.settings.settingsUpdatedAt = Date.now();
                showToast(`${approver} approved your ${targetLabel} role.`);
              } else {
                showToast(`${approver} declined your ${targetLabel} role request.`);
              }
              profileUpdated = true;
              fetch(`${SHARE_API_URL}/channel/${link.channelId}/inbox/${item.id}`, {
                method: 'DELETE',
                headers: { 'X-Channel-Token': link.ownerToken }
              }).catch(() => {});
              continue;
            }
            if (data && data.kind) {
              if (data.assignedBy && link.pastorAlias === 'Pending Pastor') {
                link.pastorAlias = String(data.assignedBy).trim().slice(0, 40);
                profileUpdated = true;
              }
              collected.push({
                channelId: link.channelId,
                ownerToken: link.ownerToken,
                pastorAlias: data.assignedBy || link.pastorAlias || 'Pastor',
                itemId: item.id,
                data,
                createdAt: item.createdAt || Date.now()
              });
            }
          } catch {}
        }
      } catch {}
    }));

    if (profileUpdated) {
      saveState();
      applyRoleLayout();
      syncSettingsUI();
      renderAll();
      renderPastorLinks();
      schedulePastorSync();
    }

    pastorInboxItems = collected.sort((a, b) => b.createdAt - a.createdAt);
    updatePastorInboxBadge();
    const modal = document.getElementById('pastor-modal');
    if (modal && !modal.hidden && activePastorTab === 'pastors') {
      renderPastorInbox();
    }
  }

  async function deleteInboxItemRemote(entry) {
    try {
      await fetch(`${SHARE_API_URL}/channel/${entry.channelId}/inbox/${entry.itemId}`, {
        method: 'DELETE',
        headers: { 'X-Channel-Token': entry.ownerToken }
      });
    } catch {}
    pastorInboxItems = pastorInboxItems.filter((i) => !(i.channelId === entry.channelId && i.itemId === entry.itemId));
    updatePastorInboxBadge();
    renderPastorInbox();
  }

  async function acceptPastorInboxItem(entry) {
    const d = entry.data;
    const assignedBy = d.assignedBy || entry.pastorAlias || '';
    if (d.kind === 'prayer' && d.body) {
      state.prayers.push({
        id: generateId('prayer'),
        title: String(d.title || 'Assigned Prayer').slice(0, 100),
        tag: String(d.tag || 'Assigned').slice(0, 32),
        assignedBy,
        assignedChannelId: entry.channelId,
        body: String(d.body).slice(0, 5000),
        active: true,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
      showToast(`Prayer added from ${assignedBy || 'Pastor'}.`);
    } else if (d.kind === 'verse' && d.body) {
      state.affirmations.push({
        id: generateId('aff'),
        tag: String(d.tag || 'Verse').slice(0, 32),
        assignedBy,
        assignedChannelId: entry.channelId,
        text: String(d.body).slice(0, 500),
        targetReps: Math.max(1, Math.min(50, Number(d.targetReps) || 5)),
        active: true,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
      showToast(`Verse added from ${assignedBy || 'Pastor'}.`);
    } else if (d.kind === 'penance' && d.body) {
      const match = d.confessionId ? state.confessions.find((c) => c.id === d.confessionId) : null;
      if (match) {
        match.penance = String(d.body).slice(0, 280);
        if (assignedBy) match.assignedBy = assignedBy;
        match.penanceDone = false;
        if (match.status === 'carried') match.status = 'confessed';
        match.updatedAt = Date.now();
      } else {
        state.confessions.push({
          id: generateId('conf'),
          category: 'Penance',
          status: 'confessed',
          body: '(Assigned by Pastor)',
          penance: String(d.body).slice(0, 280),
          assignedBy,
          sharedPastorIds: [entry.channelId],
          penanceDone: false,
          createdAt: Date.now(),
          updatedAt: Date.now()
        });
      }
      showToast(`Penance accepted from ${assignedBy || 'Pastor'}.`);
    }

    saveState();
    await deleteInboxItemRemote(entry);
    renderAll();
    schedulePastorSync();
  }

  async function declinePastorInboxItem(entry) {
    await deleteInboxItemRemote(entry);
    showToast('Assignment declined.');
  }

  async function createPastorInvite(myAlias) {
    const submitBtn = document.getElementById('btn-submit-create-invite');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating...';
    try {
      const cleanAlias = myAlias.slice(0, 40);
      const key = generateChannelKeyB64();
      const metaEnc = await encryptWithKey({ name: cleanAlias }, key);
      const res = await fetch(`${SHARE_API_URL}/channel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'acolyte', metaEnc })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Could not create Pastor Link. Check your connection.');
        return;
      }
      const { channelId, ownerToken, shortCode, inviteCode } = await res.json();

      const newLink = {
        channelId,
        key,
        ownerToken,
        myAlias: cleanAlias,
        pastorAlias: 'Pending Pastor',
        shareReflections: true,
        linkedAt: Date.now(),
        lastSyncedAt: null
      };

      state.pastorLinks.push(newLink);
      saveState();
      await syncPastorChannel(newLink);
      saveState();
      pushCloudSyncNow();

      const code = shortCode || inviteCode;
      const inviteUrl = `${getCleanAppUrl()}#i=${code}.${key}`;

      const outInput = document.getElementById('output-pastor-invite-url');
      outInput.value = inviteUrl;
      outInput.dataset.senderName = cleanAlias;
      document.getElementById('pastor-invite-result').hidden = false;
      renderPastorLinks();
      showToast('One-time 15-min Pastor invite created.');
    } catch {
      showToast('Could not create Pastor Link. Check your connection.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Generate 15-Min Invite Link';
    }
  }

  async function disconnectPastorLink(channelId) {
    const link = (state.pastorLinks || []).find((l) => l.channelId === channelId);
    if (!link) return;
    if (!confirm(`Disconnect ${link.pastorAlias}? They will immediately lose access.`)) return;

    try {
      await fetch(`${SHARE_API_URL}/channel/${channelId}`, {
        method: 'DELETE',
        headers: { 'X-Channel-Token': link.ownerToken }
      });
    } catch {}

    recordDeletedId(channelId);
    state.pastorLinks = state.pastorLinks.filter((l) => l.channelId !== channelId);
    if (
      state.settings.roleRequest &&
      (state.pastorLinks.length === 0 || state.settings.roleRequest.pastorChannelId === channelId)
    ) {
      state.settings.roleRequest = null;
    }
    // Strip this pastor from any confession's sharedPastorIds
    state.confessions.forEach((c) => {
      if (Array.isArray(c.sharedPastorIds)) {
        c.sharedPastorIds = c.sharedPastorIds.filter((id) => id !== channelId);
      }
    });
    pastorInboxItems = pastorInboxItems.filter((i) => i.channelId !== channelId);
    saveState();
    pushCloudSyncNow();
    updatePastorInboxBadge();
    renderPastorModal();
    showToast(`${link.pastorAlias} disconnected.`);
  }

  function openPastorInviteModal() {
    if (!pendingPastorInvite) return;
    document.getElementById('invite-acolyte-desc').textContent =
      `${pendingPastorInvite.acolyteAlias} invited you to oversee their devotion in your Flock.`;
    document.getElementById('input-accept-acolyte-alias').value = pendingPastorInvite.acolyteAlias || 'Acolyte';
    const existingPastorName = state.settings?.userName?.trim() || state.flockLinks?.[0]?.myPastorName || '';
    document.getElementById('input-accept-my-pastor-name').value = existingPastorName;
    document.getElementById('pastor-invite-modal').hidden = false;
  }

  function closePastorInviteModal() {
    pendingPastorInvite = null;
    document.getElementById('pastor-invite-modal').hidden = true;
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  async function claimPendingPastorInvite(event) {
    event.preventDefault();
    if (!pendingPastorInvite) return;
    if (getAppRole() === 'acolyte' && (state.pastorLinks || []).length > 0) {
      showToast('Your current Pastor must approve Pastor Mode in Settings before you can add Acolytes.');
      closePastorInviteModal();
      return;
    }
    const acolyteAlias = document.getElementById('input-accept-acolyte-alias').value.trim() || 'Acolyte';
    const myPastorName = document.getElementById('input-accept-my-pastor-name').value.trim() || 'Pastor';
    const btn = document.getElementById('btn-confirm-pastor-invite');
    btn.disabled = true;
    btn.textContent = 'Connecting...';

    try {
      const res = pendingPastorInvite.shortCode
        ? await fetch(`${SHARE_API_URL}/invite/${pendingPastorInvite.shortCode}/claim`, { method: 'POST' })
        : await fetch(`${SHARE_API_URL}/channel/${pendingPastorInvite.channelId}/claim`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ inviteCode: pendingPastorInvite.inviteCode })
          });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Invite link expired or already used.');
        closePastorInviteModal();
        return;
      }
      const claimData = await res.json();
      const channelId = claimData.channelId || pendingPastorInvite.channelId;
      const pastorToken = claimData.pastorToken;
      if (!channelId || !pastorToken) {
        showToast('Invalid invite link.');
        closePastorInviteModal();
        return;
      }
      const existingIdx = state.flockLinks.findIndex((f) => f.channelId === channelId);
      const record = {
        channelId,
        key: pendingPastorInvite.key,
        pastorToken,
        acolyteAlias: acolyteAlias.slice(0, 40),
        myPastorName: myPastorName.slice(0, 40),
        linkedAt: Date.now()
      };
      if (existingIdx !== -1) state.flockLinks[existingIdx] = record;
      else state.flockLinks.push(record);

      // Send Pastor's chosen name back encrypted so it populates automatically on the Acolyte's app
      try {
        const profileEnc = await encryptWithKey(
          { kind: 'pastor_profile', pastorName: record.myPastorName, sentAt: Date.now() },
          record.key
        );
        if (profileEnc) {
          await fetch(`${SHARE_API_URL}/channel/${record.channelId}/inbox`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Channel-Token': record.pastorToken
            },
            body: JSON.stringify(profileEnc)
          });
        }
      } catch {}

      // Auto-upgrade role when claiming an Acolyte invite so Pastor lands straight in Flock
      if (getAppRole() === 'acolyte') {
        const hasPersonalActivity = Object.keys(state.checkins || {}).length > 0;
        state.settings.role = hasPersonalActivity ? 'both' : 'pastor';
        state.settings.roleChosen = true;
        state.settings.settingsUpdatedAt = Date.now();
      }

      saveState();
      pushCloudSyncNow();
      closePastorInviteModal();
      applyRoleLayout();
      switchView('flock');
      refreshFlockStatuses();
      showToast(`${acolyteAlias} added to My Flock.`);
    } catch {
      showToast('Could not claim invite. Check your connection.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Add to My Flock';
    }
  }

  // --- Pastor -> Acolyte Invite Flow (#al=...) ---
  function openCreateAcolyteInviteModal() {
    const pastorNameInput = document.getElementById('input-pastor-invite-name');
    const acolyteNameInput = document.getElementById('input-pastor-invite-acolyte');
    const resultBox = document.getElementById('acolyte-invite-result');
    const existingPastorName = state.settings?.userName?.trim() || state.flockLinks?.[0]?.myPastorName || '';
    if (pastorNameInput) pastorNameInput.value = existingPastorName;
    if (acolyteNameInput) acolyteNameInput.value = '';
    if (resultBox) resultBox.hidden = true;
    syncAccountUI();
    document.getElementById('create-acolyte-invite-modal').hidden = false;
    setTimeout(() => {
      if (existingPastorName && acolyteNameInput) acolyteNameInput.focus();
      else pastorNameInput?.focus();
    }, 30);
  }

  function closeCreateAcolyteInviteModal() {
    document.getElementById('create-acolyte-invite-modal').hidden = true;
  }

  async function createAcolyteInvite(event) {
    event.preventDefault();
    const myPastorName = (document.getElementById('input-pastor-invite-name').value.trim() || 'Pastor').slice(0, 40);
    const acolyteLabel = (document.getElementById('input-pastor-invite-acolyte').value.trim() || 'Pending Acolyte').slice(0, 40);
    const submitBtn = document.getElementById('btn-submit-create-acolyte-invite');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating...';

    try {
      const key = generateChannelKeyB64();
      const metaEnc = await encryptWithKey({ name: myPastorName }, key);
      const res = await fetch(`${SHARE_API_URL}/channel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'pastor', metaEnc })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Could not create invite link. Check your connection.');
        return;
      }
      const { channelId, pastorToken, shortCode, inviteCode } = await res.json();

      const record = {
        channelId,
        key,
        pastorToken,
        acolyteAlias: acolyteLabel,
        myPastorName,
        linkedAt: Date.now()
      };
      state.flockLinks.push(record);
      saveState();
      syncPastorFlockRoomToAllAcolytes(SHARE_API_URL, state, saveState).catch(() => {});
      pushCloudSyncNow();

      const code = shortCode || inviteCode;
      const inviteUrl = `${getCleanAppUrl()}#i=${code}.${key}`;

      const outInput = document.getElementById('output-acolyte-invite-url');
      outInput.value = inviteUrl;
      outInput.dataset.senderName = myPastorName;
      document.getElementById('acolyte-invite-result').hidden = false;
      renderFlockList();
      renderFlockPage();
      showToast('One-time 15-min Acolyte invite created.');
    } catch {
      showToast('Could not create invite link. Check your connection.');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Generate 15-Min Invite Link';
    }
  }

  function openAcolyteInviteModal() {
    if (!pendingAcolyteInvite) return;
    document.getElementById('invite-pastor-desc').textContent =
      `${pendingAcolyteInvite.pastorName} invited you to join their Flock.`;
    document.getElementById('input-join-pastor-name').value = pendingAcolyteInvite.pastorName || 'Pastor';
    const existingAlias = state.settings?.userName?.trim() || state.pastorLinks?.[0]?.myAlias || '';
    document.getElementById('input-join-my-alias').value = existingAlias;
    document.getElementById('acolyte-invite-modal').hidden = false;
  }

  function closeAcolyteInviteModal() {
    pendingAcolyteInvite = null;
    document.getElementById('acolyte-invite-modal').hidden = true;
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  async function claimPendingAcolyteInvite(event) {
    event.preventDefault();
    if (!pendingAcolyteInvite) return;
    const pastorName = document.getElementById('input-join-pastor-name').value.trim() || 'Pastor';
    const myAlias = document.getElementById('input-join-my-alias').value.trim() || 'Acolyte';
    const btn = document.getElementById('btn-confirm-acolyte-invite');
    btn.disabled = true;
    btn.textContent = 'Connecting...';

    try {
      const res = pendingAcolyteInvite.shortCode
        ? await fetch(`${SHARE_API_URL}/invite/${pendingAcolyteInvite.shortCode}/claim`, { method: 'POST' })
        : await fetch(`${SHARE_API_URL}/channel/${pendingAcolyteInvite.channelId}/claim`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ inviteCode: pendingAcolyteInvite.inviteCode })
          });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Invite link expired or already used.');
        closeAcolyteInviteModal();
        return;
      }
      const claimData = await res.json();
      const channelId = claimData.channelId || pendingAcolyteInvite.channelId;
      const ownerToken = claimData.ownerToken;
      if (!channelId || !ownerToken) {
        showToast('Invalid invite link.');
        closeAcolyteInviteModal();
        return;
      }

      const existingIdx = state.pastorLinks.findIndex((l) => l.channelId === channelId);
      const newLink = {
        channelId,
        key: pendingAcolyteInvite.key,
        ownerToken,
        myAlias: myAlias.slice(0, 40),
        pastorAlias: pastorName.slice(0, 40),
        shareReflections: true,
        linkedAt: Date.now(),
        lastSyncedAt: null
      };
      if (existingIdx !== -1) state.pastorLinks[existingIdx] = newLink;
      else state.pastorLinks.push(newLink);

      // Ensure role lets them view their own devotion + Pastor link
      if (!state.settings.roleChosen) {
        state.settings.role = 'acolyte';
        state.settings.roleChosen = true;
        state.settings.settingsUpdatedAt = Date.now();
      } else if (getAppRole() === 'pastor') {
        state.settings.role = 'both';
        state.settings.settingsUpdatedAt = Date.now();
      }

      saveState();
      await syncPastorChannel(newLink);
      saveState();
      pushCloudSyncNow();
      closeAcolyteInviteModal();
      applyRoleLayout();
      renderAll();
      showToast(`Connected to ${pastorName}.`);
    } catch {
      showToast('Could not claim invite. Check your connection.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Join Flock';
    }
  }

  function clearFlockRamCache() {
    flockStatusCache.clear();
    flockBoardCache.clear();
    selectedFlockDayMap.clear();
    closeFlockHistoryModal();
  }

  async function refreshFlockStatuses() {
    const flock = state.flockLinks || [];
    if (flock.length === 0) {
      renderFlockList();
      renderFlockPage();
      return;
    }

    // Automatically ensure & deliver encrypted Flock Room key to any linked Acolytes
    syncPastorFlockRoomToAllAcolytes(SHARE_API_URL, state, saveState).catch(() => {});

    flock.forEach((f) => {
      flockStatusCache.set(f.channelId, { loading: true });
    });
    renderFlockList();

    await Promise.all(flock.map(async (f) => {
      try {
        const res = await fetch(`${SHARE_API_URL}/channel/${f.channelId}/status`, {
          headers: { 'X-Channel-Token': f.pastorToken }
        });
        if (res.status === 404) {
          flockStatusCache.set(f.channelId, { disconnected: true });
          return;
        }
        if (!res.ok) {
          flockStatusCache.set(f.channelId, { error: 'Unable to fetch status' });
          return;
        }
        const json = await res.json();
        if (json.empty) {
          flockStatusCache.set(f.channelId, { empty: true });
          return;
        }
        const status = await decryptFromShare(json.ct, json.iv, f.key);
        const syncedAlias = String(status?.acolyteAlias || status?.alias || '').trim().slice(0, 40);
        let changed = false;
        if (status?.verifiedAccount && !f.verifiedAccount) {
          f.verifiedAccount = true;
          changed = true;
        }
        if (syncedAlias && (status?.verifiedAccount || f.acolyteAlias === 'Pending Acolyte') && f.acolyteAlias !== syncedAlias) {
          f.acolyteAlias = syncedAlias;
          changed = true;
        }
        if (changed) saveState();
        flockStatusCache.set(f.channelId, {
          status,
          updatedAt: json.updatedAt || status?.syncedAt || Date.now()
        });
      } catch {
        flockStatusCache.set(f.channelId, { error: 'Connection error' });
      }
    }));

    const modal = document.getElementById('pastor-modal');
    if (modal && !modal.hidden) {
      renderFlockList();
    }
    renderFlockPage();
    renderPastorConfessions();
  }

  async function respondToRoleRequest(channelId, approved, targetRole = 'both') {
    const f = (state.flockLinks || []).find((x) => x.channelId === channelId);
    if (!f) return;
    const nextRole = targetRole === 'pastor' ? 'pastor' : 'both';
    const nextLabel = nextRole === 'pastor' ? 'Pastor' : 'Disciple';
    try {
      const enc = await encryptWithKey(
        {
          kind: 'role_approval',
          approved: Boolean(approved),
          targetRole: nextRole,
          assignedBy: f.myPastorName || state.settings?.userName?.trim() || 'Pastor',
          sentAt: Date.now()
        },
        f.key
      );
      if (!enc) return;
      const res = await fetch(`${SHARE_API_URL}/channel/${channelId}/inbox`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Channel-Token': f.pastorToken
        },
        body: JSON.stringify(enc)
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Could not send response. Check your connection.');
        return;
      }
      const cached = flockStatusCache.get(channelId);
      if (cached?.status) {
        cached.status.roleRequest = null;
      }
      renderFlockList();
      renderFlockPage();
      showToast(approved
        ? `Approved ${nextLabel} role for ${f.acolyteAlias}.`
        : `Declined ${nextLabel} role request for ${f.acolyteAlias}.`);
    } catch {
      showToast('Could not send response. Check your connection.');
    }
  }

  function renamePastorLink(channelId) {
    const link = (state.pastorLinks || []).find((l) => l.channelId === channelId);
    if (!link) return;
    const next = prompt('Rename Pastor:', link.pastorAlias || '');
    if (next === null) return;
    const cleaned = next.trim().slice(0, 40);
    if (!cleaned) return;
    link.pastorAlias = cleaned;
    link.updatedAt = Date.now();
    saveState();
    pushCloudSyncNow();
    renderPastorLinks();
    renderConfessions();
    showToast(`Pastor renamed to ${cleaned}.`);
  }

  function renameFlockMember(channelId) {
    const f = (state.flockLinks || []).find((x) => x.channelId === channelId);
    if (!f) return;
    const next = prompt('Rename Acolyte:', f.acolyteAlias || '');
    if (next === null) return;
    const cleaned = next.trim().slice(0, 40);
    if (!cleaned) return;
    f.acolyteAlias = cleaned;
    f.updatedAt = Date.now();
    saveState();
    pushCloudSyncNow();
    renderFlockList();
    renderFlockPage();
    renderPastorConfessions();
    showToast(`Acolyte renamed to ${cleaned}.`);
  }

  function removeFlockMember(channelId) {
    const f = (state.flockLinks || []).find((x) => x.channelId === channelId);
    if (!f) return;
    if (!confirm(`Remove ${f.acolyteAlias} from My Flock?`)) return;
    recordDeletedId(channelId);
    state.flockLinks = state.flockLinks.filter((x) => x.channelId !== channelId);
    flockStatusCache.delete(channelId);
    expandedFlockIds.delete(channelId);
    saveState();
    pushCloudSyncNow();
    renderPastorModal();
    showToast(`${f.acolyteAlias} removed from Flock.`);
  }

  function openAssignAcolyteModal(channelId, kind, confessionCtx = null) {
    const f = (state.flockLinks || []).find((x) => x.channelId === channelId);
    if (!f) return;
    document.getElementById('assign-channel-id').value = channelId;
    document.getElementById('assign-kind').value = kind;
    document.getElementById('assign-confession-id').value = confessionCtx?.id || '';

    const heading = document.getElementById('assign-acolyte-heading');
    const ctxNote = document.getElementById('assign-context-note');
    const libraryField = document.getElementById('assign-library-field');
    const librarySelect = document.getElementById('select-assign-library');
    const titleField = document.getElementById('assign-title-field');
    const tagField = document.getElementById('assign-tag-field');
    const repsField = document.getElementById('assign-reps-field');
    const bodyLabel = document.getElementById('assign-body-label');
    const titleInput = document.getElementById('input-assign-title');
    const tagInput = document.getElementById('input-assign-tag');
    const bodyInput = document.getElementById('input-assign-body');

    titleInput.value = '';
    tagInput.value = '';
    bodyInput.value = '';
    document.getElementById('input-assign-reps').value = '5';

    if (libraryField && librarySelect) {
      if (kind === 'prayer' && (state.prayers || []).length > 0) {
        librarySelect.innerHTML =
          '<option value="">Write a custom prayer...</option>' +
          state.prayers.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.title)}</option>`).join('');
        librarySelect.value = '';
        libraryField.hidden = false;
      } else if (kind === 'verse' && (state.affirmations || []).length > 0) {
        librarySelect.innerHTML =
          '<option value="">Write a custom verse...</option>' +
          state.affirmations.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml((a.tag ? `[${a.tag}] ` : '') + a.text.slice(0, 56))}</option>`).join('');
        librarySelect.value = '';
        libraryField.hidden = false;
      } else {
        libraryField.hidden = true;
      }
    }

    if (kind === 'prayer') {
      heading.textContent = `Assign Prayer to ${f.acolyteAlias}`;
      ctxNote.hidden = true;
      titleField.hidden = false;
      titleInput.required = true;
      tagField.hidden = false;
      repsField.hidden = true;
      bodyLabel.textContent = 'Prayer Text';
      bodyInput.placeholder = 'Write the prayer to assign...';
    } else if (kind === 'verse') {
      heading.textContent = `Assign Verse to ${f.acolyteAlias}`;
      ctxNote.hidden = true;
      titleField.hidden = true;
      titleInput.required = false;
      tagField.hidden = false;
      repsField.hidden = false;
      bodyLabel.textContent = 'Verse / Mantra Text';
      bodyInput.placeholder = 'e.g., Discipline brings this pig peace...';
    } else {
      heading.textContent = `Assign Penance to ${f.acolyteAlias}`;
      titleField.hidden = true;
      titleInput.required = false;
      tagField.hidden = true;
      repsField.hidden = true;
      bodyLabel.textContent = 'Penance / Resolution';
      bodyInput.placeholder = 'e.g., Repeat Discipline verse 10× and journal tonight...';
      if (confessionCtx) {
        ctxNote.textContent = `For [${confessionCtx.category}]: "${confessionCtx.body.slice(0, 120)}${confessionCtx.body.length > 120 ? '…' : ''}"`;
        ctxNote.hidden = false;
      } else {
        ctxNote.hidden = true;
      }
    }

    document.getElementById('assign-acolyte-modal').hidden = false;
    (kind === 'prayer' ? titleInput : bodyInput).focus();
  }

  async function submitAssignAcolyte(event) {
    event.preventDefault();
    const channelId = document.getElementById('assign-channel-id').value;
    const kind = document.getElementById('assign-kind').value;
    const confessionId = document.getElementById('assign-confession-id').value;
    const title = document.getElementById('input-assign-title').value.trim();
    const tag = document.getElementById('input-assign-tag').value.trim();
    const body = document.getElementById('input-assign-body').value.trim();
    const targetReps = Math.max(1, Math.min(50, Number(document.getElementById('input-assign-reps').value) || 5));

    const f = (state.flockLinks || []).find((x) => x.channelId === channelId);
    if (!f || !body) return;

    const btn = document.getElementById('btn-submit-assign-acolyte');
    btn.disabled = true;
    btn.textContent = 'Sending...';
    try {
      const payload = {
        kind,
        title,
        tag,
        body,
        targetReps,
        confessionId: confessionId || '',
        assignedBy: f.myPastorName || 'Pastor',
        sentAt: Date.now()
      };
      const enc = await encryptWithKey(payload, f.key);
      const res = await fetch(`${SHARE_API_URL}/channel/${channelId}/inbox`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Channel-Token': f.pastorToken
        },
        body: JSON.stringify(enc)
      });
      if (!res.ok) throw new Error('Send failed');
      document.getElementById('assign-acolyte-modal').hidden = true;
      showToast(`Assignment sent to ${f.acolyteAlias}.`);
    } catch {
      showToast('Could not send assignment. Channel may be disconnected.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send Assignment';
    }
  }

  function renderPastorInbox() {
    const section = document.getElementById('pastor-inbox-section');
    const list = document.getElementById('pastor-inbox-list');
    if (!section || !list) return;

    if (pastorInboxItems.length === 0) {
      section.hidden = true;
      list.innerHTML = '';
      return;
    }

    section.hidden = false;
    list.innerHTML = '';
    pastorInboxItems.forEach((entry) => {
      const d = entry.data;
      const kindLabel = d.kind === 'prayer' ? 'Prayer' : d.kind === 'verse' ? 'Verse' : 'Penance';
      const card = document.createElement('div');
      card.className = 'pastor-inbox-card';
      card.innerHTML = `
        <div class="pastor-inbox-top">
          <div class="prayer-item-title-row">
            <span class="prayer-tag">${escapeHtml(kindLabel)}</span>
            <span class="assigned-pill">From ${escapeHtml(entry.pastorAlias)}</span>
          </div>
          <span class="pastor-link-meta">${escapeHtml(formatRelativeTime(entry.createdAt))}</span>
        </div>
        ${d.title ? `<h4 class="pastor-inbox-title">${escapeHtml(d.title)}</h4>` : ''}
        <div class="pastor-inbox-body">${escapeHtml(d.body)}</div>
        <div class="pastor-inbox-actions">
          <button class="ghost-btn btn-sm" data-action="decline" type="button">Decline</button>
          <button class="primary-btn btn-sm" data-action="accept" type="button">Accept</button>
        </div>
      `;
      card.querySelector('[data-action="accept"]').addEventListener('click', () => acceptPastorInboxItem(entry));
      card.querySelector('[data-action="decline"]').addEventListener('click', () => declinePastorInboxItem(entry));
      list.appendChild(card);
    });
  }

  function renderPastorLinks() {
    const list = document.getElementById('pastor-links-list');
    const empty = document.getElementById('pastor-links-empty');
    const syncBtn = document.getElementById('btn-sync-pastors');
    if (!list || !empty) return;

    const links = state.pastorLinks || [];
    syncBtn.hidden = links.length === 0;
    empty.hidden = links.length > 0;
    list.innerHTML = '';

    links.forEach((link) => {
      const sharedCount = (state.confessions || []).filter(
        (c) => Array.isArray(c.sharedPastorIds) && c.sharedPastorIds.includes(link.channelId)
      ).length;

      const card = document.createElement('div');
      card.className = 'pastor-link-card';
      card.innerHTML = `
        <div class="pastor-link-top">
          <span class="pastor-link-name">${escapeHtml(link.pastorAlias)}</span>
          <span class="pastor-link-meta">Synced ${escapeHtml(formatRelativeTime(link.lastSyncedAt))}</span>
        </div>
        <div class="pastor-link-toggles">
          <label class="checkbox-row">
            <input type="checkbox" class="toggle-share-reflections" ${link.shareReflections !== false ? 'checked' : ''} />
            <span>Share Today's Reflection</span>
          </label>
        </div>
        <div class="pastor-link-actions">
          <span class="pastor-link-meta">Alias: ${escapeHtml(link.myAlias)} · ${sharedCount} shared confession${sharedCount === 1 ? '' : 's'}</span>
          <div class="inline-controls">
            ${link.verifiedAccount ? '' : '<button class="ghost-btn btn-sm" data-action="rename-pastor" type="button">Rename</button>'}
            <button class="danger-text-btn" data-action="disconnect" type="button">Disconnect &amp; Wipe</button>
          </div>
        </div>
      `;
      card.querySelector('.toggle-share-reflections').addEventListener('change', (e) => {
        link.shareReflections = e.target.checked;
        saveState();
        syncPastorChannel(link).then(() => {
          saveState();
          showToast(link.shareReflections ? `Reflections shared with ${link.pastorAlias}.` : `Reflections hidden from ${link.pastorAlias}.`);
        });
      });
      card.querySelector('[data-action="rename-pastor"]')?.addEventListener('click', () => renamePastorLink(link.channelId));
      card.querySelector('[data-action="disconnect"]').addEventListener('click', () => disconnectPastorLink(link.channelId));
      list.appendChild(card);
    });
  }

  function renderFlockList() {
    const list = document.getElementById('flock-list');
    const empty = document.getElementById('flock-empty');
    const countBadge = document.getElementById('flock-member-count');
    if (!list || !empty) return;
    const flock = state.flockLinks || [];
    if (countBadge) countBadge.textContent = flock.length > 0 ? `(${flock.length})` : '';
    renderFlockCardsInto(list, empty);
  }

  function renderFlockPage() {
    const greetEl = document.getElementById('pastor-greeting');
    const dateEl = document.getElementById('pastor-date');
    const bannerEl = document.getElementById('flock-summary-banner');
    const summaryText = document.getElementById('flock-summary-text');
    const list = document.getElementById('flock-page-list');
    const empty = document.getElementById('flock-page-empty');
    if (!list || !empty) return;

    if (greetEl) {
      greetEl.textContent = getPastorGreeting({
        date: new Date(),
        dayNumber: getLocalDayNumber(),
        name: getDisplayUserName()
      });
    }
    if (dateEl) dateEl.textContent = formatFullDate();

    const flock = state.flockLinks || [];
    if (bannerEl && summaryText) {
      if (flock.length === 0) {
        bannerEl.hidden = true;
      } else {
        let prayedCount = 0;
        let confsNeeding = 0;
        flock.forEach((f) => {
          const s = flockStatusCache.get(f.channelId)?.status;
          if (!s) return;
          if (s.prayedToday) prayedCount++;
          (s.confessions || []).forEach((c) => {
            if (!c.penance && c.status !== 'resolved') confsNeeding++;
          });
        });
        const parts = [
          `${flock.length} Acolyte${flock.length === 1 ? '' : 's'}`,
          `${prayedCount} Prayed Today`
        ];
        if (confsNeeding > 0) {
          parts.push(`${confsNeeding} Confession${confsNeeding === 1 ? '' : 's'} Needing Penance`);
        }
        summaryText.textContent = parts.join(' · ');
        bannerEl.hidden = false;
      }
    }

    renderFlockCardsInto(list, empty);
  }

  // --- Flock Community Board (Announcements + Shared Confessions + Amen) ---
  function renderFlockBoardPostsInto(container, room, token, isPastor) {
    if (!container || !room) return;
    const entry = flockBoardCache.get(room.flockId);
    container.innerHTML = '';

    if (!entry || entry.loading) {
      container.innerHTML = `<div class="pastor-empty"><p class="setting-desc">Loading Flock board...</p></div>`;
      return;
    }
    if (entry.error) {
      container.innerHTML = `<div class="pastor-empty"><p class="setting-desc">${escapeHtml(entry.error)}</p></div>`;
      return;
    }

    const posts = Array.isArray(entry.posts) ? entry.posts : [];
    if (posts.length === 0) {
      container.innerHTML = `
        <div class="empty-card">
          <h2>Flock board is quiet</h2>
          <p>${isPastor ? 'Post a message to your Flock, or wait for Acolytes to share confessions.' : 'Pastor announcements and shared Flock confessions will appear here.'}</p>
        </div>
      `;
      return;
    }

    // Show Pastor announcements first (newest first), then Flock confessions (newest first)
    const announcements = posts.filter((p) => p.kind === 'announcement');
    const confessions = posts.filter((p) => p.kind === 'confession');
    const ordered = [...announcements, ...confessions];

    ordered.forEach((post) => {
      const card = document.createElement('article');
      const isAnn = post.kind === 'announcement';
      card.className = `flock-post-card${isAnn ? ' is-announcement' : ''}`;

      const badgesHtml = isAnn
        ? `<span class="prayer-badge is-tag">Pastor Message</span><span class="assigned-pill">${escapeHtml(post.author || 'Pastor')}</span>`
        : `<span class="assigned-pill">${escapeHtml(post.alias ? post.alias : 'Anonymous Acolyte')}</span><span class="prayer-badge is-tag">${escapeHtml(post.category || 'Confession')}</span>`;

      const titleHtml = isAnn && post.title
        ? `<h3 class="flock-post-title">${escapeHtml(post.title)}</h3>`
        : '';

      const amenLabel = post.amenCount > 0 ? `Amen (${post.amenCount})` : 'Amen';
      const modBtnHtml = isPastor
        ? `<button class="danger-text-btn" data-action="remove-board-post" type="button">Remove from Flock</button>`
        : '';

      card.innerHTML = `
        <div class="prayer-item-top">
          <div class="prayer-item-title-row">${badgesHtml}</div>
          <span class="confession-time">${escapeHtml(formatTimestamp(post.createdAt))}</span>
        </div>
        ${titleHtml}
        <p class="flock-post-body">${escapeHtml(post.body)}</p>
        <div class="flock-post-footer">
          <button class="amen-btn${post.amened ? ' is-amened' : ''}" data-action="amen" type="button" aria-pressed="${post.amened ? 'true' : 'false'}">
            ${escapeHtml(amenLabel)}
          </button>
          ${modBtnHtml}
        </div>
      `;

      card.querySelector('[data-action="amen"]')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        const res = await toggleFlockPostAmen(SHARE_API_URL, room.flockId, post.id, token);
        if (res && res.ok) {
          post.amenCount = Number(res.amenCount) || 0;
          post.amened = Boolean(res.amened);
          renderFlockBoardPostsInto(container, room, token, isPastor);
        } else {
          btn.disabled = false;
          showToast('Could not update Amen — check your connection.');
        }
      });

      card.querySelector('[data-action="remove-board-post"]')?.addEventListener('click', async () => {
        const msg = isAnn
          ? 'Delete this Pastor message from your Flock board?'
          : 'Remove this confession from the group Flock board? (It stays visible to you and the Acolyte privately.)';
        if (!confirm(msg)) return;
        const ok = await deleteFlockPostAsPastor(SHARE_API_URL, room, post.id);
        if (ok) {
          entry.posts = (entry.posts || []).filter((p) => p.id !== post.id);
          renderFlockBoardPostsInto(container, room, token, isPastor);
          showToast(isAnn ? 'Message removed from Flock.' : 'Removed from group Flock board.');
        } else {
          showToast('Could not remove post — check your connection.');
        }
      });

      container.appendChild(card);
    });
  }

  async function refreshFlockBoard(room, token) {
    if (!room || !room.flockId || !token) return;
    flockBoardCache.set(room.flockId, { loading: true, posts: [] });
    if (currentConfessionsSubtab === 'flock') renderAcolyteFlockBoard(false);
    if (currentPastorConfSubtab === 'board') renderPastorFlockBoard(false);

    const res = await fetchFlockBoardPosts(SHARE_API_URL, room, token);
    if (res.ok) {
      flockBoardCache.set(room.flockId, { loading: false, posts: res.posts });
    } else if (res.notFound && state.myFlockRoom && room.flockId === state.myFlockRoom.flockId) {
      // Pastor's own Flock room expired on the server — recreate and re-deliver automatically
      state.myFlockRoom = null;
      (state.flockLinks || []).forEach((f) => { delete f.flockRoomDeliveredId; });
      saveState();
      const freshRoom = (state.flockLinks || []).length > 0
        ? await syncPastorFlockRoomToAllAcolytes(SHARE_API_URL, state, saveState)
        : await ensurePastorFlockRoom(SHARE_API_URL, state, saveState);
      if (freshRoom) {
        flockBoardCache.set(freshRoom.flockId, { loading: false, posts: [] });
      } else {
        flockBoardCache.set(room.flockId, {
          loading: false,
          posts: [],
          error: 'Could not recreate Flock board.'
        });
      }
    } else {
      flockBoardCache.set(room.flockId, {
        loading: false,
        posts: [],
        error: res.notFound ? 'Flock board not active yet.' : 'Could not load Flock board.'
      });
    }
    if (currentConfessionsSubtab === 'flock') renderAcolyteFlockBoard(false);
    if (currentPastorConfSubtab === 'board') renderPastorFlockBoard(false);
  }

  function renderAcolyteFlockBoard(autoFetch = true) {
    const boards = getAvailableFlockBoards();
    const filterEl = document.getElementById('flock-board-pastor-filter');
    const listEl = document.getElementById('flock-board-list');
    if (!listEl) return;

    if (boards.length === 0) {
      if (filterEl) filterEl.hidden = true;
      listEl.innerHTML = `<div class="empty-card"><h2>No Flock board linked yet</h2><p>Once your Pastor refreshes their Flock, their shared Flock board will appear here automatically.</p></div>`;
      return;
    }

    if (!activeFlockBoardKey || !boards.some((b) => b.key === activeFlockBoardKey)) {
      activeFlockBoardKey = boards[0].key;
    }
    const active = boards.find((b) => b.key === activeFlockBoardKey) || boards[0];

    if (filterEl) {
      if (boards.length > 1) {
        filterEl.hidden = false;
        filterEl.innerHTML = boards.map((b) => `
          <button class="filter-pill${b.key === active.key ? ' is-active' : ''}" data-flock-board-key="${escapeHtml(b.key)}" type="button">${escapeHtml(b.label)}</button>
        `).join('');
        filterEl.querySelectorAll('[data-flock-board-key]').forEach((btn) => {
          btn.addEventListener('click', () => {
            activeFlockBoardKey = btn.dataset.flockBoardKey;
            renderAcolyteFlockBoard(true);
          });
        });
      } else {
        filterEl.hidden = true;
      }
    }

    if (autoFetch && !flockBoardCache.has(active.room.flockId)) {
      refreshFlockBoard(active.room, active.token);
      return;
    }
    renderFlockBoardPostsInto(listEl, active.room, active.token, active.isPastor);
  }

  async function renderPastorFlockBoard(autoFetch = true) {
    const listEl = document.getElementById('pastor-flock-board-list');
    if (!listEl) return;
    let room = state.myFlockRoom;
    if (!room && (state.flockLinks || []).length > 0 && autoFetch) {
      room = await syncPastorFlockRoomToAllAcolytes(SHARE_API_URL, state, saveState);
    }
    if (!room) {
      listEl.innerHTML = `<div class="empty-card"><h2>Flock board not started yet</h2><p>Invite an Acolyte or post a message via <strong>+ Message Flock</strong> to start your encrypted Flock board.</p></div>`;
      return;
    }
    if (autoFetch && !flockBoardCache.has(room.flockId)) {
      refreshFlockBoard(room, room.pastorToken);
      return;
    }
    renderFlockBoardPostsInto(listEl, room, room.pastorToken, true);
  }

  function openFlockAnnounceModal() {
    document.getElementById('input-flock-announce-title').value = '';
    document.getElementById('input-flock-announce-body').value = '';
    document.getElementById('flock-announce-modal').hidden = false;
    setTimeout(() => document.getElementById('input-flock-announce-body')?.focus(), 30);
  }

  async function submitFlockAnnounce(event) {
    event.preventDefault();
    const title = document.getElementById('input-flock-announce-title').value.trim();
    const body = document.getElementById('input-flock-announce-body').value.trim();
    if (!body) return;
    const btn = document.getElementById('btn-submit-flock-announce');
    btn.disabled = true;
    btn.textContent = 'Posting...';
    try {
      const room = (state.flockLinks || []).length > 0
        ? await syncPastorFlockRoomToAllAcolytes(SHARE_API_URL, state, saveState)
        : await ensurePastorFlockRoom(SHARE_API_URL, state, saveState);
      if (!room) {
        showToast('Could not create Flock board — check your connection.');
        return;
      }
      const author = state.settings?.userName?.trim() || state.flockLinks?.[0]?.myPastorName || 'Pastor';
      const res = await publishPastorAnnouncement(SHARE_API_URL, room, { author, title, body });
      if (res.ok) {
        document.getElementById('flock-announce-modal').hidden = true;
        pushCloudSyncNow();
        showToast('Message posted to your Flock.');
        await refreshFlockBoard(room, room.pastorToken);
      } else {
        showToast(res.error || 'Could not post message — check your connection.');
      }
    } finally {
      btn.disabled = false;
      btn.textContent = 'Post to Flock';
    }
  }

  function renderPastorConfessions() {
    const isBoard = currentPastorConfSubtab === 'board';
    const subPrivBtn = document.getElementById('pconf-subtab-private');
    const subBoardBtn = document.getElementById('pconf-subtab-board');
    const subPrivView = document.getElementById('pconf-subview-private');
    const subBoardView = document.getElementById('pconf-subview-board');
    if (subPrivBtn && subBoardBtn) {
      subPrivBtn.classList.toggle('is-active', !isBoard);
      subBoardBtn.classList.toggle('is-active', isBoard);
      subPrivBtn.setAttribute('aria-selected', String(!isBoard));
      subBoardBtn.setAttribute('aria-selected', String(isBoard));
    }
    if (subPrivView && subBoardView) {
      subPrivView.hidden = isBoard;
      subBoardView.hidden = !isBoard;
    }

    const listEl = document.getElementById('pastor-confessions-list');
    const badgeEl = document.getElementById('nav-pastor-conf-badge');
    if (!listEl) return;

    if (isBoard) {
      renderPastorFlockBoard(true);
    }

    document.querySelectorAll('#pastor-conf-filter .filter-pill').forEach((pill) => {
      pill.classList.toggle('is-active', pill.dataset.pconfFilter === pastorConfFilter);
    });

    const all = [];
    (state.flockLinks || []).forEach((f) => {
      const s = flockStatusCache.get(f.channelId)?.status;
      if (!s || !Array.isArray(s.confessions)) return;
      s.confessions.forEach((c) => {
        all.push({
          channelId: f.channelId,
          acolyteAlias: f.acolyteAlias,
          conf: c
        });
      });
    });

    const needsCount = all.filter((x) => !x.conf.penance && x.conf.status !== 'resolved').length;
    if (badgeEl) {
      badgeEl.hidden = needsCount === 0;
      badgeEl.textContent = String(needsCount);
    }

    const filtered = all
      .filter(({ conf }) => {
        if (pastorConfFilter === 'needs') return !conf.penance && conf.status !== 'resolved';
        if (pastorConfFilter === 'pending') return Boolean(conf.penance) && !conf.penanceDone;
        if (pastorConfFilter === 'done') return Boolean(conf.penanceDone || conf.status === 'resolved');
        return true;
      })
      .sort((a, b) => (b.conf.createdAt || 0) - (a.conf.createdAt || 0));

    listEl.innerHTML = '';
    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-card">
          <h2>${all.length === 0 ? 'No shared confessions yet' : 'Nothing in this view'}</h2>
          <p>${all.length === 0 ? 'Confessions your Acolytes choose to share with you will appear here.' : 'Switch filters above to see other shared confessions.'}</p>
        </div>
      `;
      return;
    }

    filtered.forEach(({ channelId, acolyteAlias, conf }) => {
      const card = document.createElement('article');
      card.className = 'confession-item';
      const statusBadge = conf.penanceDone || conf.status === 'resolved'
        ? '<span class="prayer-badge is-resolved">Completed ✓</span>'
        : conf.penance
        ? '<span class="prayer-badge is-confessed">Penance Pending</span>'
        : '<span class="prayer-badge is-carried">Needs Penance</span>';

      card.innerHTML = `
        <div class="prayer-item-top">
          <div class="prayer-item-title-row">
            <span class="assigned-pill">${escapeHtml(acolyteAlias)}</span>
            <span class="prayer-badge is-tag">${escapeHtml(conf.category || 'Confession')}</span>
            ${statusBadge}
          </div>
          <span class="confession-time">${escapeHtml(formatTimestamp(conf.createdAt))}</span>
        </div>
        <p class="confession-body">${escapeHtml(conf.body)}</p>
        ${conf.penance ? `<p class="setting-desc" style="margin: 0;"><strong>Penance:</strong> ${escapeHtml(conf.penance)} (${conf.penanceDone ? 'Done ✓' : 'Pending'})</p>` : ''}
        <div class="prayer-item-actions">
          <span></span>
          <button class="ghost-btn btn-sm" data-action="assign-p" type="button">${conf.penance ? 'Update Penance' : 'Assign Penance'}</button>
        </div>
      `;
      card.querySelector('[data-action="assign-p"]').addEventListener('click', () => {
        openAssignAcolyteModal(channelId, 'penance', conf);
      });
      listEl.appendChild(card);
    });
  }

  function openSendToAcolyteModal(item) {
    pendingSendLibraryItem = item;
    const modal = document.getElementById('send-to-acolyte-modal');
    const preview = document.getElementById('send-acolyte-preview');
    const list = document.getElementById('send-acolyte-list');
    if (!modal || !preview || !list) return;

    preview.textContent = item.kind === 'prayer'
      ? `Send prayer “${item.title}” to:`
      : `Send verse “${item.body.slice(0, 70)}${item.body.length > 70 ? '…' : ''}” to:`;

    list.innerHTML = '';
    const flock = state.flockLinks || [];
    if (flock.length === 0) {
      list.innerHTML = `
        <div class="pastor-empty">
          <p>No Acolytes linked yet.</p>
          <p class="setting-desc">Open an Acolyte's one-time invite link to add them to your Flock, or use the Share button to send a one-off link.</p>
        </div>
      `;
      modal.hidden = false;
      return;
    }
    flock.forEach((f) => {
      const row = document.createElement('div');
      row.className = 'send-acolyte-row';
      row.innerHTML = `
        <strong>${escapeHtml(f.acolyteAlias)}</strong>
        <button class="primary-btn btn-sm" type="button">Send</button>
      `;
      const btn = row.querySelector('button');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = 'Sending...';
        try {
          const payload = {
            kind: item.kind,
            title: item.title || '',
            tag: item.tag || '',
            body: item.body,
            targetReps: item.targetReps || 5,
            confessionId: '',
            assignedBy: f.myPastorName || getDisplayUserName() || 'Pastor',
            sentAt: Date.now()
          };
          const enc = await encryptWithKey(payload, f.key);
          const res = await fetch(`${SHARE_API_URL}/channel/${f.channelId}/inbox`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Channel-Token': f.pastorToken
            },
            body: JSON.stringify(enc)
          });
          if (!res.ok) throw new Error('Send failed');
          btn.textContent = 'Sent ✓';
          showToast(`Sent to ${f.acolyteAlias}.`);
        } catch {
          btn.disabled = false;
          btn.textContent = 'Retry';
          showToast('Could not send — check connection.');
        }
      });
      list.appendChild(row);
    });
    modal.hidden = false;
  }

  function renderFlockCardsInto(list, empty) {
    const flock = state.flockLinks || [];
    empty.hidden = flock.length > 0;
    list.innerHTML = '';

    flock.forEach((f) => {
      const entry = flockStatusCache.get(f.channelId);
      const isExpanded = expandedFlockIds.has(f.channelId);
      const card = document.createElement('div');
      card.className = `flock-card${isExpanded ? ' is-expanded' : ''}`;

      let syncText = 'Tap Refresh';
      let pillsHtml = '';
      let weekStripHtml = '';
      let detailsHtml = '';

      if (!entry || entry.loading) {
        syncText = 'Loading...';
        pillsHtml = `<span class="flock-pill">Checking in...</span>`;
      } else if (entry.disconnected) {
        syncText = 'Disconnected';
        pillsHtml = `<span class="flock-pill">Acolyte disconnected this channel</span>`;
      } else if (entry.error) {
        syncText = 'Offline';
        pillsHtml = `<span class="flock-pill">${escapeHtml(entry.error)}</span>`;
      } else if (entry.empty || !entry.status) {
        syncText = 'Waiting for sync';
        pillsHtml = `<span class="flock-pill">Waiting for first check-in</span>`;
      } else {
        const s = entry.status;
        syncText = `Synced ${formatRelativeTime(entry.updatedAt)}`;
        const goalMet = (s.usageTodaySec || 0) >= (s.usageGoalSec || 300) && Boolean(s.prayedToday);
        const verseMet = (s.verseReps || 0) >= (s.verseTarget || 5);
        const calText = goalMet
          ? `5m+ Today (${s.usageStreak || 0}d strk)`
          : `${formatUsageDuration(s.usageTodaySec || 0)} (${s.usageStreak || 0}d strk)`;

        const servicesToday = Number(s.servicesToday) || 0;
        const servicePillHtml = servicesToday > 0
          ? `<span class="flock-pill is-done"><span class="flock-pill-dot"></span>${servicesToday} Service${servicesToday === 1 ? '' : 's'}</span>`
          : '';

        pillsHtml = `
          <span class="flock-pill${s.prayedToday ? ' is-done' : ''}">
            <span class="flock-pill-dot"></span>${s.prayedToday ? 'Prayed Today' : 'Not Prayed Yet'}
          </span>
          ${servicePillHtml}
          <span class="flock-pill${verseMet ? ' is-done' : ''}">
            <span class="flock-pill-dot"></span>Verses ${s.verseReps || 0}/${s.verseTarget || 5}
          </span>
          <span class="flock-pill${goalMet ? ' is-done' : ''}">
            <span class="flock-pill-dot"></span>${escapeHtml(calText)}
          </span>
          ${s.roleRequest ? '<span class="flock-pill is-alert"><span class="flock-pill-dot"></span>Role Request</span>' : ''}
        `;

        const weekArr = Array.isArray(s.weekUsage) ? s.weekUsage : [];
        const activeDayKey = selectedFlockDayMap.get(f.channelId) || s.dateKey || getTodayKey();
        const selectedDay = weekArr.find((d) => d.key === activeDayKey) || null;
        const isViewingToday = !selectedDay || selectedDay.isToday || selectedDay.key === s.dateKey;

        if (weekArr.length > 0) {
          weekStripHtml = `
            <div class="flock-week-strip" role="group" aria-label="This week's devotion (Sun–Sat)">
              ${weekArr.map((d) => {
                const cls = [
                  'flock-week-day',
                  d.state === 'goal' ? 'is-goal' : (d.state === 'partial' ? 'is-partial' : ''),
                  d.isFuture ? 'is-future' : '',
                  d.isToday ? 'is-today' : '',
                  d.key && d.key === activeDayKey ? 'is-selected' : ''
                ].filter(Boolean).join(' ');
                const tip = d.isFuture
                  ? 'Upcoming day'
                  : `${d.key ? formatKeyDate(d.key) : d.label} · ${d.state === 'goal' ? '5m+ goal met' : (d.state === 'partial' ? 'Under 5m' : 'No time logged')}`;
                return `<button type="button" class="${cls}" data-flock-day="${escapeHtml(d.key || '')}" title="${escapeHtml(tip)}" ${d.isFuture ? 'disabled' : ''}>${escapeHtml(d.label || '')}</button>`;
              }).join('')}
            </div>
          `;
        }

        const dayPrayers = selectedDay ? selectedDay.prayersRead : s.prayersRead;
        const dayReflection = selectedDay ? selectedDay.reflection : s.reflection;
        const dayUsageSec = selectedDay ? (selectedDay.usageSec || 0) : (s.usageTodaySec || 0);
        const dayVerseReps = selectedDay ? (selectedDay.verseReps || 0) : (s.verseReps || 0);
        const dayServices = selectedDay ? (Number(selectedDay.servicesCompleted) || 0) : (Number(s.servicesToday) || 0);
        const dayLabelText = isViewingToday
          ? 'Today'
          : (selectedDay?.key ? formatKeyDate(selectedDay.key) : 'Selected Day');

        const prayersHtml = Array.isArray(dayPrayers) && dayPrayers.length > 0
          ? `<ul class="flock-prayers-list">${dayPrayers.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`
          : `<span class="pastor-link-meta">None recorded ${isViewingToday ? 'today' : 'on this day'}</span>`;

        const reflectionHtml = dayReflection === null
          ? `<span class="pastor-link-meta">Private (not shared)</span>`
          : (dayReflection && dayReflection.trim()
            ? `<blockquote class="flock-reflection-quote">${escapeHtml(dayReflection)}</blockquote>`
            : `<span class="pastor-link-meta">No reflection written ${isViewingToday ? 'today' : 'on this day'}</span>`);

        const confs = Array.isArray(s.confessions) ? s.confessions : [];
        const confsHtml = confs.length > 0
          ? confs.map((c, idx) => `
              <div class="flock-confession-item">
                <div class="prayer-item-title-row">
                  <span class="prayer-badge is-tag">${escapeHtml(c.category)}</span>
                  <span class="pastor-link-meta">${escapeHtml(c.status)}</span>
                </div>
                <div class="flock-confession-text">${escapeHtml(c.body)}</div>
                <div class="flock-confession-foot">
                  <span>${c.penance ? `Penance: ${escapeHtml(c.penance)} (${c.penanceDone ? 'Done ✓' : 'Pending'})` : 'No penance assigned'}</span>
                  <button class="ghost-btn btn-sm" data-assign-conf-idx="${idx}" type="button">Assign Penance</button>
                </div>
              </div>
            `).join('')
          : `<span class="pastor-link-meta">No confessions shared with you</span>`;

        const dayUsageText = dayUsageSec > 0
          ? `${formatUsageDuration(dayUsageSec)}${dayUsageSec >= (s.usageGoalSec || 300) ? ' · 5m goal met' : ''}`
          : 'No time logged';

        const dayServiceSuffix = dayServices > 0 ? ` · ${dayServices} service${dayServices === 1 ? '' : 's'}` : '';

        const reqTargetRole = s.roleRequest?.targetRole === 'pastor' ? 'pastor' : 'both';
        const reqTargetLabel = reqTargetRole === 'pastor' ? 'Pastor' : 'Disciple';
        const roleReqBannerHtml = s.roleRequest
          ? `
            <div class="flock-role-request">
              <span><strong>${escapeHtml(f.acolyteAlias)}</strong> requested approval for the <strong>${reqTargetLabel}</strong> role.</span>
              <div class="flock-role-request-btns">
                <button class="primary-btn btn-sm" data-role-approve="true" data-role-target="${reqTargetRole}" type="button">Approve</button>
                <button class="ghost-btn btn-sm" data-role-approve="false" data-role-target="${reqTargetRole}" type="button">Decline</button>
              </div>
            </div>
          `
          : '';

        detailsHtml = `
          ${roleReqBannerHtml}
          <div class="flock-selected-day-bar">
            <strong>${escapeHtml(dayLabelText)}</strong>
            <span class="pastor-link-meta">${escapeHtml(dayUsageText)} · ${dayVerseReps} verse rep${dayVerseReps === 1 ? '' : 's'}${escapeHtml(dayServiceSuffix)}</span>
          </div>
          <div class="flock-detail-block">
            <span class="flock-detail-label">Prayers Read (${escapeHtml(dayLabelText)})</span>
            ${prayersHtml}
          </div>
          <div class="flock-detail-block">
            <span class="flock-detail-label">Reflection (${escapeHtml(dayLabelText)})</span>
            ${reflectionHtml}
          </div>
          <div class="flock-detail-block">
            <span class="flock-detail-label">Shared Confessions (${confs.length})</span>
            ${confsHtml}
          </div>
          <div class="flock-detail-block">
            <span class="flock-detail-label">Devotion Calendar</span>
            <div class="flock-selected-day-bar">
              <span class="pastor-link-meta">${s.daysMetMonth || 0} / ${s.daysInMonth || 30} days met this month</span>
              <button class="ghost-btn btn-sm" data-action="view-history" type="button">View Calendar</button>
            </div>
          </div>
        `;
      }

      card.innerHTML = `
        <div class="flock-card-head">
          <button class="flock-card-summary" type="button" aria-expanded="${isExpanded}">
            <div class="flock-summary-top">
              <span class="flock-acolyte-name">${escapeHtml(f.acolyteAlias)}</span>
              <span class="flock-summary-right">
                <span>${escapeHtml(syncText)}</span>
                <svg class="flock-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
              </span>
            </div>
            <div class="flock-pills-row">${pillsHtml}</div>
          </button>
          ${weekStripHtml}
        </div>
        <div class="flock-card-details" ${isExpanded ? '' : 'hidden'}>
          ${detailsHtml}
          <div class="flock-card-actions">
            <div class="flock-assign-btns">
              <button class="ghost-btn btn-sm" data-assign="prayer" type="button">+ Prayer</button>
              <button class="ghost-btn btn-sm" data-assign="verse" type="button">+ Verse</button>
              <button class="ghost-btn btn-sm" data-assign="penance" type="button">+ Penance</button>
            </div>
            <div class="inline-controls">
              ${(f.verifiedAccount || entry?.status?.verifiedAccount) ? '' : '<button class="ghost-btn btn-sm" data-action="rename-flock" type="button">Rename</button>'}
              <button class="danger-text-btn" data-action="remove-flock" type="button">Remove</button>
            </div>
          </div>
        </div>
      `;

      card.querySelector('.flock-card-summary').addEventListener('click', () => {
        if (expandedFlockIds.has(f.channelId)) expandedFlockIds.delete(f.channelId);
        else expandedFlockIds.add(f.channelId);
        renderFlockList();
        renderFlockPage();
      });

      card.querySelectorAll('[data-flock-day]').forEach((dayBtn) => {
        dayBtn.addEventListener('click', () => {
          const k = dayBtn.dataset.flockDay;
          if (!k) return;
          selectedFlockDayMap.set(f.channelId, k);
          expandedFlockIds.add(f.channelId);
          renderFlockList();
          renderFlockPage();
        });
      });

      card.querySelectorAll('[data-assign]').forEach((btn) => {
        btn.addEventListener('click', () => openAssignAcolyteModal(f.channelId, btn.dataset.assign));
      });
      card.querySelectorAll('[data-assign-conf-idx]').forEach((btn) => {
        const idx = Number(btn.dataset.assignConfIdx);
        const conf = entry?.status?.confessions?.[idx];
        if (conf) {
          btn.addEventListener('click', () => openAssignAcolyteModal(f.channelId, 'penance', conf));
        }
      });
      card.querySelectorAll('[data-role-approve]').forEach((btn) => {
        btn.addEventListener('click', () => respondToRoleRequest(f.channelId, btn.dataset.roleApprove === 'true', btn.dataset.roleTarget || 'both'));
      });
      card.querySelector('[data-action="view-history"]')?.addEventListener('click', () => openFlockHistoryModal(f.channelId));
      card.querySelector('[data-action="rename-flock"]')?.addEventListener('click', () => renameFlockMember(f.channelId));
      card.querySelector('[data-action="remove-flock"]').addEventListener('click', () => removeFlockMember(f.channelId));

      list.appendChild(card);
    });
  }

  function switchPastorTab() {
    activePastorTab = 'pastors';
    pollPastorInboxes();
    pollIncomingLinkRequests();
    renderPastorLinks();
  }

  function renderPastorModal() {
    renderIncomingLinkRequests();
    renderPastorInbox();
    renderPastorLinks();
    renderFlockList();
  }

  function openPastorModal() {
    document.getElementById('pastor-invite-create').hidden = true;
    document.getElementById('pastor-invite-result').hidden = true;
    document.getElementById('pastor-modal').hidden = false;
    syncAccountUI();
    switchPastorTab();
  }

  function closePastorModal() {
    document.getElementById('pastor-modal').hidden = true;
    clearFlockRamCache();
  }

  // --- Read-Only Acolyte History Calendar (RAM-only, no copy/save/export) ---
  let flockCalChannelId = null;
  let flockCalYear = new Date().getFullYear();
  let flockCalMonth = new Date().getMonth();
  let flockCalSelectedKey = getTodayKey();

  function closeFlockHistoryModal() {
    const modal = document.getElementById('flock-history-modal');
    if (modal) modal.hidden = true;
    flockCalChannelId = null;
    const grid = document.getElementById('flock-cal-grid');
    const card = document.getElementById('flock-cal-day-card');
    if (grid) grid.innerHTML = '';
    if (card) { card.innerHTML = ''; card.hidden = true; }
  }

  function getFlockHistoryMaps(status) {
    const dayMap = new Map();
    const weekArr = Array.isArray(status?.weekUsage) ? status.weekUsage : [];
    weekArr.forEach((d) => {
      if (d?.key && !d.isFuture) dayMap.set(d.key, d);
    });
    const histArr = Array.isArray(status?.historyDays) ? status.historyDays : [];
    histArr.forEach((d) => {
      if (d?.key) dayMap.set(d.key, d);
    });

    const confByDay = new Map();
    const confs = Array.isArray(status?.confessionHistory)
      ? status.confessionHistory
      : (Array.isArray(status?.confessions) ? status.confessions : []);
    confs.forEach((c) => {
      const dt = c?.createdAt ? new Date(c.createdAt) : null;
      if (!dt || Number.isNaN(dt.getTime())) return;
      const k = getTodayKey(dt);
      if (!confByDay.has(k)) confByDay.set(k, []);
      confByDay.get(k).push(c);
    });
    return { dayMap, confByDay };
  }

  function renderFlockCalSelectedDay(status, dayMap, confByDay) {
    const detailEl = document.getElementById('flock-cal-day-detail');
    const cardEl = document.getElementById('flock-cal-day-card');
    if (!detailEl || !cardEl) return;

    const key = flockCalSelectedKey || status.dateKey || getTodayKey();
    const d = dayMap.get(key) || null;
    const dayConfs = confByDay.get(key) || [];
    const goal = Number(status.usageGoalSec) || 300;
    const sec = Number(d?.usageSec || 0);
    const goalMins = Math.round(goal / 60);

    const prayedDay = Boolean(d?.prayed);
    detailEl.textContent = sec >= goal && prayedDay
      ? `${formatKeyDate(key)} — ${formatUsageDuration(sec)} (${goalMins}m+ & Prayer goal met)`
      : sec >= goal
      ? `${formatKeyDate(key)} — ${formatUsageDuration(sec)} (Prayer not marked)`
      : sec > 0 || prayedDay
      ? `${formatKeyDate(key)} — ${formatUsageDuration(sec)}${prayedDay ? ' · Prayed' : ''}`
      : `${formatKeyDate(key)} — No devotion logged`;

    const prayers = Array.isArray(d?.prayersRead) ? d.prayersRead : [];
    const services = Number(d?.servicesCompleted || 0);
    const verseReps = Number(d?.verseReps || 0);
    const reflection = d ? d.reflection : null;
    const hasReflection = typeof reflection === 'string' && reflection.trim().length > 0;

    if (!d && dayConfs.length === 0) {
      cardEl.hidden = true;
      cardEl.innerHTML = '';
      return;
    }

    const parts = [];
    const summaryBits = [];
    if (services > 0) summaryBits.push(`${services} Service${services === 1 ? '' : 's'}`);
    if (verseReps > 0) summaryBits.push(`${verseReps} verse rep${verseReps === 1 ? '' : 's'}`);
    if (summaryBits.length > 0) {
      parts.push(`<div class="calendar-day-card-meta">${escapeHtml(summaryBits.join(' · '))}</div>`);
    }

    if (prayers.length > 0) {
      parts.push(`
        <div class="flock-detail-block">
          <span class="flock-detail-label">Prayers Read</span>
          <ul class="flock-prayers-list">${prayers.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>
        </div>
      `);
    }

    if (hasReflection) {
      parts.push(`
        <div class="flock-detail-block">
          <span class="flock-detail-label">Reflection</span>
          <blockquote class="flock-reflection-quote">${escapeHtml(reflection)}</blockquote>
        </div>
      `);
    } else if (d && reflection === null) {
      parts.push(`<span class="pastor-link-meta">Reflections private (not shared)</span>`);
    }

    if (dayConfs.length > 0) {
      parts.push(`
        <div class="flock-detail-block">
          <span class="flock-detail-label">Confessions (${dayConfs.length})</span>
          ${dayConfs.map((c) => `
            <div class="flock-confession-item">
              <div class="prayer-item-title-row">
                <span class="prayer-badge is-tag">${escapeHtml(c.category || 'Confession')}</span>
                <span class="pastor-link-meta">${escapeHtml(c.status || 'carried')}</span>
              </div>
              <div class="flock-confession-text">${escapeHtml(c.body || '')}</div>
              ${c.penance ? `<div class="flock-confession-foot"><span>Penance: ${escapeHtml(c.penance)} (${c.penanceDone ? 'Done ✓' : 'Pending'})</span></div>` : ''}
            </div>
          `).join('')}
        </div>
      `);
    }

    if (parts.length === 0) {
      cardEl.hidden = true;
      cardEl.innerHTML = '';
      return;
    }

    cardEl.innerHTML = parts.join('');
    cardEl.hidden = false;
  }

  function renderFlockHistoryCalendar() {
    if (!flockCalChannelId) return;
    const entry = flockStatusCache.get(flockCalChannelId);
    const grid = document.getElementById('flock-cal-grid');
    if (!entry?.status || !grid) return;

    const s = entry.status;
    const { dayMap, confByDay } = getFlockHistoryMaps(s);
    const now = new Date();
    const todayKey = s.dateKey || getTodayKey(now);
    const goal = Number(s.usageGoalSec) || 300;
    const isCurrentMonth = flockCalYear === now.getFullYear() && flockCalMonth === now.getMonth();

    const monthDate = new Date(flockCalYear, flockCalMonth, 1);
    document.getElementById('flock-cal-month-title').textContent =
      monthDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    document.getElementById('btn-flock-cal-next').disabled = isCurrentMonth;
    document.getElementById('btn-flock-cal-today').hidden = isCurrentMonth;

    const daysInMonth = new Date(flockCalYear, flockCalMonth + 1, 0).getDate();
    const firstWeekday = monthDate.getDay();
    let daysMetInMonth = 0;

    grid.innerHTML = '';
    for (let i = 0; i < firstWeekday; i++) {
      const spacer = document.createElement('span');
      spacer.className = 'calendar-day-spacer';
      spacer.setAttribute('aria-hidden', 'true');
      grid.appendChild(spacer);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const y = flockCalYear;
      const m = String(flockCalMonth + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      const key = `${y}-${m}-${dd}`;
      const d = dayMap.get(key) || null;
      const sec = Number(d?.usageSec || 0);
      const prayedDay = Boolean(d?.prayed);
      const hasActivity = Boolean(prayedDay || d?.verseReps > 0 || d?.servicesCompleted > 0 || confByDay.has(key));
      const isFuture = key > todayKey;
      const isToday = key === todayKey;
      const isGoal = !isFuture && sec >= goal && prayedDay;
      const isPartial = !isFuture && !isGoal && (sec > 0 || hasActivity);

      if (isGoal) daysMetInMonth++;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'calendar-day';
      btn.dataset.key = key;
      btn.textContent = String(day);
      if (isFuture) {
        btn.classList.add('is-future');
        btn.disabled = true;
      }
      if (isPartial) btn.classList.add('is-partial');
      if (isGoal) btn.classList.add('is-goal');
      if (isToday) btn.classList.add('is-today');
      if (key === flockCalSelectedKey) btn.classList.add('is-selected');

      if (!isFuture) {
        btn.addEventListener('click', () => {
          flockCalSelectedKey = key;
          grid.querySelectorAll('.calendar-day.is-selected').forEach((el) => el.classList.remove('is-selected'));
          btn.classList.add('is-selected');
          renderFlockCalSelectedDay(s, dayMap, confByDay);
        });
      }
      grid.appendChild(btn);
    }

    const goalMins = Math.round(goal / 60);
    document.getElementById('flock-cal-month-count').textContent = `${daysMetInMonth} / ${daysInMonth}`;
    const streak = Number(s.usageStreak || 0);
    document.getElementById('flock-cal-streak-count').textContent = streak === 1 ? '1 day' : `${streak} days`;
    const streakLabel = document.getElementById('flock-cal-streak-label');
    if (streakLabel) streakLabel.textContent = `${goalMins}m+ & Prayer streak`;
    const legUnder = document.getElementById('flock-cal-legend-under');
    const legOver = document.getElementById('flock-cal-legend-over');
    if (legUnder) legUnder.textContent = 'Partial';
    if (legOver) legOver.textContent = `${goalMins}m+ & Prayer`;

    renderFlockCalSelectedDay(s, dayMap, confByDay);
  }

  function openFlockHistoryModal(channelId) {
    const f = (state.flockLinks || []).find((x) => x.channelId === channelId);
    const entry = flockStatusCache.get(channelId);
    const modal = document.getElementById('flock-history-modal');
    if (!f || !entry?.status || !modal) {
      showToast('Refresh Flock first to view calendar.');
      return;
    }
    flockCalChannelId = channelId;
    const now = new Date();
    flockCalYear = now.getFullYear();
    flockCalMonth = now.getMonth();
    flockCalSelectedKey = entry.status.dateKey || getTodayKey(now);
    const heading = document.getElementById('flock-history-heading');
    if (heading) heading.textContent = `${f.acolyteAlias} — Devotion Calendar`;
    renderFlockHistoryCalendar();
    modal.hidden = false;
  }

  // --- Account Auth & Direct @username Connection Requests (v4.0) ---
  let recoverLookupInfo = null;
  let lastShownRecoveryCode = '';

  async function pollIncomingLinkRequests() {
    if (!accountCtrl?.isSignedIn()) {
      incomingLinkRequests = [];
      updatePastorInboxBadge();
      renderIncomingLinkRequests();
      return;
    }
    const list = await accountCtrl.fetchIncomingLinkRequests();
    incomingLinkRequests = Array.isArray(list) ? list : [];
    updatePastorInboxBadge();
    renderIncomingLinkRequests();
  }

  function renderLinkRequestListInto(sectionId, listId, requests) {
    const section = document.getElementById(sectionId);
    const list = document.getElementById(listId);
    if (!section || !list) return;
    list.innerHTML = '';
    if (!requests || requests.length === 0) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    requests.forEach((req) => {
      const card = document.createElement('div');
      card.className = 'pastor-card';
      const isAskingMeToBePastor = req.requestRole === 'pastor';
      const roleLine = isAskingMeToBePastor
        ? `wants you to be their <strong>Pastor</strong>`
        : `invited you to join their Flock as an <strong>Acolyte</strong>`;
      card.innerHTML = `
        <div class="pastor-card-top">
          <div>
            <div class="pastor-card-name">@${escapeHtml(req.fromDisplay || req.fromUser)}</div>
            <div class="pastor-card-meta">${roleLine}</div>
          </div>
          <span class="prayer-badge is-tag">Request</span>
        </div>
        <div class="pastor-card-actions" style="margin-top: 8px;">
          <button class="primary-btn btn-sm" type="button" data-req-accept="true">Accept</button>
          <button class="ghost-btn btn-sm" type="button" data-req-accept="false">Decline</button>
        </div>
      `;
      card.querySelectorAll('[data-req-accept]').forEach((btn) => {
        btn.addEventListener('click', () => handleRespondLinkRequest(req, btn.dataset.reqAccept === 'true'));
      });
      list.appendChild(card);
    });
  }

  function renderIncomingLinkRequests() {
    const pastorReqs = incomingLinkRequests.filter((r) => r.requestRole === 'acolyte');
    const flockReqs = incomingLinkRequests.filter((r) => r.requestRole === 'pastor');
    // Show all incoming requests in Pastors modal so Acolytes & Disciples never miss one, and pastor-role requests on Flock page too
    renderLinkRequestListInto('pastor-link-requests-section', 'pastor-link-requests-list', incomingLinkRequests);
    renderLinkRequestListInto('flock-link-requests-section', 'flock-link-requests-list', flockReqs);
  }

  async function handleRespondLinkRequest(req, accept) {
    const sess = accountCtrl?.getSession();
    if (!sess) return;
    if (accept && req.requestRole === 'pastor') {
      // If user is an Acolyte with a linked Pastor, they must still request Disciple/Pastor approval first
      if (getAppRole() === 'acolyte' && (state.pastorLinks || []).length > 0) {
        showToast('Ask your current Pastor to approve Disciple or Pastor role in Settings first.');
        return;
      }
    }
    const res = await accountCtrl.respondToLinkRequest(req.id, accept);
    if (!res.ok) {
      showToast(res.error || 'Could not respond to request.');
      return;
    }
    incomingLinkRequests = incomingLinkRequests.filter((r) => r.id !== req.id);
    updatePastorInboxBadge();
    renderIncomingLinkRequests();

    if (!accept) {
      showToast('Request declined.');
      return;
    }

    const otherName = req.fromDisplay || req.fromUser;
    if (req.requestRole === 'pastor') {
      // I am accepting to be their Pastor -> add to my flockLinks
      if (!Array.isArray(state.flockLinks)) state.flockLinks = [];
      const exists = state.flockLinks.some((f) => f.channelId === res.channelId);
      if (!exists) {
        state.flockLinks.push({
          channelId: res.channelId,
          key: res.channelKey,
          pastorToken: res.recipientToken,
          acolyteAlias: otherName,
          myPastorName: sess.username,
          verifiedAccount: true,
          linkedAt: Date.now()
        });
      }
      if (getAppRole() === 'acolyte' && (state.pastorLinks || []).length === 0) {
        state.settings.role = 'both';
        state.settings.roleChosen = true;
        state.settings.settingsUpdatedAt = Date.now();
      }
      saveState();
      pushCloudSyncNow();
      syncPastorFlockRoomToAllAcolytes(SHARE_API_URL, state, saveState).catch(() => {});
      applyRoleLayout();
      refreshFlockStatuses();
      showToast(`@${otherName} added to your Flock.`);
    } else {
      // I am accepting to be their Acolyte -> add to my pastorLinks
      if (!Array.isArray(state.pastorLinks)) state.pastorLinks = [];
      const exists = state.pastorLinks.some((p) => p.channelId === res.channelId);
      if (!exists) {
        state.pastorLinks.push({
          channelId: res.channelId,
          key: res.channelKey,
          ownerToken: res.recipientToken,
          myAlias: sess.username,
          pastorAlias: otherName,
          verifiedAccount: true,
          shareReflections: false,
          linkedAt: Date.now(),
          lastSyncedAt: null
        });
      }
      saveState();
      pushCloudSyncNow();
      syncAllPastorChannels(false);
      renderPastorLinks();
      showToast(`Connected to Pastor @${otherName}.`);
    }
  }

  function switchAuthTab(tab) {
    const tabsWrap = document.getElementById('auth-tabs');
    const loginForm = document.getElementById('auth-login-form');
    const regForm = document.getElementById('auth-register-form');
    const recForm = document.getElementById('auth-recover-form');
    const recView = document.getElementById('auth-recovery-view');
    if (tabsWrap) tabsWrap.hidden = tab === 'recover';
    if (recView) recView.hidden = true;
    const guestFooter = document.getElementById('auth-guest-footer');
    if (guestFooter) guestFooter.hidden = !authModalWasBootPrompt || tab === 'recover';
    document.querySelectorAll('[data-auth-tab]').forEach((b) => {
      const active = b.dataset.authTab === tab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    if (loginForm) loginForm.hidden = tab !== 'login';
    if (regForm) regForm.hidden = tab !== 'register';
    if (recForm) recForm.hidden = tab !== 'recover';
    ['auth-login-error', 'auth-reg-error', 'auth-rec-error'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) { el.hidden = true; el.textContent = ''; }
    });
  }

  let authModalWasBootPrompt = false;

  function openAuthModal(tab = 'login', { isBootPrompt = false } = {}) {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    authModalWasBootPrompt = Boolean(isBootPrompt);
    const guestFooter = document.getElementById('auth-guest-footer');
    if (guestFooter) guestFooter.hidden = !authModalWasBootPrompt;
    switchAuthTab(tab);
    if (tab === 'register') {
      const regUser = document.getElementById('input-reg-username');
      if (regUser && !regUser.value && state.settings.userName) {
        regUser.value = state.settings.userName.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
      }
    }
    modal.hidden = false;
  }

  function maybePromptAccountOnBoot() {
    if (accountCtrl?.isSignedIn()) return;
    if (state.settings.accountPromptDismissed) return;
    if (pendingSharedPrayer || pendingSharedConfession || pendingSharedPenance || pendingPastorInvite || pendingAcolyteInvite) return;
    openAuthModal('login', { isBootPrompt: true });
  }

  function showRecoveryBackupView(code, username) {
    const modal = document.getElementById('auth-modal');
    if (!modal) return;
    lastShownRecoveryCode = code || '';
    document.getElementById('auth-tabs').hidden = true;
    document.getElementById('auth-login-form').hidden = true;
    document.getElementById('auth-register-form').hidden = true;
    document.getElementById('auth-recover-form').hidden = true;
    const guestFooter = document.getElementById('auth-guest-footer');
    if (guestFooter) guestFooter.hidden = true;
    const view = document.getElementById('auth-recovery-view');
    const codeBox = document.getElementById('recovery-code-display');
    if (codeBox) codeBox.textContent = code || 'Not cached on this device — reset password from Settings to generate a fresh code.';
    const copyBtn = document.getElementById('btn-copy-recovery-code');
    const dlBtn = document.getElementById('btn-download-recovery-file');
    if (copyBtn) copyBtn.disabled = !code;
    if (dlBtn) dlBtn.disabled = !code;
    if (view) {
      view.dataset.username = username || accountCtrl?.getSession()?.username || 'user';
      view.hidden = false;
    }
    modal.hidden = false;
  }

  function closeAuthModal() {
    const modal = document.getElementById('auth-modal');
    if (modal) modal.hidden = true;
    if (authModalWasBootPrompt && !accountCtrl?.isSignedIn()) {
      authModalWasBootPrompt = false;
      state.settings.accountPromptDismissed = true;
      saveState({ skipDeviceSync: true });
    }
  }

  function openAccountSecurityModal() {
    const modal = document.getElementById('account-security-modal');
    const sess = accountCtrl?.getSession();
    if (!modal || !sess) return;
    document.getElementById('input-sec-new-pw').value = '';
    document.getElementById('input-sec-update-q').value = sess.secQuestion || '';
    document.getElementById('input-sec-update-a').value = '';
    const err = document.getElementById('account-sec-error');
    if (err) { err.hidden = true; err.textContent = ''; }
    modal.hidden = false;
  }

  function closeAccountSecurityModal() {
    const modal = document.getElementById('account-security-modal');
    if (modal) modal.hidden = true;
  }

  // --- Utilities ---
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // --- Event Wiring ---
  function bindEvents() {
    // Main 4 navigation tabs
    document.querySelectorAll('.nav-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchView(tab.dataset.view));
    });

    // Sub-tabs inside Prayers
    document.querySelectorAll('.sub-tab[data-subtab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        currentPrayersSubtab = tab.dataset.subtab;
        renderLibrary();
      });
    });

    // Banners
    document.getElementById('btn-banner-prayers').addEventListener('click', () => switchView('prayers'));
    document.getElementById('btn-dismiss-banner').addEventListener('click', () => {
      state.settings.bannerDismissed = true;
      saveState();
      renderBanners();
    });
    document.getElementById('btn-nudge-confess').addEventListener('click', () => switchView('confessions'));
    document.getElementById('btn-dismiss-nudge').addEventListener('click', () => {
      state.settings.lastNudgeDismissedKey = getTodayKey();
      saveState();
      renderBanners();
    });
    document.getElementById('btn-accept-shared').addEventListener('click', acceptSharedPrayer);
    document.getElementById('btn-dismiss-shared').addEventListener('click', dismissSharedPrayer);

    // Top-bar quick toggles
    const togglePublicReading = () => {
      state.settings.publicReading = !state.settings.publicReading;
      saveState();
      renderAll();
      showToast(state.settings.publicReading ? 'Public Reading Mode ON' : 'Public Reading Mode OFF');
    };
    document.getElementById('btn-public-toggle').addEventListener('click', togglePublicReading);
    document.getElementById('btn-settings-public').addEventListener('click', togglePublicReading);

    document.getElementById('btn-settings-autoblank').addEventListener('click', () => {
      state.settings.autoBlank = state.settings.autoBlank === false;
      saveState();
      syncSettingsUI();
      showToast(state.settings.autoBlank ? 'Blank screen on app switch ON' : 'Blank screen on app switch OFF');
    });

    // Auto-Blank Privacy Curtain on app switch (mobile / touch devices only — desktop stays visible)
    const curtain = document.getElementById('privacy-curtain');
    const isMobileDevice = () =>
      window.matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    const showCurtain = () => {
      if (state.settings.autoBlank !== false && isMobileDevice()) curtain.hidden = false;
    };
    const hideCurtain = () => {
      curtain.hidden = true;
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        tickActiveUsage(true);
        clearFlockRamCache();
        showCurtain();
      } else {
        lastUsageTick = Date.now();
        hideCurtain();
        if (accountCtrl?.isSignedIn()) {
          accountCtrl.pullVault(false);
          pollIncomingLinkRequests();
        } else if (deviceSync?.isEnabled()) {
          deviceSync.pullAndMerge(false);
        }
      }
    });
    window.addEventListener('blur', showCurtain);
    window.addEventListener('focus', hideCurtain);
    window.addEventListener('pagehide', () => {
      tickActiveUsage(true);
      clearFlockRamCache();
      showCurtain();
    });
    window.addEventListener('pageshow', () => {
      lastUsageTick = Date.now();
      hideCurtain();
    });

    document.getElementById('btn-lock-now').addEventListener('click', () => {
      if (state.settings.pinHash) {
        sessionUnlocked = false;
        openPinOverlay('unlock');
      }
    });

    // Today prayer actions
    document.getElementById('btn-prev-prayer').addEventListener('click', () => { todayOffset--; renderToday(); });
    document.getElementById('btn-next-prayer').addEventListener('click', () => { todayOffset++; renderToday(); });
    document.getElementById('btn-checkin').addEventListener('click', toggleTodayCheckin);
    document.getElementById('btn-quiet-checkin').addEventListener('click', toggleTodayCheckin);
    document.getElementById('btn-fav-today-prayer')?.addEventListener('click', () => {
      const { prayer } = getDisplayedTodayPrayer();
      if (prayer) togglePrayerFavorite(prayer.id);
    });
    const todayMoreBtn = document.getElementById('btn-today-prayer-more');
    const todayMoreMenu = document.getElementById('today-prayer-more-menu');
    todayMoreBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = !todayMoreMenu.hidden;
      closeAllCardMoreMenus();
      todayMoreMenu.hidden = wasOpen;
      todayMoreBtn.setAttribute('aria-expanded', String(!wasOpen));
    });
    document.getElementById('btn-card-today-prayer').addEventListener('click', () => {
      closeAllCardMoreMenus();
      const { prayer } = getDisplayedTodayPrayer();
      if (prayer) openCardSaveModal(prayer, 'prayer');
    });
    document.getElementById('btn-share-today-prayer').addEventListener('click', () => {
      closeAllCardMoreMenus();
      const { prayer } = getDisplayedTodayPrayer();
      if (prayer) sharePrayerText(prayer);
    });
    document.getElementById('btn-edit-today-prayer').addEventListener('click', () => {
      closeAllCardMoreMenus();
      const { prayer } = getDisplayedTodayPrayer();
      if (prayer) openPrayerModal(prayer);
    });
    document.getElementById('btn-empty-add').addEventListener('click', () => openPrayerModal(null));

    // Mantra card actions
    document.getElementById('btn-card-today-verse')?.addEventListener('click', () => {
      const mantra = getDisplayedTodayMantra();
      if (mantra) openCardSaveModal(mantra, 'micro');
    });
    document.getElementById('btn-mantra-tap').addEventListener('click', tapMantraCounter);
    document.getElementById('btn-reset-mantra').addEventListener('click', resetMantraCounter);
    document.getElementById('btn-shuffle-mantra').addEventListener('click', () => {
      mantraOffset++;
      renderTodayMantra();
    });

    // Multi-period Reflection tabs, input & share
    document.querySelectorAll('#reflection-period-tabs [data-refl-period]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeReflectionPeriod = btn.dataset.reflPeriod;
        const input = document.getElementById('reflection-input');
        const notesMap = getCheckinNotesMap(state.checkins[getTodayKey()]);
        if (input) input.value = notesMap[activeReflectionPeriod] || '';
        renderTodayReflectionEditor(state.checkins[getTodayKey()]);
      });
    });
    document.getElementById('reflection-input').addEventListener('input', (e) => handleReflectionInput(e.target.value));
    document.getElementById('btn-share-today-reflection').addEventListener('click', () => {
      shareReflectionEntry(getTodayKey());
    });

    // Guided Daily Ritual Mode
    const ritual = createRitualController({
      getState: () => state,
      getDisplayUserName,
      displayPublic,
      getDisplayedTodayPrayer,
      getActivePrayers,
      isPrayerReadInEntry: (prayer) => isPrayerReadInEntry(state.checkins[getTodayKey()], prayer),
      markPrayerRead: (prayer) => {
        const todayKey = getTodayKey();
        const prev = state.checkins[todayKey] || {};
        const ids = [...getTodayPrayersReadIds(prev)];
        const titles = Array.isArray(prev.prayersRead) ? [...prev.prayersRead] : [];
        if (prayer && !ids.includes(prayer.id)) ids.push(prayer.id);
        if (prayer?.title && !titles.includes(prayer.title)) titles.push(prayer.title);
        state.checkins[todayKey] = {
          ...prev,
          checked: true,
          prayerId: prayer?.id || prev.prayerId || null,
          prayerTitle: prayer?.title || prev.prayerTitle || '',
          prayersReadIds: ids,
          prayersRead: titles,
          updatedAt: Date.now()
        };
        saveState();
        renderToday();
        renderJournal();
        schedulePastorSync();
      },
      getDisplayedTodayMantra,
      getMantraProgress: (affId) => Number(state.mantraProgress?.[getTodayKey()]?.[affId] || 0),
      tapMantra: tapMantraCounter,
      getTodayReflection: () => {
        activeReflectionPeriod = getDefaultReflectionPeriod();
        const notesMap = getCheckinNotesMap(state.checkins?.[getTodayKey()]);
        return notesMap[activeReflectionPeriod] || '';
      },
      saveReflection: (val) => {
        activeReflectionPeriod = getDefaultReflectionPeriod();
        handleReflectionInput(val);
      },
      getTodayUsageSeconds: () => getUsageSecondsForKey(getTodayKey()),
      getDailyUsageGoalSeconds,
      formatUsageDuration,
      openNewConfession: () => {
        switchView('confessions');
        openConfessionModal(null);
      },
      recordServiceCompleted: () => {
        const todayKey = getTodayKey();
        const prev = state.checkins[todayKey] || {};
        state.checkins[todayKey] = {
          ...prev,
          servicesCompleted: (Number(prev.servicesCompleted) || 0) + 1,
          updatedAt: Date.now()
        };
        saveState();
        renderToday();
        renderJournal();
        showToast(getActionToast('service'));
      },
      onClose: () => {
        renderAll();
        schedulePastorSync();
      }
    });
    ritual.bind();
    document.getElementById('btn-begin-ritual')?.addEventListener('click', () => ritual.open());

    // Quiet mode
    const quietOverlay = document.getElementById('quiet-overlay');
    document.getElementById('btn-quiet-mode').addEventListener('click', () => {
      quietOverlay.hidden = false;
      quietOverlay.scrollTop = 0;
      document.body.style.overflow = 'hidden';
    });
    document.getElementById('btn-quiet-exit').addEventListener('click', () => {
      quietOverlay.hidden = true;
      document.body.style.overflow = '';
    });

    // Library controls
    document.getElementById('btn-new-prayer').addEventListener('click', () => openPrayerModal(null));
    document.getElementById('btn-new-affirmation').addEventListener('click', () => openAffirmationModal(null));
    document.getElementById('prayer-search').addEventListener('input', (e) => {
      prayerSearchQuery = e.target.value;
      renderPrayersList();
    });
    document.getElementById('select-prayer-tag')?.addEventListener('change', (e) => {
      activeTagFilter = e.target.value || 'All';
      renderPrayersList();
    });
    document.getElementById('select-prayer-author')?.addEventListener('change', (e) => {
      activeAuthorFilter = e.target.value || 'All';
      renderPrayersList();
    });
    document.getElementById('select-prayer-sort')?.addEventListener('change', (e) => {
      activePrayerSort = e.target.value || 'custom';
      renderPrayersList();
    });
    document.getElementById('btn-filter-fav-prayers')?.addEventListener('click', () => {
      favoritesOnlyFilter = !favoritesOnlyFilter;
      renderPrayersList();
    });
    document.getElementById('affirmation-search').addEventListener('input', (e) => {
      affirmationSearchQuery = e.target.value;
      renderAffirmationsList();
    });

    // Card Save to Phone modal
    document.getElementById('btn-close-card-save')?.addEventListener('click', closeCardSaveModal);
    document.getElementById('card-save-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'card-save-modal') closeCardSaveModal();
    });
    document.getElementById('btn-download-card-png')?.addEventListener('click', () => {
      if (!pendingCardSave?.objectUrl) return;
      const a = document.createElement('a');
      a.href = pendingCardSave.objectUrl;
      a.download = pendingCardSave.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast('Card PNG saved.');
    });
    document.getElementById('btn-native-share-card')?.addEventListener('click', async () => {
      if (!pendingCardSave?.blob) return;
      const file = new File([pendingCardSave.blob], pendingCardSave.filename, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ title: pendingCardSave.title, files: [file] });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      // Fallback to direct download
      const a = document.createElement('a');
      a.href = pendingCardSave.objectUrl;
      a.download = pendingCardSave.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      showToast('Card PNG saved.');
    });

    // Close any open card "..." overflow menu on outside click
    document.addEventListener('click', () => closeAllCardMoreMenus());

    // Confessions & Penance controls
    document.querySelectorAll('[data-conf-subtab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        currentConfessionsSubtab = tab.dataset.confSubtab;
        renderConfessions();
      });
    });
    document.getElementById('btn-new-confession').addEventListener('click', () => openConfessionModal(null));
    document.getElementById('btn-new-penance')?.addEventListener('click', () => {
      openConfessionModal(null);
      document.getElementById('input-confession-category').value = 'Penance';
      document.getElementById('input-confession-status').value = 'confessed';
      document.getElementById('input-confession-body').value = '(Assigned by Pastor)';
      document.getElementById('input-confession-penance').focus();
    });
    document.getElementById('btn-share-bundle').addEventListener('click', shareCarriedBundle);
    document.querySelectorAll('#confession-status-filter .filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        confessionStatusFilter = pill.dataset.status;
        renderConfessions();
      });
    });
    document.querySelectorAll('#penance-status-filter .filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        penanceStatusFilter = pill.dataset.penanceStatus;
        renderConfessions();
      });
    });

    // Prayer modal
    document.getElementById('prayer-form').addEventListener('submit', savePrayerForm);
    document.getElementById('btn-close-prayer-modal').addEventListener('click', () => { document.getElementById('prayer-modal').hidden = true; });
    document.getElementById('btn-cancel-prayer').addEventListener('click', () => { document.getElementById('prayer-modal').hidden = true; });
    document.getElementById('btn-delete-prayer').addEventListener('click', deleteCurrentPrayer);
    document.getElementById('btn-copy-prayer-text').addEventListener('click', async () => {
      const title = document.getElementById('input-prayer-title').value.trim();
      const body = document.getElementById('input-prayer-body').value.trim();
      if (!body) return;
      const full = title ? `${title}\n\n${body}` : body;
      try {
        await navigator.clipboard.writeText(full);
        showToast('Full prayer text copied.');
      } catch {
        prompt('Copy full prayer text:', full);
      }
    });
    document.getElementById('prayer-modal').addEventListener('click', (e) => { if (e.target.id === 'prayer-modal') e.target.hidden = true; });

    // Shared Preview Modal
    document.getElementById('btn-confirm-shared').addEventListener('click', acceptSharedPrayer);
    document.getElementById('btn-decline-shared').addEventListener('click', dismissSharedPrayer);
    document.getElementById('btn-close-shared-preview').addEventListener('click', dismissSharedPrayer);
    document.getElementById('shared-preview-modal').addEventListener('click', (e) => {
      if (e.target.id === 'shared-preview-modal') dismissSharedPrayer();
    });

    // Confession Review & Penance Reply Modal
    document.getElementById('penance-reply-form').addEventListener('submit', sendPenanceReply);
    document.getElementById('btn-close-confession-review').addEventListener('click', closeConfessionReviewModal);
    document.getElementById('btn-cancel-confession-review').addEventListener('click', closeConfessionReviewModal);
    document.getElementById('confession-review-modal').addEventListener('click', (e) => {
      if (e.target.id === 'confession-review-modal') closeConfessionReviewModal();
    });

    // Penance Received Modal
    document.getElementById('btn-accept-penance').addEventListener('click', acceptReceivedPenance);
    document.getElementById('btn-decline-penance').addEventListener('click', closePenanceReceivedModal);
    document.getElementById('btn-close-penance-received').addEventListener('click', closePenanceReceivedModal);
    document.getElementById('penance-received-modal').addEventListener('click', (e) => {
      if (e.target.id === 'penance-received-modal') closePenanceReceivedModal();
    });

    // Force Refresh App button (clears SW & caches without touching localStorage)
    document.getElementById('btn-force-refresh').addEventListener('click', async () => {
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
      } catch {}
      const clean = getCleanAppUrl();
      window.location.replace(`${clean}?refresh=${Date.now()}`);
    });

    // Micro-Prayer modal
    document.getElementById('affirmation-form').addEventListener('submit', saveAffirmationForm);
    document.getElementById('btn-close-affirmation-modal').addEventListener('click', () => { document.getElementById('affirmation-modal').hidden = true; });
    document.getElementById('btn-cancel-affirmation').addEventListener('click', () => { document.getElementById('affirmation-modal').hidden = true; });
    document.getElementById('btn-delete-affirmation').addEventListener('click', deleteCurrentAffirmation);
    document.getElementById('affirmation-modal').addEventListener('click', (e) => { if (e.target.id === 'affirmation-modal') e.target.hidden = true; });

    // Confession modal
    document.getElementById('confession-form').addEventListener('submit', saveConfessionForm);
    document.getElementById('btn-close-confession-modal').addEventListener('click', () => { document.getElementById('confession-modal').hidden = true; });
    document.getElementById('btn-cancel-confession').addEventListener('click', () => { document.getElementById('confession-modal').hidden = true; });
    document.getElementById('btn-delete-confession').addEventListener('click', deleteCurrentConfession);
    document.getElementById('confession-modal').addEventListener('click', (e) => { if (e.target.id === 'confession-modal') e.target.hidden = true; });

    // Pastor Link & Flock modals
    const pastorModal = document.getElementById('pastor-modal');
    document.getElementById('btn-pastor-link').addEventListener('click', () => openPastorModal());
    document.getElementById('btn-close-pastor').addEventListener('click', closePastorModal);
    pastorModal.addEventListener('click', (e) => { if (e.target.id === 'pastor-modal') closePastorModal(); });
    document.querySelectorAll('[data-pastor-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchPastorTab(btn.dataset.pastorTab));
    });
    document.getElementById('btn-open-create-invite').addEventListener('click', () => {
      const box = document.getElementById('pastor-invite-create');
      box.hidden = !box.hidden;
      document.getElementById('pastor-invite-result').hidden = true;
      if (!box.hidden) {
        const lastAlias = state.settings.userName?.trim() || state.pastorLinks?.[0]?.myAlias || '';
        document.getElementById('input-my-alias').value = lastAlias;
        document.getElementById('input-my-alias').focus();
      }
    });
    document.getElementById('btn-cancel-create-invite').addEventListener('click', () => {
      document.getElementById('pastor-invite-create').hidden = true;
    });
    document.getElementById('pastor-invite-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const myAlias = document.getElementById('input-my-alias').value.trim();
      if (!myAlias) return;
      createPastorInvite(myAlias);
    });
    document.getElementById('btn-share-invite-url').addEventListener('click', async () => {
      const outInput = document.getElementById('output-pastor-invite-url');
      const url = outInput.value;
      if (!url) return;
      const sender = outInput.dataset.senderName || state.settings?.userName?.trim() || 'Someone';
      const text = `${sender} has invited you to be their Pastor (expires in 15 min) — Devote\n${url}`;
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Devote', text });
          return;
        } catch {}
      }
      try {
        await navigator.clipboard.writeText(text);
        showToast('Invite message copied.');
      } catch {
        prompt('Copy invite message:', text);
      }
    });
    document.getElementById('btn-sync-pastors').addEventListener('click', () => syncAllPastorChannels(true));
    document.getElementById('btn-refresh-flock')?.addEventListener('click', () => refreshFlockStatuses());

    // Invite Acolyte modal (Pastor -> Acolyte)
    document.getElementById('btn-invite-acolyte-page')?.addEventListener('click', openCreateAcolyteInviteModal);
    document.getElementById('btn-invite-acolyte-empty')?.addEventListener('click', openCreateAcolyteInviteModal);
    document.getElementById('btn-invite-acolyte-modal')?.addEventListener('click', openCreateAcolyteInviteModal);
    document.getElementById('create-acolyte-invite-form')?.addEventListener('submit', createAcolyteInvite);
    document.getElementById('btn-close-create-acolyte-invite')?.addEventListener('click', closeCreateAcolyteInviteModal);
    document.getElementById('btn-cancel-create-acolyte-invite')?.addEventListener('click', closeCreateAcolyteInviteModal);
    document.getElementById('create-acolyte-invite-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'create-acolyte-invite-modal') closeCreateAcolyteInviteModal();
    });
    document.getElementById('btn-share-acolyte-invite-url')?.addEventListener('click', async () => {
      const outInput = document.getElementById('output-acolyte-invite-url');
      const url = outInput.value;
      if (!url) return;
      const sender = outInput.dataset.senderName || state.settings?.userName?.trim() || 'A Pastor';
      const text = `${sender} has invited you to be their Acolyte (expires in 15 min) — Devote\n${url}`;
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Devote', text });
          return;
        } catch {}
      }
      try {
        await navigator.clipboard.writeText(text);
        showToast('Invite message copied.');
      } catch {
        prompt('Copy invite message:', text);
      }
    });

    // Accept Pastor Invite modal (Acolyte opening #al=...)
    document.getElementById('accept-acolyte-invite-form')?.addEventListener('submit', claimPendingAcolyteInvite);
    document.getElementById('btn-close-acolyte-invite')?.addEventListener('click', closeAcolyteInviteModal);
    document.getElementById('btn-decline-acolyte-invite')?.addEventListener('click', closeAcolyteInviteModal);
    document.getElementById('acolyte-invite-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'acolyte-invite-modal') closeAcolyteInviteModal();
    });

    // Accept Acolyte Invite modal
    document.getElementById('accept-invite-form').addEventListener('submit', claimPendingPastorInvite);
    document.getElementById('btn-close-pastor-invite').addEventListener('click', closePastorInviteModal);
    document.getElementById('btn-decline-pastor-invite').addEventListener('click', closePastorInviteModal);
    document.getElementById('pastor-invite-modal').addEventListener('click', (e) => {
      if (e.target.id === 'pastor-invite-modal') closePastorInviteModal();
    });

    // Assign to Acolyte modal
    document.getElementById('select-assign-library')?.addEventListener('change', (e) => {
      const pickedId = e.target.value;
      const kind = document.getElementById('assign-kind').value;
      if (!pickedId) return;
      if (kind === 'prayer') {
        const p = (state.prayers || []).find((x) => x.id === pickedId);
        if (p) {
          document.getElementById('input-assign-title').value = p.title || '';
          document.getElementById('input-assign-tag').value = p.tag || '';
          document.getElementById('input-assign-body').value = p.body || '';
        }
      } else if (kind === 'verse') {
        const a = (state.affirmations || []).find((x) => x.id === pickedId);
        if (a) {
          document.getElementById('input-assign-tag').value = a.tag || '';
          document.getElementById('input-assign-body').value = a.text || '';
          document.getElementById('input-assign-reps').value = String(a.targetReps || 5);
        }
      }
    });
    document.getElementById('assign-acolyte-form').addEventListener('submit', submitAssignAcolyte);
    document.getElementById('btn-close-assign-acolyte').addEventListener('click', () => {
      document.getElementById('assign-acolyte-modal').hidden = true;
    });
    document.getElementById('btn-cancel-assign-acolyte').addEventListener('click', () => {
      document.getElementById('assign-acolyte-modal').hidden = true;
    });
    document.getElementById('assign-acolyte-modal').addEventListener('click', (e) => {
      if (e.target.id === 'assign-acolyte-modal') e.target.hidden = true;
    });

    // Usage Calendar modal
    const calendarModal = document.getElementById('calendar-modal');
    document.getElementById('btn-usage-calendar').addEventListener('click', openUsageCalendar);
    document.getElementById('btn-close-calendar').addEventListener('click', () => { calendarModal.hidden = true; });
    calendarModal.addEventListener('click', (e) => { if (e.target.id === 'calendar-modal') calendarModal.hidden = true; });
    document.getElementById('btn-cal-prev').addEventListener('click', () => {
      calendarViewMonth--;
      if (calendarViewMonth < 0) {
        calendarViewMonth = 11;
        calendarViewYear--;
      }
      const m = String(calendarViewMonth + 1).padStart(2, '0');
      selectedCalendarKey = `${calendarViewYear}-${m}-01`;
      renderUsageCalendar();
    });
    document.getElementById('btn-cal-next').addEventListener('click', () => {
      const now = new Date();
      if (calendarViewYear === now.getFullYear() && calendarViewMonth === now.getMonth()) return;
      calendarViewMonth++;
      if (calendarViewMonth > 11) {
        calendarViewMonth = 0;
        calendarViewYear++;
      }
      const isNowMonth = calendarViewYear === now.getFullYear() && calendarViewMonth === now.getMonth();
      const m = String(calendarViewMonth + 1).padStart(2, '0');
      selectedCalendarKey = isNowMonth ? getTodayKey(now) : `${calendarViewYear}-${m}-01`;
      renderUsageCalendar();
    });
    document.getElementById('btn-cal-today').addEventListener('click', () => {
      const now = new Date();
      calendarViewYear = now.getFullYear();
      calendarViewMonth = now.getMonth();
      selectedCalendarKey = getTodayKey(now);
      renderUsageCalendar();
    });

    // Settings modal
    const settingsModal = document.getElementById('settings-modal');
    document.getElementById('btn-settings').addEventListener('click', () => {
      document.getElementById('backup-feedback').textContent = '';
      syncSettingsUI();
      settingsModal.hidden = false;
    });
    document.getElementById('btn-close-settings').addEventListener('click', () => { settingsModal.hidden = true; });
    settingsModal.addEventListener('click', (e) => { if (e.target.id === 'settings-modal') settingsModal.hidden = true; });

    // In-app Guide & Quick Tour
    const guideController = createGuideController({ getRole: getAppRole });
    document.getElementById('btn-open-guide')?.addEventListener('click', () => {
      settingsModal.hidden = true;
      guideController.open('full');
    });

    // Role onboarding (one-time on fresh installs)
    document.querySelectorAll('[data-pick-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = btn.dataset.pickRole;
        state.settings.role = ['acolyte', 'pastor', 'both'].includes(picked) ? picked : 'acolyte';
        state.settings.roleChosen = true;
        state.settings.settingsUpdatedAt = Date.now();
        saveState();
        applyRoleLayout();
        renderAll();
        if (state.settings.role === 'pastor') {
          switchView('flock');
        }
        const pickStep = document.getElementById('role-onboarding-pick-step');
        const tourStep = document.getElementById('role-onboarding-tour-step');
        const heading = document.getElementById('role-onboarding-title');
        if (pickStep && tourStep) {
          pickStep.hidden = true;
          tourStep.hidden = false;
          if (heading) heading.textContent = "You're all set";
        } else {
          document.getElementById('role-onboarding-modal').hidden = true;
        }
      });
    });

    document.getElementById('btn-onboarding-start-tour')?.addEventListener('click', () => {
      document.getElementById('role-onboarding-modal').hidden = true;
      guideController.open('tour');
    });
    document.getElementById('btn-onboarding-skip-tour')?.addEventListener('click', () => {
      document.getElementById('role-onboarding-modal').hidden = true;
    });

    // Settings Role switcher (guarded unlock for Acolytes)
    document.getElementById('select-role')?.addEventListener('change', (e) => {
      const nextRole = e.target.value;
      state.settings.role = ['acolyte', 'pastor', 'both'].includes(nextRole) ? nextRole : 'acolyte';
      state.settings.roleChosen = true;
      state.settings.settingsUpdatedAt = Date.now();
      saveState();
      applyRoleLayout();
      renderAll();
      showToast(`Role switched to ${state.settings.role === 'both' ? 'Disciple' : state.settings.role === 'pastor' ? 'Pastor' : 'Acolyte'}.`);
    });

    async function submitRoleUpgradeRequest(targetRole, pastorLink) {
      const targetLabel = targetRole === 'pastor' ? 'Pastor' : 'Disciple';
      const pastorName = pastorLink?.pastorAlias || 'your Pastor';
      state.settings.roleRequest = {
        targetRole,
        pastorChannelId: pastorLink?.channelId || null,
        pastorAlias: pastorName,
        requestedAt: Date.now(),
        status: 'pending'
      };
      saveState();
      syncSettingsUI();
      if (pastorLink) {
        await syncPastorChannel(pastorLink);
        saveState();
      } else {
        await syncAllPastorChannels(false);
      }
      showToast(`Request for ${targetLabel} role sent to ${pastorName}.`);
    }

    function openRoleRequestPastorModal(targetRole) {
      const modal = document.getElementById('role-request-pastor-modal');
      const heading = document.getElementById('role-request-pastor-heading');
      const desc = document.getElementById('role-request-pastor-desc');
      const list = document.getElementById('role-request-pastor-list');
      if (!modal || !list) return;
      const targetLabel = targetRole === 'pastor' ? 'Pastor' : 'Disciple';
      if (heading) heading.textContent = `Request ${targetLabel} Role`;
      if (desc) desc.textContent = `Choose which Pastor to ask for approval to become a ${targetLabel}:`;
      list.innerHTML = '';
      (state.pastorLinks || []).forEach((p) => {
        const row = document.createElement('div');
        row.className = 'send-acolyte-row';
        row.innerHTML = `
          <div>
            <strong>${escapeHtml(p.pastorAlias || 'Pastor')}</strong>
            <span class="pastor-link-meta">Your alias: ${escapeHtml(p.myAlias || 'Acolyte')}</span>
          </div>
          <button class="primary-btn btn-sm" type="button">Ask</button>
        `;
        row.querySelector('button').addEventListener('click', async () => {
          modal.hidden = true;
          await submitRoleUpgradeRequest(targetRole, p);
        });
        list.appendChild(row);
      });
      modal.hidden = false;
    }

    document.getElementById('btn-close-role-request-pastor')?.addEventListener('click', () => {
      document.getElementById('role-request-pastor-modal').hidden = true;
    });
    document.getElementById('role-request-pastor-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'role-request-pastor-modal') e.target.hidden = true;
    });

    document.getElementById('btn-unlock-pastor-role')?.addEventListener('click', async () => {
      const role = getAppRole();
      const pastors = state.pastorLinks || [];
      const hasLinkedPastor = pastors.length > 0;
      if (hasLinkedPastor) {
        const targetRole = role === 'both' ? 'pastor' : 'both';
        const targetLabel = targetRole === 'pastor' ? 'Pastor' : 'Disciple';
        const isPending = state.settings.roleRequest?.status === 'pending';
        if (isPending) {
          state.settings.roleRequest = null;
          saveState();
          syncSettingsUI();
          syncAllPastorChannels(false);
          showToast(`${targetLabel} role request cancelled.`);
          return;
        }
        if (pastors.length > 1) {
          openRoleRequestPastorModal(targetRole);
          return;
        }
        const onlyPastor = pastors[0];
        const pastorName = onlyPastor?.pastorAlias || 'your current Pastor';
        if (confirm(`Send a request to ${pastorName} to approve upgrading to ${targetLabel}?`)) {
          await submitRoleUpgradeRequest(targetRole, onlyPastor);
        }
        return;
      }
      if (confirm('Disciple and Pastor roles are meant for those overseeing a Flock. Are you authorized to unlock them?')) {
        state.settings.role = 'both';
        state.settings.roleChosen = true;
        state.settings.settingsUpdatedAt = Date.now();
        saveState();
        applyRoleLayout();
        renderAll();
        showToast('Disciple & Pastor roles unlocked in Settings.');
      }
    });

    // Full-page Flock & Pastor Confessions controls
    document.getElementById('btn-refresh-flock-page')?.addEventListener('click', () => refreshFlockStatuses());
    document.getElementById('btn-refresh-pastor-confs')?.addEventListener('click', () => {
      refreshFlockStatuses();
      if (state.myFlockRoom) refreshFlockBoard(state.myFlockRoom, state.myFlockRoom.pastorToken);
    });
    document.getElementById('btn-message-flock-page')?.addEventListener('click', openFlockAnnounceModal);
    document.getElementById('btn-message-flock-confs')?.addEventListener('click', openFlockAnnounceModal);
    document.getElementById('flock-announce-form')?.addEventListener('submit', submitFlockAnnounce);
    document.getElementById('btn-close-flock-announce')?.addEventListener('click', () => {
      document.getElementById('flock-announce-modal').hidden = true;
    });
    document.getElementById('btn-cancel-flock-announce')?.addEventListener('click', () => {
      document.getElementById('flock-announce-modal').hidden = true;
    });
    document.getElementById('flock-announce-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'flock-announce-modal') e.target.hidden = true;
    });
    document.querySelectorAll('[data-pconf-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentPastorConfSubtab = btn.dataset.pconfSubtab === 'board' ? 'board' : 'private';
        renderPastorConfessions();
      });
    });
    document.getElementById('btn-refresh-flock-board')?.addEventListener('click', () => {
      const boards = getAvailableFlockBoards();
      const active = boards.find((b) => b.key === activeFlockBoardKey) || boards[0];
      if (active) refreshFlockBoard(active.room, active.token);
    });
    document.querySelectorAll('#pastor-conf-filter .filter-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        pastorConfFilter = pill.dataset.pconfFilter;
        renderPastorConfessions();
      });
    });

    // Send Saved Prayer/Verse to Acolyte modal
    document.getElementById('btn-close-send-acolyte')?.addEventListener('click', () => {
      document.getElementById('send-to-acolyte-modal').hidden = true;
    });
    document.getElementById('send-to-acolyte-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'send-to-acolyte-modal') e.target.hidden = true;
    });

    document.getElementById('input-user-name').addEventListener('input', (e) => {
      state.settings.userName = e.target.value.slice(0, 40);
      state.settings.settingsUpdatedAt = Date.now();
      saveState();
      renderToday();
      renderFlockPage();
    });
    document.getElementById('select-usage-goal').addEventListener('change', (e) => {
      const mins = Math.max(1, parseInt(e.target.value, 10) || 5);
      state.settings.usageGoalMinutes = mins;
      state.settings.settingsUpdatedAt = Date.now();
      saveState();
      updateCalendarGoalDot();
      const calModal = document.getElementById('calendar-modal');
      if (calModal && !calModal.hidden) renderUsageCalendar();
      schedulePastorSync();
      showToast(`Daily Calendar goal set to ${mins} minutes.`);
    });

    document.getElementById('btn-settings-haptics')?.addEventListener('click', () => {
      state.settings.haptics = state.settings.haptics === false;
      state.settings.settingsUpdatedAt = Date.now();
      saveState();
      syncSettingsUI();
      showToast(state.settings.haptics ? 'Service haptics ON' : 'Service haptics OFF');
    });

    document.getElementById('select-theme').addEventListener('change', (e) => {
      state.settings.theme = e.target.value;
      state.settings.settingsUpdatedAt = Date.now();
      saveState();
      applyAppearance();
    });
    document.getElementById('select-font-size').addEventListener('change', (e) => {
      state.settings.fontSize = e.target.value;
      state.settings.settingsUpdatedAt = Date.now();
      saveState();
      applyAppearance();
    });
    document.getElementById('select-rotation').addEventListener('change', (e) => {
      state.settings.rotation = e.target.value;
      state.settings.settingsUpdatedAt = Date.now();
      todayOffset = 0;
      saveState();
      renderToday();
    });

    // Reminders settings
    document.getElementById('input-prayer-time').addEventListener('change', (e) => {
      state.settings.prayerReminderTime = e.target.value || '08:00';
      saveState();
    });
    document.getElementById('select-confession-cadence').addEventListener('change', (e) => {
      state.settings.confessionCadence = e.target.value;
      saveState();
      syncSettingsUI();
      renderBanners();
    });
    document.getElementById('select-confession-day').addEventListener('change', (e) => {
      state.settings.confessionDay = e.target.value;
      saveState();
    });
    document.getElementById('input-confession-time').addEventListener('change', (e) => {
      state.settings.confessionReminderTime = e.target.value || '21:00';
      saveState();
    });
    document.getElementById('btn-export-prayer-ics').addEventListener('click', exportPrayerReminderIcs);
    document.getElementById('btn-export-confession-ics').addEventListener('click', exportConfessionReminderIcs);
    document.getElementById('btn-enable-notifs').addEventListener('click', enableBrowserNotifications);

    // PIN settings & keypad
    document.getElementById('btn-set-pin').addEventListener('click', () => openPinOverlay('set-first'));
    document.getElementById('btn-remove-pin').addEventListener('click', () => {
      if (confirm('Remove 4-digit PIN lock?')) {
        state.settings.pinHash = null;
        sessionUnlocked = true;
        saveState();
        applyAppearance();
        syncSettingsUI();
        showToast('PIN lock removed.');
      }
    });

    document.querySelectorAll('#pin-keypad .pin-key[data-digit]').forEach((btn) => {
      btn.addEventListener('click', () => handlePinDigit(btn.dataset.digit));
    });
    document.getElementById('btn-pin-backspace').addEventListener('click', () => {
      pinBuffer = pinBuffer.slice(0, -1);
      updatePinDots();
    });
    document.getElementById('btn-pin-cancel').addEventListener('click', closePinOverlay);
    function performFullLocalReset() {
      isResettingData = true;
      clearTimeout(saveTimer);
      clearTimeout(pastorSyncTimer);
      unsavedUsageSec = 0;
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      localStorage.removeItem('devote_device_sync_v1');
      localStorage.removeItem('devote_account_v1');
      localStorage.removeItem('devote_ignored_sync_ids');
      localStorage.removeItem('devote_flock_voter_v1');
      window.location.replace(getCleanAppUrl());
    }

    document.getElementById('btn-pin-forgot').addEventListener('click', () => {
      if (confirm('Forgot PIN? This will permanently reset all local prayers, confessions, reflections, streaks, and PIN on this device.')) {
        performFullLocalReset();
      }
    });

    // Read-only Acolyte History Calendar controls & copy/save prevention
    const historyModalEl = document.getElementById('flock-history-modal');
    document.getElementById('btn-close-flock-history')?.addEventListener('click', closeFlockHistoryModal);
    historyModalEl?.addEventListener('click', (e) => {
      if (e.target.id === 'flock-history-modal') closeFlockHistoryModal();
    });
    document.getElementById('btn-flock-cal-prev')?.addEventListener('click', () => {
      flockCalMonth -= 1;
      if (flockCalMonth < 0) { flockCalMonth = 11; flockCalYear -= 1; }
      renderFlockHistoryCalendar();
    });
    document.getElementById('btn-flock-cal-next')?.addEventListener('click', () => {
      const now = new Date();
      if (flockCalYear === now.getFullYear() && flockCalMonth === now.getMonth()) return;
      flockCalMonth += 1;
      if (flockCalMonth > 11) { flockCalMonth = 0; flockCalYear += 1; }
      renderFlockHistoryCalendar();
    });
    document.getElementById('btn-flock-cal-today')?.addEventListener('click', () => {
      const now = new Date();
      flockCalYear = now.getFullYear();
      flockCalMonth = now.getMonth();
      flockCalSelectedKey = getTodayKey(now);
      renderFlockHistoryCalendar();
    });
    ['copy', 'cut', 'contextmenu', 'dragstart'].forEach((evtName) => {
      historyModalEl?.addEventListener(evtName, (e) => {
        e.preventDefault();
      });
    });

    // Direct @username Connection Requests (v4.0)
    document.getElementById('btn-send-pastor-req')?.addEventListener('click', async () => {
      const input = document.getElementById('input-add-pastor-username');
      const btn = document.getElementById('btn-send-pastor-req');
      const target = (input?.value || '').trim().replace(/^@+/, '');
      if (!target) {
        showToast('Enter a @username first.');
        return;
      }
      const sess = accountCtrl?.getSession();
      if (!sess) return;
      btn.disabled = true;
      btn.textContent = 'Sending...';
      try {
        const channelKey = generateChannelKeyB64();
        const res = await accountCtrl.sendLinkRequest(target, 'pastor', channelKey);
        if (!res.ok) {
          showToast(res.error || 'Could not send request.');
          return;
        }
        if (!Array.isArray(state.pastorLinks)) state.pastorLinks = [];
        if (!state.pastorLinks.some((p) => p.channelId === res.channelId)) {
          state.pastorLinks.push({
            channelId: res.channelId,
            key: channelKey,
            ownerToken: res.myToken,
            myAlias: sess.username,
            pastorAlias: res.toDisplay || target,
            verifiedAccount: true,
            shareReflections: false,
            linkedAt: Date.now(),
            lastSyncedAt: null
          });
        }
        saveState();
        pushCloudSyncNow();
        syncAllPastorChannels(false);
        renderPastorLinks();
        if (input) input.value = '';
        document.getElementById('pastor-invite-create').hidden = true;
        showToast(`Request sent to @${res.toDisplay || target}.`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Send Request';
      }
    });

    document.getElementById('btn-send-acolyte-req')?.addEventListener('click', async () => {
      const input = document.getElementById('input-add-acolyte-username');
      const btn = document.getElementById('btn-send-acolyte-req');
      const target = (input?.value || '').trim().replace(/^@+/, '');
      if (!target) {
        showToast('Enter a @username first.');
        return;
      }
      const sess = accountCtrl?.getSession();
      if (!sess) return;
      btn.disabled = true;
      btn.textContent = 'Sending...';
      try {
        const channelKey = generateChannelKeyB64();
        const res = await accountCtrl.sendLinkRequest(target, 'acolyte', channelKey);
        if (!res.ok) {
          showToast(res.error || 'Could not send request.');
          return;
        }
        if (!Array.isArray(state.flockLinks)) state.flockLinks = [];
        if (!state.flockLinks.some((f) => f.channelId === res.channelId)) {
          state.flockLinks.push({
            channelId: res.channelId,
            key: channelKey,
            pastorToken: res.myToken,
            acolyteAlias: res.toDisplay || target,
            myPastorName: sess.username,
            verifiedAccount: true,
            linkedAt: Date.now()
          });
        }
        saveState();
        pushCloudSyncNow();
        syncPastorFlockRoomToAllAcolytes(SHARE_API_URL, state, saveState).catch(() => {});
        renderFlockList();
        renderFlockPage();
        if (input) input.value = '';
        closeCreateAcolyteInviteModal();
        showToast(`Flock invite sent to @${res.toDisplay || target}.`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Send Request';
      }
    });

    // Account (Optional Zero-Knowledge Username & Password)
    document.getElementById('btn-onboarding-signin')?.addEventListener('click', () => openAuthModal('login'));
    document.getElementById('btn-open-register')?.addEventListener('click', () => openAuthModal('register'));
    document.getElementById('btn-open-login')?.addEventListener('click', () => openAuthModal('login'));
    document.getElementById('btn-account-sync-now')?.addEventListener('click', () => {
      accountCtrl?.pullVault(true);
      pollIncomingLinkRequests();
    });
    document.getElementById('btn-account-recovery')?.addEventListener('click', () => {
      const sess = accountCtrl?.getSession();
      if (!sess) return;
      showRecoveryBackupView(sess.recoveryCode || '', sess.username);
    });
    document.getElementById('btn-account-security')?.addEventListener('click', openAccountSecurityModal);
    document.getElementById('btn-account-logout')?.addEventListener('click', () => {
      if (confirm('Sign out of your Devote account on this device? Your local data stays safe here.')) {
        accountCtrl?.logout();
        state.settings.accountPromptDismissed = true;
        saveState({ skipDeviceSync: true });
        incomingLinkRequests = [];
        updatePastorInboxBadge();
        renderIncomingLinkRequests();
        syncSettingsUI();
      }
    });

    // Auth Modal Controls
    document.getElementById('btn-close-auth')?.addEventListener('click', closeAuthModal);
    document.getElementById('btn-auth-continue-guest')?.addEventListener('click', closeAuthModal);
    document.getElementById('auth-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'auth-modal') closeAuthModal();
    });
    document.querySelectorAll('[data-auth-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchAuthTab(btn.dataset.authTab));
    });
    document.getElementById('btn-open-recover')?.addEventListener('click', () => {
      const loginUser = document.getElementById('input-login-username')?.value.trim() || '';
      const recUser = document.getElementById('input-rec-username');
      if (loginUser && recUser && !recUser.value) recUser.value = loginUser;
      switchAuthTab('recover');
    });
    document.getElementById('btn-back-to-login')?.addEventListener('click', () => switchAuthTab('login'));

    // Live username availability check on Create Account
    let regCheckTimer = null;
    document.getElementById('input-reg-username')?.addEventListener('input', (e) => {
      const statusEl = document.getElementById('reg-username-status');
      const val = e.target.value.trim().replace(/^@+/, '');
      clearTimeout(regCheckTimer);
      if (!statusEl) return;
      if (!val) {
        statusEl.textContent = '';
        return;
      }
      if (!/^[A-Za-z0-9_-]{3,24}$/.test(val)) {
        statusEl.textContent = 'Use 3–24 letters, numbers, _ or -.';
        statusEl.style.color = 'var(--danger)';
        return;
      }
      statusEl.textContent = 'Checking...';
      statusEl.style.color = 'var(--ink-muted)';
      regCheckTimer = setTimeout(async () => {
        const res = await accountCtrl?.checkUsername(val);
        if (!res) return;
        if (res.error) {
          statusEl.textContent = res.error;
          statusEl.style.color = 'var(--danger)';
        } else if (res.available) {
          statusEl.textContent = `@${val} is available.`;
          statusEl.style.color = 'var(--done)';
        } else {
          statusEl.textContent = `@${val} is already taken.`;
          statusEl.style.color = 'var(--danger)';
        }
      }, 350);
    });

    // Sign In Submit
    document.getElementById('auth-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('auth-login-error');
      const btn = document.getElementById('btn-submit-login');
      const username = document.getElementById('input-login-username').value.trim();
      const password = document.getElementById('input-login-password').value;
      if (errEl) errEl.hidden = true;
      btn.disabled = true;
      btn.textContent = 'Signing in...';
      try {
        const res = await accountCtrl.login({ username, password });
        if (!res.ok) {
          if (errEl) { errEl.textContent = res.error || 'Sign in failed.'; errEl.hidden = false; }
          return;
        }
        document.getElementById('input-login-password').value = '';
        document.getElementById('role-onboarding-modal').hidden = true;
        closeAuthModal();
        syncSettingsUI();
        syncAllPastorChannels(false);
        pollIncomingLinkRequests();
        showToast(`Signed in as @${res.username}.`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sign In';
      }
    });

    // Create Account Submit
    document.getElementById('auth-register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('auth-reg-error');
      const btn = document.getElementById('btn-submit-register');
      const username = document.getElementById('input-reg-username').value.trim();
      const password = document.getElementById('input-reg-password').value;
      const secQuestion = document.getElementById('input-reg-sec-q').value.trim();
      const secAnswer = document.getElementById('input-reg-sec-a').value.trim();
      if (errEl) errEl.hidden = true;
      btn.disabled = true;
      btn.textContent = 'Creating...';
      try {
        // If user had legacy QR Device Sync active, pull its latest changes first so nothing is missed when migrating into the new Account vault
        if (deviceSync?.isEnabled()) {
          await deviceSync.pullAndMerge(false).catch(() => {});
        }
        const res = await accountCtrl.register({ username, password, secQuestion, secAnswer });
        if (!res.ok) {
          if (errEl) { errEl.textContent = res.error || 'Could not create account.'; errEl.hidden = false; }
          return;
        }
        document.getElementById('input-reg-password').value = '';
        document.getElementById('input-reg-sec-a').value = '';
        document.getElementById('role-onboarding-modal').hidden = true;
        syncSettingsUI();
        syncAllPastorChannels(false);
        showRecoveryBackupView(res.recoveryCode, res.username);
        showToast(`Account @${res.username} created — your existing sanctuary is synced.`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Create Account';
      }
    });

    // Recover Password Lookup & Submit
    const syncRecoverMethodUI = () => {
      const method = document.getElementById('select-rec-method')?.value || 'code';
      const qDisplay = document.getElementById('rec-question-display');
      const label = document.getElementById('label-rec-secret');
      const input = document.getElementById('input-rec-secret');
      if (method === 'question') {
        if (qDisplay && recoverLookupInfo?.secQuestion) {
          qDisplay.textContent = `Question: ${recoverLookupInfo.secQuestion}`;
          qDisplay.hidden = false;
        }
        if (label) label.textContent = 'Security Answer';
        if (input) input.placeholder = 'Your answer';
      } else {
        if (qDisplay) qDisplay.hidden = true;
        if (label) label.textContent = 'Recovery Code';
        if (input) input.placeholder = 'DEVOTE-XXXX-XXXX-XXXX';
      }
    };
    document.getElementById('select-rec-method')?.addEventListener('change', syncRecoverMethodUI);

    document.getElementById('btn-rec-lookup')?.addEventListener('click', async () => {
      const username = document.getElementById('input-rec-username').value.trim().replace(/^@+/, '');
      const errEl = document.getElementById('auth-rec-error');
      const optQ = document.getElementById('opt-rec-question');
      if (errEl) errEl.hidden = true;
      if (!username) return;
      const info = await accountCtrl.checkUsername(username);
      if (info.error) {
        if (errEl) { errEl.textContent = info.error; errEl.hidden = false; }
        return;
      }
      if (info.available) {
        if (errEl) { errEl.textContent = 'No account found with that username.'; errEl.hidden = false; }
        return;
      }
      recoverLookupInfo = info;
      if (optQ) optQ.hidden = !info.hasSecQuestion;
      if (info.hasSecQuestion) {
        document.getElementById('select-rec-method').value = 'question';
      } else {
        document.getElementById('select-rec-method').value = 'code';
      }
      syncRecoverMethodUI();
      showToast(info.hasSecQuestion ? 'Account found. Choose Recovery Code or Security Question.' : 'Account found. Enter your Recovery Code.');
    });

    document.getElementById('auth-recover-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('auth-rec-error');
      const btn = document.getElementById('btn-submit-recover');
      const username = document.getElementById('input-rec-username').value.trim();
      const method = document.getElementById('select-rec-method').value;
      const secret = document.getElementById('input-rec-secret').value.trim();
      const newPassword = document.getElementById('input-rec-new-pw').value;
      if (errEl) errEl.hidden = true;
      btn.disabled = true;
      btn.textContent = 'Resetting...';
      try {
        const res = await accountCtrl.recoverPassword({ username, method, secret, newPassword });
        if (!res.ok) {
          if (errEl) { errEl.textContent = res.error || 'Could not reset password.'; errEl.hidden = false; }
          return;
        }
        document.getElementById('input-rec-secret').value = '';
        document.getElementById('input-rec-new-pw').value = '';
        document.getElementById('role-onboarding-modal').hidden = true;
        syncSettingsUI();
        syncAllPastorChannels(false);
        pollIncomingLinkRequests();
        showRecoveryBackupView(res.recoveryCode, res.username);
        showToast(`Password reset for @${res.username}. Save your new Recovery Code.`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Reset Password & Sign In';
      }
    });

    // Recovery Backup View buttons
    document.getElementById('btn-copy-recovery-code')?.addEventListener('click', async () => {
      if (!lastShownRecoveryCode) return;
      try {
        await navigator.clipboard.writeText(lastShownRecoveryCode);
        showToast('Recovery Code copied.');
      } catch {
        prompt('Copy Recovery Code:', lastShownRecoveryCode);
      }
    });
    document.getElementById('btn-download-recovery-file')?.addEventListener('click', () => {
      if (!lastShownRecoveryCode) return;
      const view = document.getElementById('auth-recovery-view');
      const uname = view?.dataset.username || accountCtrl?.getSession()?.username || 'user';
      const content = [
        'DEVOTE ACCOUNT RECOVERY BACKUP',
        '==============================',
        `Username: @${uname}`,
        `Recovery Code: ${lastShownRecoveryCode}`,
        `Saved: ${new Date().toISOString()}`,
        '',
        'Keep this file private. Anyone with your username and this Recovery Code can reset your password and unlock your encrypted Devote vault.'
      ].join('\n');
      downloadFile(`devote-recovery-${uname}.txt`, content, 'text/plain;charset=utf-8');
      showToast('Recovery backup file downloaded.');
    });
    document.getElementById('btn-done-recovery-view')?.addEventListener('click', closeAuthModal);

    // Account Security Update Modal (from signed-in device)
    document.getElementById('btn-close-account-security')?.addEventListener('click', closeAccountSecurityModal);
    document.getElementById('btn-cancel-account-security')?.addEventListener('click', closeAccountSecurityModal);
    document.getElementById('account-security-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'account-security-modal') closeAccountSecurityModal();
    });
    document.getElementById('account-security-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('account-sec-error');
      const btn = document.getElementById('btn-submit-account-security');
      const newPassword = document.getElementById('input-sec-new-pw').value;
      const secQuestion = document.getElementById('input-sec-update-q').value.trim();
      const secAnswer = document.getElementById('input-sec-update-a').value.trim();
      if (errEl) errEl.hidden = true;
      btn.disabled = true;
      btn.textContent = 'Saving...';
      try {
        const res = await accountCtrl.updateCredentialsFromSignedInDevice({ newPassword, secQuestion, secAnswer });
        if (!res.ok) {
          if (errEl) { errEl.textContent = res.error || 'Could not update.'; errEl.hidden = false; }
          return;
        }
        closeAccountSecurityModal();
        if (newPassword && res.recoveryCode) {
          showRecoveryBackupView(res.recoveryCode, accountCtrl?.getSession()?.username);
          showToast('Password updated. Save your fresh Recovery Code.');
        } else {
          showToast('Recovery settings updated.');
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Save Changes';
      }
    });

    // Device Sync (Phone <-> Laptop)
    document.getElementById('btn-enable-sync')?.addEventListener('click', () => {
      deviceSync?.enableNewVault();
    });
    document.getElementById('btn-link-sync-key')?.addEventListener('click', async () => {
      const input = document.getElementById('input-sync-key');
      const val = input?.value.trim() || '';
      if (!val) return;
      const ok = await deviceSync?.linkWithKey(val);
      if (ok && input) input.value = '';
    });
    document.getElementById('btn-device-sync-now')?.addEventListener('click', () => {
      deviceSync?.pullAndMerge(true);
    });
    document.getElementById('btn-show-sync-qr')?.addEventListener('click', () => {
      const panel = document.getElementById('sync-qr-panel');
      const canvas = document.getElementById('sync-qr-canvas');
      const btn = document.getElementById('btn-show-sync-qr');
      const url = deviceSync?.getSyncLinkUrl();
      if (!panel || !canvas || !url) return;
      if (panel.hidden) {
        try {
          renderQrToCanvas(canvas, url, { size: 240, quietZone: 4 });
          panel.hidden = false;
          if (btn) btn.textContent = 'Hide QR Code';
        } catch {
          showToast('Could not render QR code.');
        }
      } else {
        panel.hidden = true;
        if (btn) btn.textContent = 'Show QR Code';
      }
    });
    document.getElementById('btn-copy-sync-link')?.addEventListener('click', async () => {
      const url = deviceSync?.getSyncLinkUrl();
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        showToast('Sync Link copied. Open it on your other device.');
      } catch {
        prompt('Copy Sync Link:', url);
      }
    });
    document.getElementById('btn-copy-sync-key')?.addEventListener('click', async () => {
      const keyStr = deviceSync?.getSyncKeyString();
      if (!keyStr) return;
      try {
        await navigator.clipboard.writeText(keyStr);
        showToast('Sync Key copied. Paste it in Settings on your other device.');
      } catch {
        prompt('Copy Sync Key:', keyStr);
      }
    });
    document.getElementById('btn-disable-sync')?.addEventListener('click', () => {
      if (confirm('Disable Device Sync? Your local data stays safe on this device.')) {
        deviceSync?.disableAndWipe();
      }
    });

    // Backup export / import / reset
    document.getElementById('btn-export').addEventListener('click', exportBackup);
    document.getElementById('input-import').addEventListener('change', (e) => {
      importBackup(e.target.files?.[0]);
      e.target.value = '';
    });
    document.getElementById('btn-reset-data').addEventListener('click', () => {
      if (confirm('Reset all local data on this device? This clears custom prayers, verses, confessions, reflections, streaks, sync credentials, and PIN.')) {
        performFullLocalReset();
      }
    });

    // Keyboard shortcuts (Escape + PIN keypad typing)
    document.addEventListener('keydown', (e) => {
      const pinOverlay = document.getElementById('pin-overlay');
      if (!pinOverlay.hidden) {
        if (/^[0-9]$/.test(e.key)) {
          handlePinDigit(e.key);
        } else if (e.key === 'Backspace') {
          pinBuffer = pinBuffer.slice(0, -1);
          updatePinDots();
        } else if (e.key === 'Escape' && pinMode !== 'unlock') {
          closePinOverlay();
        }
        return;
      }

      if (e.key === 'Escape') {
        closeAllCardMoreMenus();
        if (!document.getElementById('flock-history-modal').hidden) {
          closeFlockHistoryModal();
        } else if (!document.getElementById('account-security-modal').hidden) {
          closeAccountSecurityModal();
        } else if (!document.getElementById('auth-modal').hidden) {
          closeAuthModal();
        } else if (!document.getElementById('card-save-modal').hidden) {
          closeCardSaveModal();
        } else if (!document.getElementById('ritual-overlay').hidden) {
          document.getElementById('btn-ritual-exit')?.click();
        } else if (!quietOverlay.hidden) {
          quietOverlay.hidden = true;
          document.body.style.overflow = '';
        } else if (!document.getElementById('prayer-modal').hidden) {
          document.getElementById('prayer-modal').hidden = true;
        } else if (!document.getElementById('affirmation-modal').hidden) {
          document.getElementById('affirmation-modal').hidden = true;
        } else if (!document.getElementById('confession-modal').hidden) {
          document.getElementById('confession-modal').hidden = true;
        } else if (!document.getElementById('shared-preview-modal').hidden) {
          dismissSharedPrayer();
        } else if (!document.getElementById('confession-review-modal').hidden) {
          closeConfessionReviewModal();
        } else if (!document.getElementById('penance-received-modal').hidden) {
          closePenanceReceivedModal();
        } else if (!document.getElementById('flock-announce-modal').hidden) {
          document.getElementById('flock-announce-modal').hidden = true;
        } else if (!document.getElementById('role-request-pastor-modal').hidden) {
          document.getElementById('role-request-pastor-modal').hidden = true;
        } else if (!document.getElementById('send-to-acolyte-modal').hidden) {
          document.getElementById('send-to-acolyte-modal').hidden = true;
        } else if (!document.getElementById('assign-acolyte-modal').hidden) {
          document.getElementById('assign-acolyte-modal').hidden = true;
        } else if (!document.getElementById('create-acolyte-invite-modal').hidden) {
          closeCreateAcolyteInviteModal();
        } else if (!document.getElementById('acolyte-invite-modal').hidden) {
          closeAcolyteInviteModal();
        } else if (!document.getElementById('pastor-invite-modal').hidden) {
          closePastorInviteModal();
        } else if (!document.getElementById('pastor-modal').hidden) {
          closePastorModal();
        } else if (!document.getElementById('guide-modal').hidden) {
          document.getElementById('guide-modal').hidden = true;
        } else if (!document.getElementById('calendar-modal').hidden) {
          document.getElementById('calendar-modal').hidden = true;
        } else if (!settingsModal.hidden) {
          settingsModal.hidden = true;
        }
      }
    });

    window.addEventListener('hashchange', () => {
      checkIncomingSharedPrayer();
      renderBanners();
    });

    // Keep multiple open tabs in sync so one tab never clobbers another tab's changes
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY && e.newValue && !isResettingData) {
        state = loadAndSyncState();
        renderAll();
      }
    });
  }

  // --- Init ---
  deviceSync = createDeviceSyncController({
    apiUrl: SHARE_API_URL,
    getState: () => state,
    applyMergedState: (merged) => {
      state = merged;
      state.settings.theme = normalizeTheme(state.settings.theme);
      suppressSyncPush = true;
      try {
        saveState();
      } finally {
        suppressSyncPush = false;
      }
      renderAll();
    },
    getCleanAppUrl,
    showToast,
    onUIUpdate: syncDeviceSyncUI
  });

  accountCtrl = createAccountController({
    apiUrl: SHARE_API_URL,
    getState: () => state,
    applyMergedState: (merged) => {
      state = merged;
      state.settings.theme = normalizeTheme(state.settings.theme);
      suppressSyncPush = true;
      try {
        saveState();
      } finally {
        suppressSyncPush = false;
      }
      renderAll();
    },
    showToast,
    onAuthChange: syncSettingsUI
  });

  if (accountCtrl.isSignedIn()) {
    const sess = accountCtrl.getSession();
    if (sess?.username && state.settings.userName !== sess.username) {
      state.settings.userName = sess.username;
      saveState({ skipDeviceSync: true });
    }
  }

  checkIncomingSharedPrayer();
  bindEvents();
  renderAll();
  maybeFireLocalNotification();
  pollPastorInboxes();
  if (accountCtrl.isSignedIn()) {
    accountCtrl.pullVault(false);
    pollIncomingLinkRequests();
  } else if (deviceSync.isEnabled() && !(window.location.hash || '').startsWith('#sync=')) {
    deviceSync.pullAndMerge(false);
  }
  lastUsageTick = Date.now();
  setInterval(() => tickActiveUsage(false), 1000);

  if (state.settings.pinHash && !sessionUnlocked) {
    openPinOverlay('unlock');
  } else if (!state.settings.roleChosen && !pendingPastorInvite && !pendingAcolyteInvite) {
    document.getElementById('role-onboarding-modal').hidden = false;
  } else {
    maybePromptAccountOnBoot();
  }

  if ('serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let swReloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || swReloading) return;
      swReloading = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
})();
