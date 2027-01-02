/**
 * Saved progress, local account caches, and optional Firebase Cloud Firestore sync.
 *
 * The active user's progress is kept in a UID-specific localStorage key for fast/offline access
 * and synchronized to users/{uid}/progress/overview after the cloud copy has been read. The legacy
 * "dcl.v2" key is left untouched for compatibility, but is not automatically imported into an
 * account because it has no UID attached and could belong to a different user on a shared browser.
 */

import { db } from '../auth/firebase-client.js';
import { fresh, mergeProgress, normaliseProgress } from './progress-merge.js';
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
const accountStore = uid => `${STORE}.user.${uid}`;
const cloudDoc = uid => doc(db, 'users', uid, 'progress', 'overview');

export { fresh };

/** The shared live progress binding used by the rest of the application. */
export let P = fresh();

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
        Math.max(localSnapshot?.clientUpdatedAt || 0, cloudTime),
        { respectReset: false }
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
          localSnapshot?.clientUpdatedAt || 0,
          { respectReset: false }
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
 * For signed-in accounts the reset is recorded as a timestamp that wins every later merge.
 */
export function resetProgress() {
  const theme = P.theme;
  P = fresh();
  P.theme = theme;
  // Stamp the reset so that merging with the cloud copy (or another device's cache) discards
  // everything recorded before it instead of restoring it.
  // Guests have nothing to merge with, and their reset must not later wipe an account's data.
  if (activeUid) P.resetAt = Date.now();
  save();
  // Push the reset promptly rather than waiting for the debounce, so other devices see it soon.
  if (activeUid && cloudReady) void flushProgressSync();
}
