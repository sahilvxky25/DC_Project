/** Signed-in BitSecure learner discovery, public profiles and follow relationships. */
import { auth, db } from '../auth/firebase-client.js';
import {
  collection, doc, getDoc, getDocs, getCountFromServer, limit, orderBy, query, runTransaction,
  serverTimestamp, startAt, endAt
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js';
import { P } from '../core/storage.js';
import { BADGES } from '../game/store.js';
import { levelFor } from '../game/rules.js';
import { getLeagueSnapshot } from '../game/league-service.js';
import { DC } from '../core/state.js';

const profiles = () => collection(db, 'publicProfiles');
const publicProfileRef = uid => doc(db, 'publicProfiles', uid);
const followingRef = (uid, targetUid) => doc(db, 'users', uid, 'following', targetUid);
const followersRef = (uid, followerUid) => doc(db, 'users', uid, 'followers', followerUid);

function requireSignedIn() {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) throw new Error('Sign in with a verified account to use the BitSecure community.');
  return user;
}

function completedModules() {
  return Object.keys(P.stats || {})
    .filter(key => key.startsWith('q_') && Number(P.stats[key]) > 0)
    .map(key => key.slice(2))
    .map(id => DC.mods.find(module => module.id === id))
    .filter(Boolean)
    .map(module => ({ id: module.id, title: module.title }))
    .slice(0, 200);
}

function earnedBadges() {
  return Object.keys(P.ach || {})
    .filter(key => key.startsWith('g_') && P.ach[key])
    .map(key => {
      const id = key.slice(2);
      const badge = BADGES[id];
      return badge ? { id, name: badge[0], icon: badge[1] } : null;
    })
    .filter(Boolean)
    .slice(0, 100);
}

/** Publish only the explicitly selected social fields; never email, quiz answers or history. */
export async function publishMyPublicProfile() {
  const user = requireSignedIn();
  const identitySnap = await getDoc(doc(db, 'users', user.uid));
  if (!identitySnap.exists()) throw new Error('Your BitSecure username is not set up yet.');
  const identity = identitySnap.data();
  if (!identity.usernameLower) throw new Error('Set a username before using the community.');

  const totalXp = Math.max(0, Number(P.stats?.xp) || 0);
  const level = levelFor(totalXp);
  let league = null;
  try { league = await getLeagueSnapshot(); } catch (error) { /* League membership is optional. */ }

  const publicData = {
    uid: user.uid,
    username: String(identity.usernameLower).toLowerCase(),
    usernameLower: String(identity.usernameLower).toLowerCase(),
    fullName: String(identity.fullName || user.displayName || 'BitSecure learner').slice(0, 60),
    xp: totalXp,
    level: level.n,
    levelTitle: level.title,
    achievements: earnedBadges(),
    completedModules: completedModules(),
    leagueTier: league?.league?.name || league?.tier || '',
    leagueRank: Number(league?.rank) || 0,
    leagueWeekId: league?.weekId || '',
    weeklyXp: Number(league?.weeklyXp) || 0,
    streak: Math.max(0, Number(P.stats?.streak) || 0),
    updatedAt: serverTimestamp()
  };
  await runTransaction(db, async tx => {
    const ref = publicProfileRef(user.uid);
    const current = await tx.get(ref);
    if (current.exists()) {
      const old = current.data();
      const fields = ['uid', 'username', 'fullName', 'xp', 'level', 'levelTitle', 'achievements', 'completedModules', 'leagueTier', 'leagueRank', 'leagueWeekId', 'weeklyXp', 'streak'];
      if (JSON.stringify(fields.map(key => publicData[key])) === JSON.stringify(fields.map(key => old[key]))) return;
    }
    tx.set(ref, publicData, { merge: true });
  });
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

export async function getFollowCounts(uid) {
  requireSignedIn();
  const [followers, following] = await Promise.all([
    getCountFromServer(collection(db, 'users', uid, 'followers')),
    getCountFromServer(collection(db, 'users', uid, 'following'))
  ]);
  return { followers: followers.data().count, following: following.data().count };
}
