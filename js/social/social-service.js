/** Verified learner discovery, social relationships, activity, notifications and safety. */
import { auth, db } from '../auth/firebase-client.js';
import {
  collection, doc, getDoc, getDocs, getCountFromServer, limit, orderBy, query,
  runTransaction, serverTimestamp, startAt, endAt, setDoc, updateDoc, where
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

function requireSignedIn() {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) throw new Error('Sign in with a verified account to use the BitSecure community.');
  return user;
}
function safeUid(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}
function completedModules(progress) {
  return Object.keys(progress.stats || {})
    .filter(key => key.startsWith('q_') && Number(progress.stats[key]) > 0)
    .map(key => key.slice(2))
    .map(id => DC.mods.find(module => module.id === id))
    .filter(Boolean)
    .map(module => ({ id: module.id, title: module.title })).slice(0, 200);
}
function earnedBadges(progress) {
  return Object.keys(progress.ach || {})
    .filter(key => key.startsWith('g_') && progress.ach[key])
    .map(key => {
      const id = key.slice(2), badge = BADGES[id];
      return badge ? { id, name: badge[0], icon: badge[1] } : null;
    }).filter(Boolean).slice(0, 100);
}
function assertCurrentPublication(session) {
  if (!isProgressSessionCurrent(session) || auth.currentUser?.uid !== session.uid) {
    throw new Error('Public profile publication cancelled because the active account session changed.');
  }
}
function eventRef(uid) { return doc(activityRef(uid)); }

/** Publish an explicit public projection and append immutable events for newly earned milestones. */
export async function publishMyPublicProfile() {
  const user = requireSignedIn();
  const session = captureProgressSession();
  assertCurrentPublication(session);
  const progress = session.progress;
  const identitySnap = await getDoc(doc(db, 'users', user.uid));
  assertCurrentPublication(session);
  if (!identitySnap.exists()) throw new Error('Your BitSecure username is not set up yet.');
  const identity = identitySnap.data();
  if (!identity.usernameLower) throw new Error('Set a username before using the community.');

  const xp = Math.max(0, Number(progress.stats?.xp) || 0);
  const level = levelFor(xp);
  let league = null;
  try {
    league = await getLeagueSnapshot();
    assertCurrentPublication(session);
    if (league?.uid && league.uid !== session.uid) throw new Error('League snapshot belongs to another account.');
  } catch (error) {
    assertCurrentPublication(session);
    league = null;
  }

  const followerSnap = await getDocs(query(collection(db, 'users', session.uid, 'followers'), limit(20)));
  assertCurrentPublication(session);
  const activityDay = Math.floor(Date.now() / 86400000);
  const followerNotifications = followerSnap.docs.map(item => ({
    uid: item.id, ref: doc(notificationsRef(item.id), 'activity_' + session.uid + '_' + activityDay)
  }));
  const publicData = {
    uid: session.uid,
    username: String(identity.usernameLower).toLowerCase(),
    usernameLower: String(identity.usernameLower).toLowerCase(),
    fullName: String(identity.fullName || user.displayName || 'BitSecure learner').slice(0, 60),
    xp, level: level.n, levelTitle: level.title,
    achievements: earnedBadges(progress),
    completedModules: completedModules(progress),
    leagueTier: league?.league?.name || league?.tier || '',
    leagueRank: Number(league?.rank) || 0,
    leagueWeekId: league?.weekId || '',
    weeklyXp: Number(league?.weeklyXp) || 0,
    leagueBatchId: String(league?.batchId || ''),
    streak: Math.max(0, Number(progress.stats?.streak) || 0),
    updatedAt: serverTimestamp()
  };

  const candidates = [
    ...publicData.completedModules.map(item => ({ type: 'module_completed', title: 'Completed a learning module', detail: item.title, key: item.id })),
    ...publicData.achievements.map(item => ({ type: 'badge_earned', title: 'Earned a new badge', detail: item.name, key: item.id }))
  ].slice(0, 25).map(event => ({ ref: eventRef(session.uid), event }));
  const levelEvent = { ref: eventRef(session.uid), event: { type: 'level_up', title: 'Reached a new level', detail: 'Level ' + level.n + ' · ' + level.title } };
  const leagueEvent = { ref: eventRef(session.uid), event: { type: 'league_result', title: 'Weekly league position updated', detail: 'Current rank #' + (Number(publicData.leagueRank) || '—') } };
  const streakEvent = { ref: eventRef(session.uid), event: { type: 'streak_milestone', title: 'Reached a learning streak milestone', detail: publicData.streak + ' consecutive days' } };

  assertCurrentPublication(session);
  await runTransaction(db, async tx => {
    assertCurrentPublication(session);
    const ref = publicProfileRef(session.uid);
    const current = await tx.get(ref);
    assertCurrentPublication(session);
    const noticeSnapshots = await Promise.all(followerNotifications.map(item => tx.get(item.ref)));
    assertCurrentPublication(session);
    if (current.exists()) {
      const old = current.data();
      const fields = ['uid','username','fullName','xp','level','levelTitle','achievements','completedModules','leagueTier','leagueRank','leagueWeekId','weeklyXp','leagueBatchId','streak'];
      if (JSON.stringify(fields.map(key => publicData[key])) === JSON.stringify(fields.map(key => old[key]))) return;

      const oldModules = new Set((old.completedModules || []).map(item => typeof item === 'string' ? item : item.id));
      const oldBadges = new Set((old.achievements || []).map(item => item.id));
      const newEvents = candidates.filter(({ event }) => event.type === 'module_completed'
        ? !oldModules.has(event.key) : !oldBadges.has(event.key));
      if (publicData.level > (Number(old.level) || 1)) newEvents.push(levelEvent);
      if (publicData.leagueWeekId && publicData.leagueWeekId === old.leagueWeekId
        && publicData.leagueRank > 0 && publicData.leagueRank !== Number(old.leagueRank)) newEvents.push(leagueEvent);
      const oldStreak = Number(old.streak) || 0;
      if (publicData.streak >= 7 && Math.floor(publicData.streak / 7) > Math.floor(oldStreak / 7)) newEvents.push(streakEvent);

      const committedEvents = newEvents.slice(0, 25);
      for (const item of committedEvents) {
        tx.set(item.ref, { actorUid: session.uid, type: item.event.type, title: item.event.title,
          detail: item.event.detail, createdAt: serverTimestamp() });
      }
      if (committedEvents.length) {
        for (let index = 0; index < followerNotifications.length; index++) {
          if (noticeSnapshots[index].exists()) continue;
          const follower = followerNotifications[index];
          tx.set(follower.ref, {
            type: 'activity_update', actorUid: session.uid, actorUsername: publicData.username,
            message: 'shared new learning milestones', isRead: false, createdAt: serverTimestamp()
          });
        }
      }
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
  const snap = await getDocs(query(profiles(), orderBy('usernameLower'), startAt(username),
    endAt(username + '\uf8ff'), limit(Math.min(30, Math.max(1, max)))));
  const currentUid = auth.currentUser.uid;
  const visible = await Promise.all(snap.docs.map(async item => {
    if (item.id === currentUid) return item.data();
    const [mine, theirs] = await Promise.all([
      getDoc(blockedRef(currentUid, item.id)), getDoc(blockedRef(item.id, currentUid))
    ]);
    return mine.exists() || theirs.exists() ? null : item.data();
  }));
  return visible.filter(Boolean);
}
export async function getPublicProfile(username) {
  requireSignedIn();
  const result = await searchLearners(username, 30);
  return result.find(profile => profile.username === String(username || '').replace(/^@/, '').toLowerCase()) || null;
}
export async function isFollowing(targetUid) {
  const user = requireSignedIn();
  if (user.uid === targetUid) return false;
  return (await getDoc(followingRef(user.uid, targetUid))).exists();
}
export async function setFollowing(targetUid, shouldFollow) {
  const user = requireSignedIn();
  if (!safeUid(targetUid) || targetUid === user.uid) throw new Error('You cannot follow your own account.');
  const outgoing = followingRef(user.uid, targetUid), incoming = followersRef(targetUid, user.uid);
  const ownBlock = blockedRef(user.uid, targetUid), theirBlock = blockedRef(targetUid, user.uid);
  const notification = doc(notificationsRef(targetUid), 'follower_' + user.uid);
  await runTransaction(db, async tx => {
    const [outSnap, inSnap, ownBlocked, theirBlocked, targetProfile, noticeSnap] = await Promise.all([
      tx.get(outgoing), tx.get(incoming), tx.get(ownBlock), tx.get(theirBlock),
      tx.get(publicProfileRef(targetUid)), tx.get(notification)
    ]);
    if (shouldFollow) {
      if (ownBlocked.exists() || theirBlocked.exists()) throw new Error('This learner relationship is unavailable.');
      if (!targetProfile.exists()) throw new Error('This learner profile is no longer available.');
      if (outSnap.exists() && inSnap.exists()) return;
      tx.set(outgoing, { uid: targetUid, followedAt: serverTimestamp() });
      tx.set(incoming, { uid: user.uid, followedAt: serverTimestamp() });
      if (!noticeSnap.exists()) tx.set(notification, {
        type: 'new_follower', actorUid: user.uid,
        actorUsername: user.displayName || 'A BitSecure learner',
        message: 'started following you', isRead: false, createdAt: serverTimestamp()
      });
    } else {
      if (!outSnap.exists() && !inSnap.exists()) return;
      tx.delete(outgoing); tx.delete(incoming);
    }
  });
  return Boolean(shouldFollow);
}
export async function getRelationshipList(kind) {
  const user = requireSignedIn();
  if (!['followers', 'following'].includes(kind)) throw new Error('Unknown relationship list.');
  const snap = await getDocs(query(collection(db, 'users', user.uid, kind), orderBy('followedAt', 'desc'), limit(100)));
  const profilesFound = await Promise.all(snap.docs.map(async item => {
    const [profile, mine, theirs] = await Promise.all([
      getDoc(publicProfileRef(item.id)), getDoc(blockedRef(user.uid, item.id)), getDoc(blockedRef(item.id, user.uid))
    ]);
    return profile.exists() && !mine.exists() && !theirs.exists() ? profile.data() : null;
  }));
  return profilesFound.filter(Boolean);
}
/** Historical activity visible only to the learner and verified followers. */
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
export async function markNotificationRead(id) {
  const user = requireSignedIn();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id || '')) throw new Error('Invalid notification.');
  await updateDoc(doc(notificationsRef(user.uid), id), { isRead: true, readAt: serverTimestamp() });
}
export async function getLeaderboard(kind = 'global') {
  requireSignedIn();
  const own = await getDoc(publicProfileRef(auth.currentUser.uid));
  if (kind === 'batch') {
    const batchId = own.exists() ? own.data().leagueBatchId : '';
    const weekId = own.exists() ? own.data().leagueWeekId : '';
    if (!batchId || !weekId) return { kind, rows: [], message: 'Join a weekly league to see your batch leaderboard.' };
    const snap = await getDocs(query(profiles(), where('leagueWeekId', '==', weekId),
      where('leagueBatchId', '==', batchId), orderBy('weeklyXp', 'desc'), limit(50)));
    return { kind, rows: snap.docs.map(item => item.data()) };
  }
  const field = kind === 'weekly' ? 'weeklyXp' : 'xp';
  const snap = await getDocs(query(profiles(), orderBy(field, 'desc'), limit(50)));
  return { kind, rows: snap.docs.map(item => item.data()) };
}
export async function getBlockedLearners() {
  const user = requireSignedIn();
  const snap = await getDocs(query(collection(db, 'users', user.uid, 'blocked'), limit(100)));
  const result = await Promise.all(snap.docs.map(async item => {
    const profile = await getDoc(publicProfileRef(item.id));
    return profile.exists() ? profile.data() : { uid: item.id, username: item.id, fullName: 'Unavailable learner' };
  }));
  return result;
}
export async function setBlocked(targetUid, shouldBlock = true) {
  const user = requireSignedIn();
  if (!safeUid(targetUid) || targetUid === user.uid) throw new Error('You cannot block your own account.');
  const outgoing = followingRef(user.uid, targetUid), incoming = followersRef(targetUid, user.uid);
  const reverseFollowing = followingRef(targetUid, user.uid), reverseFollower = followersRef(user.uid, targetUid);
  const block = blockedRef(user.uid, targetUid);
  await runTransaction(db, async tx => {
    const refs = [block, outgoing, incoming, reverseFollowing, reverseFollower];
    const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
    if (shouldBlock) {
      if (snaps[0].exists()) return;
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
  if (!['spam', 'harassment', 'impersonation', 'inappropriate', 'other'].includes(reason)) throw new Error('Choose a valid report reason.');
  await setDoc(doc(db, 'socialReports', user.uid + '_' + targetUid), {
    reporterUid: user.uid, targetUid, reason, details: String(details || '').trim().slice(0, 500),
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
