/** Signed-in BitSecure learner discovery, public profiles and follow relationships. */
import { auth, db } from '../auth/firebase-client.js';
import {
  addDoc, collection, doc, getDoc, getDocs, getCountFromServer, limit, orderBy, query, runTransaction,
  serverTimestamp, startAt, endAt, updateDoc, where
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js';
import { captureProgressSession, isProgressSessionCurrent } from '../core/storage.js';
import { BADGES } from '../game/store.js';
import { levelFor } from '../game/rules.js';
import { getLeagueSnapshot } from '../game/league-service.js';
import { DC } from '../core/state.js';

const profiles = () => collection(db, 'publicProfiles');
const publicProfileRef = uid => doc(db, 'publicProfiles', uid);
const followingRef = (uid, targetUid) => doc(db, 'users', uid, 'following', targetUid);
const followersRef = (uid, followerUid) => doc(db, 'users', uid, 'followers', followerUid);
const blockedRef = (uid, targetUid) => doc(db, 'users', uid, 'blocked', targetUid);
const notificationsRef = uid => collection(db, 'users', uid, 'notifications');
const activityRef = uid => collection(db, 'users', uid, 'activityEvents');

function safeUid(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function requireSignedIn() {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) throw new Error('Sign in with a verified account to use the BitSecure community.');
  return user;
}

function completedModules(progress) {
  return Object.keys(progress.stats || {})
    .filter(key => key.startsWith('q_') && Number(progress.stats[key]) > 0)
    .map(key => key.slice(2))
    .map(id => DC.mods.find(module => module.id === id))
    .filter(Boolean)
    .map(module => ({ id: module.id, title: module.title }))
    .slice(0, 200);
}

function earnedBadges(progress) {
  return Object.keys(progress.ach || {})
    .filter(key => key.startsWith('g_') && progress.ach[key])
    .map(key => {
      const id = key.slice(2);
      const badge = BADGES[id];
      return badge ? { id, name: badge[0], icon: badge[1] } : null;
    })
    .filter(Boolean)
    .slice(0, 100);
}

function assertCurrentPublication(session) {
  if (!isProgressSessionCurrent(session) || auth.currentUser?.uid !== session.uid) {
    throw new Error('Public profile publication cancelled because the active account session changed.');
  }
}

/** Publish only the explicitly selected social fields; never email, quiz answers or history. */
export async function publishMyPublicProfile() {
  const user = requireSignedIn();
  // Snapshot account-owned state and generation synchronously, before the first await.
  const session = captureProgressSession();
  assertCurrentPublication(session);
  const progress = session.progress;
  const identitySnap = await getDoc(doc(db, 'users', user.uid));
  assertCurrentPublication(session);
  if (!identitySnap.exists()) throw new Error('Your BitSecure username is not set up yet.');
  const identity = identitySnap.data();
  if (!identity.usernameLower) throw new Error('Set a username before using the community.');

  const totalXp = Math.max(0, Number(progress.stats?.xp) || 0);
  const level = levelFor(totalXp);
  let league = null;
  try {
    league = await getLeagueSnapshot();
    assertCurrentPublication(session);
    if (league?.uid && league.uid !== session.uid) throw new Error('League snapshot belongs to another account.');
  } catch (error) {
    assertCurrentPublication(session);
    // League membership is optional; only suppress league-fetch errors for this same session.
    league = null;
  }

  const publicData = {
    uid: user.uid,
    username: String(identity.usernameLower).toLowerCase(),
    usernameLower: String(identity.usernameLower).toLowerCase(),
    fullName: String(identity.fullName || user.displayName || 'BitSecure learner').slice(0, 60),
    xp: totalXp,
    level: level.n,
    levelTitle: level.title,
    achievements: earnedBadges(progress),
    completedModules: completedModules(progress),
    leagueTier: league?.league?.name || league?.tier || '',
    leagueRank: Number(league?.rank) || 0,
    leagueWeekId: league?.weekId || '',
    weeklyXp: Number(league?.weeklyXp) || 0,
    streak: Math.max(0, Number(progress.stats?.streak) || 0),
    updatedAt: serverTimestamp()
  };
  assertCurrentPublication(session);
  await runTransaction(db, async tx => {
    // Firestore may retry this callback; validate the same generation on every attempt.
    assertCurrentPublication(session);
    const ref = publicProfileRef(session.uid);
    const current = await tx.get(ref);
    assertCurrentPublication(session);
    if (current.exists()) {
      const old = current.data();
      const fields = ['uid', 'username', 'fullName', 'xp', 'level', 'levelTitle', 'achievements', 'completedModules', 'leagueTier', 'leagueRank', 'leagueWeekId', 'weeklyXp', 'streak'];
      if (JSON.stringify(fields.map(key => publicData[key])) === JSON.stringify(fields.map(key => old[key]))) return;
    }
    assertCurrentPublication(session);
    tx.set(ref, publicData, { merge: true });
  });
  assertCurrentPublication(session);
  return publicData;
}

export async function searchLearners(value, max = 20) {
  requireSignedIn();
  const username = String(value || '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{1,20}$/.test(username)) return [];
  const result = await getDocs(query(
    profiles(), orderBy('usernameLower'), startAt(username), endAt(username + '\uf8ff'), limit(Math.min(30, Math.max(1, max)))
  ));
  return result.docs.map(item => item.data());
}

export async function getPublicProfile(username) {
  requireSignedIn();
  const results = await searchLearners(username, 30);
  return results.find(profile => profile.username === String(username || '').replace(/^@/, '').toLowerCase()) || null;
}

export async function isFollowing(targetUid) {
  const user = requireSignedIn();
  if (user.uid === targetUid) return false;
  return (await getDoc(followingRef(user.uid, targetUid))).exists();
}

export async function setFollowing(targetUid, shouldFollow) {
  const user = requireSignedIn();
  if (!targetUid || targetUid === user.uid) throw new Error('You cannot follow your own account.');
  const outgoing = followingRef(user.uid, targetUid);
  const incoming = followersRef(targetUid, user.uid);
  await runTransaction(db, async tx => {
    const [outSnap, inSnap] = await Promise.all([tx.get(outgoing), tx.get(incoming)]);
    if (shouldFollow) {
      if (outSnap.exists() && inSnap.exists()) return;
      tx.set(outgoing, { uid: targetUid, followedAt: serverTimestamp() });
      tx.set(incoming, { uid: user.uid, followedAt: serverTimestamp() });
    } else {
      if (!outSnap.exists() && !inSnap.exists()) return;
      tx.delete(outgoing);
      tx.delete(incoming);
    }
  });
  return Boolean(shouldFollow);
}

export async function getRelationshipList(kind) {
  const user = requireSignedIn();
  if (!['followers', 'following'].includes(kind)) throw new Error('Unknown relationship list.');
  const snap = await getDocs(query(collection(db, 'users', user.uid, kind), orderBy('followedAt', 'desc'), limit(100)));
  const records = await Promise.all(snap.docs.map(async item => {
    const uid = kind === 'following' ? item.id : item.id;
    const profileSnap = await getDoc(publicProfileRef(uid));
    return profileSnap.exists() ? profileSnap.data() : null;
  }));
  return records.filter(Boolean);
}

/** Return the latest published learning snapshots for followed learners. */
export async function getFollowingActivity() {
  const profiles = await getRelationshipList('following');
  return profiles
    .filter(profile => profile && profile.uid && profile.updatedAt)
    .sort((a, b) => {
      const time = value => typeof value?.toMillis === 'function' ? value.toMillis() : 0;
      return time(b.updatedAt) - time(a.updatedAt);
    })
    .slice(0, 100);
}

/** Historical activity events visible only to the learner and their followers. */
export async function getFollowingActivity() {
  const following = await getRelationshipList('following');
  const batches = await Promise.all(following.slice(0, 30).map(async profile => {
    const snap = await getDocs(query(activityRef(profile.uid), orderBy('createdAt', 'desc'), limit(10)));
    return snap.docs.map(item => ({ id: item.id, ...item.data(), profile }));
  }));
  return batches.flat().sort((a, b) => {
    const time = value => typeof value?.toMillis === 'function' ? value.toMillis() : 0;
    return time(b.createdAt) - time(a.createdAt);
  }).slice(0, 100);
}

export async function getNotifications(max = 50) {
  const user = requireSignedIn();
  const snap = await getDocs(query(notificationsRef(user.uid), orderBy('createdAt', 'desc'), limit(Math.min(100, Math.max(1, max)))));
  return snap.docs.map(item => ({ id: item.id, ...item.data() }));
}

export async function markNotificationRead(notificationId) {
  const user = requireSignedIn();
  if (!safeUid(notificationId)) throw new Error('Invalid notification.');
  await updateDoc(doc(notificationsRef(user.uid), notificationId), { isRead: true, readAt: serverTimestamp() });
}

export async function getLeaderboard(kind = 'global') {
  requireSignedIn();
  const current = auth.currentUser.uid;
  const own = await getDoc(publicProfileRef(current));
  if (kind === 'batch') {
    const batchId = own.exists() ? own.data().leagueBatchId : '';
    const weekId = own.exists() ? own.data().leagueWeekId : '';
    if (!batchId || !weekId) return { kind, rows: [], message: 'Join a weekly league to see your batch leaderboard.' };
    const snap = await getDocs(query(profiles(), where('leagueWeekId', '==', weekId), where('leagueBatchId', '==', batchId), orderBy('weeklyXp', 'desc'), limit(50)));
    return { kind, rows: snap.docs.map(item => item.data()) };
  }
  const field = kind === 'weekly' ? 'weeklyXp' : 'xp';
  const snap = await getDocs(query(profiles(), orderBy(field, 'desc'), limit(50)));
  return { kind, rows: snap.docs.map(item => item.data()) };
}

export async function getBlockedLearners() {
  const user = requireSignedIn();
  const snap = await getDocs(query(collection(db, 'users', user.uid, 'blocked'), limit(100)));
  const records = await Promise.all(snap.docs.map(async item => {
    const profile = await getDoc(publicProfileRef(item.id));
    return profile.exists() ? profile.data() : { uid: item.id, username: item.id, fullName: 'Unavailable learner' };
  }));
  return records;
}

export async function setBlocked(targetUid, shouldBlock = true) {
  const user = requireSignedIn();
  if (!safeUid(targetUid) || targetUid === user.uid) throw new Error('You cannot block your own account.');
  const outgoing = followingRef(user.uid, targetUid);
  const incoming = followersRef(targetUid, user.uid);
  const reverseFollowing = followingRef(targetUid, user.uid);
  const reverseFollower = followersRef(user.uid, targetUid);
  const block = blockedRef(user.uid, targetUid);
  await runTransaction(db, async tx => {
    const refs = [block, outgoing, incoming, reverseFollowing, reverseFollower];
    const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
    if (shouldBlock) {
      tx.set(block, { uid: targetUid, createdAt: serverTimestamp() });
      if (snaps[1].exists()) tx.delete(outgoing);
      if (snaps[2].exists()) tx.delete(incoming);
      if (snaps[3].exists()) tx.delete(reverseFollowing);
      if (snaps[4].exists()) tx.delete(reverseFollower);
    } else if (snaps[0].exists()) tx.delete(block);
  });
  return Boolean(shouldBlock);
}

export async function reportLearner(targetUid, reason, details = '') {
  const user = requireSignedIn();
  if (!safeUid(targetUid) || targetUid === user.uid) throw new Error('Invalid learner to report.');
  const allowed = ['spam', 'harassment', 'impersonation', 'inappropriate', 'other'];
  if (!allowed.includes(reason)) throw new Error('Choose a valid report reason.');
  await addDoc(collection(db, 'socialReports'), {
    reporterUid: user.uid, targetUid, reason,
    details: String(details || '').trim().slice(0, 500),
    status: 'open', createdAt: serverTimestamp()
  });
}

export async function getFollowCounts(uid) {
  requireSignedIn();
  const [followers, following] = await Promise.all([
    getCountFromServer(collection(db, 'users', uid, 'followers')),
    getCountFromServer(collection(db, 'users', uid, 'following'))
  ]);
  return { followers: followers.data().count, following: following.data().count };
}
