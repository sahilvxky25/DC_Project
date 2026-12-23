/**
 * Saved progress, local account caches, and optional Firebase Cloud Firestore sync.
 *
 * The active user's progress is kept in a UID-specific localStorage key for fast/offline access
 * and synchronized to users/{uid}/progress/overview after the cloud copy has been read. The legacy
 * "dcl.v2" key is left untouched for compatibility, but is not automatically imported into an
 * account because it has no UID attached and could belong to a different user on a shared browser.
 */

import { db } from '../auth/firebase-client.js';
import {
  doc,
  getDoc,
  serverTimestamp,
  runTransaction
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js';

/** Legacy/guest localStorage key; kept for schema compatibility. */
export const STORE = 'dcl.v2';

const CLOUD_SCHEMA_VERSION = 1;
const CLOUD_DEBOUNCE_MS = 650;
const MAX_LEARNING_EVENTS = 5000;
const accountStore = uid => `${STORE}.user.${uid}`;
const cloudDoc = uid => doc(db, 'users', uid, 'progress', 'overview');

/**
 * Builds a brand-new, empty progress object.
 * @returns {{visited:Object,flags:Object,ach:Object,runs:Array,stats:Object,notes:Object,tut:Object,theme:string,last:string}}
 */
export const fresh = () => ({
  visited: {},
  flags: {},
  ach: {},
  runs: [],
  stats: { subnetOk: 0, quizBest: 0, quizRuns: 0 },
  notes: {},
  tut: {},
  theme: '',
  last: '',
});

/** The shared live progress binding used by the rest of the application. */
export let P = fresh();

function normaliseProgress(value) {
  const defaults = fresh();
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const result = Object.assign(defaults, source);
  for (const key of ['visited', 'flags', 'ach', 'notes', 'tut']) {
    result[key] = result[key] && typeof result[key] === 'object' && !Array.isArray(result[key])
      ? result[key]
      : {};
  }
  result.runs = Array.isArray(result.runs) ? result.runs : [];
  result.stats = Object.assign(fresh().stats,
    result.stats && typeof result.stats === 'object' ? result.stats : {});
  result.theme = typeof result.theme === 'string' ? result.theme : '';
  result.last = typeof result.last === 'string' ? result.last : '';
  return result;
}

function readSnapshot(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Account keys use an envelope so merge decisions can compare snapshot times.
    if (parsed && parsed.progress && typeof parsed.progress === 'object') {
      return {
        progress: normaliseProgress(parsed.progress),
        clientUpdatedAt: Number(parsed.clientUpdatedAt) || 0,
      };
    }
    // Accept an older raw P object in a UID-specific key, if one exists.
    return { progress: normaliseProgress(parsed), clientUpdatedAt: 0 };
  } catch (error) {
    return null;
  }
}

function persistLocal(progress, uid, clientUpdatedAt = Date.now()) {
  try {
    if (uid) {
      localStorage.setItem(accountStore(uid), JSON.stringify({
        schemaVersion: CLOUD_SCHEMA_VERSION,
        clientUpdatedAt,
        progress,
      }));
    } else {
      localStorage.setItem(STORE, JSON.stringify(progress));
    }
  } catch (error) {
    // The in-memory app must still work when browser storage is blocked or full.
  }
}

function mergeTimestampMaps(localMap, cloudMap) {
  const merged = { ...cloudMap, ...localMap };
  for (const key of Object.keys(merged)) {
    const localValue = localMap?.[key];
    const cloudValue = cloudMap?.[key];
    if (typeof localValue === 'number' && typeof cloudValue === 'number') {
      merged[key] = Math.max(localValue, cloudValue);
    } else if (localValue === undefined) {
      merged[key] = cloudValue;
    } else if (cloudValue === undefined) {
      merged[key] = localValue;
    }
  }
  return merged;
}

/**
 * Merge snapshots conservatively: union visited markers/achievements/flags, preserve the higher
 * numeric stats and best scores, deduplicate run history, and take preference/note fields from the
 * newest snapshot. This avoids losing progress when two devices have been used offline.
 */
function mergeProgress(localValue, cloudValue, localTime = 0, cloudTime = 0) {
  const local = normaliseProgress(localValue);
  const cloud = normaliseProgress(cloudValue);
  const localIsNewer = localTime >= cloudTime;
  const newer = localIsNewer ? local : cloud;
  const older = localIsNewer ? cloud : local;

  const runsByKey = new Map();
  for (const run of [...(cloud.runs || []), ...(local.runs || [])]) {
    if (!run || typeof run !== 'object') continue;
    const key = run.ts != null ? String(run.ts) : JSON.stringify(run);
    runsByKey.set(key, run);
  }
  const runs = [...runsByKey.values()]
    .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))
    .slice(0, 12);

  const stats = { ...cloud.stats, ...local.stats };
  for (const key of new Set([...Object.keys(local.stats), ...Object.keys(cloud.stats)])) {
    const a = local.stats[key];
    const b = cloud.stats[key];
    if (typeof a === 'number' && typeof b === 'number') stats[key] = Math.max(a, b);
    else if (a === undefined) stats[key] = b;
    else if (b === undefined) stats[key] = a;
  }

  const eventById = new Map();
  for (const event of [...(cloud.notes.learningEvents || []), ...(local.notes.learningEvents || [])]) {
    if (event && event.id) eventById.set(event.id, event);
  }
  const learningEvents = [...eventById.values()]
    .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
    .slice(0, MAX_LEARNING_EVENTS);

  return normaliseProgress({
    ...newer,
    visited: mergeTimestampMaps(local.visited, cloud.visited),
    flags: mergeTimestampMaps(local.flags, cloud.flags),
    ach: mergeTimestampMaps(local.ach, cloud.ach),
    runs,
    stats,
    notes: { ...older.notes, ...newer.notes, learningEvents },
    tut: { ...older.tut, ...newer.tut },
    theme: newer.theme,
    last: newer.last || older.last || '',
  });
}

let activeUid = null;
let activationToken = 0;

/**
 * Capture an immutable progress snapshot and its activation generation for account-scoped
 * asynchronous publications. The generation changes on every account/guest activation,
 * including A -> B -> A transitions.
 */
export function captureProgressSession() {
  const token = activationToken;
  const uid = activeUid;
  const progress = typeof structuredClone === 'function'
    ? structuredClone(P)
    : JSON.parse(JSON.stringify(P));
  return Object.freeze({ uid, token, progress });
}

export function isProgressSessionCurrent(session) {
  return Boolean(session && session.uid && activeUid === session.uid && activationToken === session.token);
}

let cloudReady = false;
let syncTimer = null;
let writeQueue = Promise.resolve();

function clearSyncTimer() {
  if (syncTimer !== null) clearTimeout(syncTimer);
  syncTimer = null;
}

function scheduleCloudSync() {
  if (!activeUid || !cloudReady) return;
  clearSyncTimer();
  const uid = activeUid;
  const token = activationToken;
  syncTimer = setTimeout(() => {
    syncTimer = null;
    if (activeUid !== uid || activationToken !== token || !cloudReady) return;
    void flushProgressSync();
  }, CLOUD_DEBOUNCE_MS);
}

/**
 * Persist immediately to the active account's local cache. Cloud writes are debounced so multiple
 * related changes (e.g. a quiz result and its achievement) do not create needless writes.
 */
export const save = () => {
  const updatedAt = Date.now();
  persistLocal(P, activeUid, updatedAt);
  if (activeUid && cloudReady) scheduleCloudSync();
};

/**
 * Read the user's cloud progress before the app is shown, then merge it with their UID-specific
 * local cache. Legacy global progress is deliberately not attached to the first account automatically.
 */
export async function activateProgressForUser(uid) {
  if (!uid) return false;
  // Option A: safely merge the current guest snapshot into this account. The guest key
  // has no UID, so it is consumed only after it has been copied into the signed-in cache.
  const guestSnapshot = readSnapshot(STORE);
  const token = ++activationToken;
  clearSyncTimer();
  activeUid = uid;
  cloudReady = false;

  const localSnapshot = readSnapshot(accountStore(uid));
  P = normaliseProgress(localSnapshot?.progress || fresh());

  try {
    const snapshot = await getDoc(cloudDoc(uid));
    if (token !== activationToken || activeUid !== uid) return false;

    const cloudData = snapshot.exists() ? snapshot.data() : null;
    const cloudProgress = cloudData?.progress
      ? normaliseProgress(cloudData.progress)
      : null;
    const cloudTime = Number(cloudData?.clientUpdatedAt) || 0;

    if (cloudProgress) {
      P = mergeProgress(
        localSnapshot?.progress || fresh(),
        cloudProgress,
        localSnapshot?.clientUpdatedAt || 0,
        cloudTime
      );
    }
    if (guestSnapshot?.progress) {
      P = mergeProgress(
        guestSnapshot.progress,
        P,
        guestSnapshot.clientUpdatedAt,
        Math.max(localSnapshot?.clientUpdatedAt || 0, cloudTime)
      );
    }

    cloudReady = true;
    // Persist the combined account + guest snapshot before removing the unowned guest key.
    save();
    if (guestSnapshot) {
      try { localStorage.removeItem(STORE); } catch (error) {}
    }
    return true;
  } catch (error) {
    // Authentication still works offline. Keep local progress, but don't upload until a cloud read
    // succeeds; this prevents a failed read from overwriting data that already exists in Firestore.
    if (token === activationToken && activeUid === uid) {
      if (guestSnapshot?.progress) {
        P = mergeProgress(
          guestSnapshot.progress,
          P,
          guestSnapshot.clientUpdatedAt,
          localSnapshot?.clientUpdatedAt || 0
        );
      }
      cloudReady = false;
      persistLocal(P, uid);
      if (guestSnapshot) {
        try { localStorage.removeItem(STORE); } catch (storageError) {}
      }
      console.warn('[BitSecure] Cloud progress could not be loaded; using this account’s local cache.', error);
    }
    return false;
  }
}

/**
 * Flush the latest snapshot before sign-out. The queued write always targets the captured UID, and
 * Firestore rules independently enforce that the authenticated user owns the document.
 */
export async function flushProgressSync() {
  const uid = activeUid;
  const token = activationToken;
  if (!uid) return false;

  clearSyncTimer();
  const clientUpdatedAt = Date.now();
  const progress = normaliseProgress(P);
  persistLocal(progress, uid, clientUpdatedAt);
  if (!cloudReady) return false;

  const write = async () => {
    if (activeUid !== uid || activationToken !== token || !cloudReady) return false;
    // Merge against the latest cloud snapshot inside a Firestore transaction. This prevents
    // a device with an older cached snapshot from replacing events uploaded by another device.
    const ref = cloudDoc(uid);
    let mergedProgress = progress;
    let mergedClientTime = clientUpdatedAt;
    await runTransaction(db, async transaction => {
      const latest = await transaction.get(ref);
      const cloudData = latest.exists() ? latest.data() : null;
      const cloudProgress = cloudData?.progress
        ? normaliseProgress(cloudData.progress)
        : fresh();
      const cloudTime = Number(cloudData?.clientUpdatedAt) || 0;
      mergedProgress = mergeProgress(progress, cloudProgress, clientUpdatedAt, cloudTime);
      mergedClientTime = Math.max(clientUpdatedAt, cloudTime);
      transaction.set(ref, {
        schemaVersion: CLOUD_SCHEMA_VERSION,
        clientUpdatedAt: mergedClientTime,
        updatedAt: serverTimestamp(),
        progress: mergedProgress,
      });
    });
    if (activeUid === uid && activationToken === token) {
      const inMemoryEventIds = new Set((P.notes?.learningEvents || []).map(event => event?.id).filter(Boolean));
      const committedEventIds = new Set((mergedProgress.notes?.learningEvents || []).map(event => event?.id).filter(Boolean));
      // Preserve events recorded while the transaction was in flight, then queue another flush.
      P = mergeProgress(P, mergedProgress, Date.now(), mergedClientTime);
      persistLocal(P, uid, Math.max(Date.now(), mergedClientTime));
      const hasUncommittedEvents = [...inMemoryEventIds].some(id => !committedEventIds.has(id));
      if (hasUncommittedEvents) scheduleCloudSync();
    }
    return true;
  };

  const operation = writeQueue.catch(() => false).then(write);
  writeQueue = operation;
  try {
    return await operation;
  } catch (error) {
    console.warn('[BitSecure] Cloud progress could not be saved; it remains in this device’s local cache.', error);
    return false;
  }
}

/**
 * Activate the browser-local guest snapshot. Guests never receive a Firebase UID and never
 * schedule Firestore writes; save() continues to persist to the legacy dcl.v2 key.
 */
export function activateGuestProgress() {
  activationToken++;
  clearSyncTimer();
  activeUid = null;
  cloudReady = false;
  P = normaliseProgress(readSnapshot(STORE)?.progress || fresh());
  return P;
}

/**
 * Clear the active account context on sign-out so another account can never reuse the previous
 * account's in-memory progress. UID-specific local caches remain available to their owner.
 */
export function deactivateProgressUser() {
  activationToken++;
  clearSyncTimer();
  activeUid = null;
  cloudReady = false;
  P = fresh();
}

/**
 * Clears all progress, achievements and notes but keeps the chosen theme, then saves.
 */
export function resetProgress() {
  const theme = P.theme;
  P = fresh();
  P.theme = theme;
  save();
}
