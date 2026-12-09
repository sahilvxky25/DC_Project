/** Globally unique, case-insensitive BitSecure usernames backed by Firestore. */
import { db } from './firebase-client.js';
import {
  doc, getDoc, runTransaction, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js';

const usernameRef = username => doc(db, 'usernames', username);
const userRef = uid => doc(db, 'users', uid);

export function normalizeUsername(value) {
  return String(value || '').trim().toLowerCase();
}

export function validateUsername(value) {
  const username = normalizeUsername(value);
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return { valid: false, username, message: 'Use 3–20 characters: lowercase letters, numbers or underscores.' };
  }
  return { valid: true, username, message: '' };
}

export async function getUserProfile(uid) {
  const snapshot = await getDoc(userRef(uid));
  return snapshot.exists() ? snapshot.data() : null;
}

export async function isUsernameAvailable(value, uid = '') {
  const result = validateUsername(value);
  if (!result.valid) return false;
  const snapshot = await getDoc(usernameRef(result.username));
  return !snapshot.exists() || snapshot.data().uid === uid;
}

/**
 * Claims a username and updates the user's identity document atomically.
 * A transaction prevents two accounts from claiming the same normalized name.
 */
export async function claimUsername(user, value, fullName) {
  if (!user?.uid) throw new Error('Sign in before choosing a username.');
  const validation = validateUsername(value);
  if (!validation.valid) throw new Error(validation.message);
  const username = validation.username;
  const displayName = String(fullName || '').trim().replace(/\s+/gu, ' ');
  if (displayName.length < 2 || displayName.length > 60) {
    throw new Error('Enter a full name between 2 and 60 characters.');
  }

  const nextUsernameRef = usernameRef(username);
  const profileDocumentRef = userRef(user.uid);

  await runTransaction(db, async transaction => {
    const [reservationSnapshot, profileSnapshot] = await Promise.all([
      transaction.get(nextUsernameRef),
      transaction.get(profileDocumentRef)
    ]);
    const profile = profileSnapshot.exists() ? profileSnapshot.data() : {};
    const previousUsername = normalizeUsername(profile.usernameLower || '');

    let previousReservationSnapshot = null;
    let previousUsernameRef = null;
    if (previousUsername && previousUsername !== username) {
      previousUsernameRef = usernameRef(previousUsername);
      previousReservationSnapshot = await transaction.get(previousUsernameRef);
    }

    if (reservationSnapshot.exists() && reservationSnapshot.data().uid !== user.uid) {
      throw new Error('That username is already taken. Please choose another one.');
    }

    transaction.set(nextUsernameRef, {
      uid: user.uid,
      username,
      updatedAt: serverTimestamp()
    }, { merge: true });

    transaction.set(profileDocumentRef, {
      fullName: displayName,
      username,
      usernameLower: username,
      createdAt: profile.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp()
    }, { merge: true });

    if (previousReservationSnapshot?.exists() &&
        previousReservationSnapshot.data().uid === user.uid) {
      transaction.delete(previousUsernameRef);
    }
  });

  return {
    fullName: displayName,
    username,
    usernameLower: username
  };
}
