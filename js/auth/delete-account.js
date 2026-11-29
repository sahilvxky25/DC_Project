/**
 * Permanent Firebase account deletion.
 *
 * Reauthentication happens in the browser; the Cloudflare Worker verifies the fresh
 * Firebase ID token, removes the account's Firestore data, and deletes the Auth user.
 */
import { auth } from './firebase-client.js';
import { deactivateProgressUser } from '../core/storage.js';
import { RAZORPAY_API_BASE_URL } from '../app/support-config.js';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  signOut
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js';

const openButton = document.getElementById('deleteAccountBtn');
const dialog = document.getElementById('deleteAccountDialog');
const form = document.getElementById('deleteAccountForm');
const email = document.getElementById('deleteAccountEmail');
const phrase = document.getElementById('deleteAccountConfirmation');
const password = document.getElementById('deleteAccountPassword');
const passwordField = document.getElementById('deleteAccountPasswordField');
const googleButton = document.getElementById('deleteAccountGoogle');
const message = document.getElementById('deleteAccountMessage');
const submit = document.getElementById('deleteAccountSubmit');
const cancel = document.getElementById('cancelDeleteAccount');
const profileDropdown = document.getElementById('profileDropdown');
const profileButton = document.getElementById('profileBtn');

function setMessage(value, success = false) {
  message.textContent = value;
  message.classList.toggle('is-success', success);
}

function providersFor(user) {
  return new Set((user?.providerData || []).map(item => item.providerId));
}

function closeDialog() {
  if (dialog.open) dialog.close();
  form.reset();
  setMessage('');
  passwordField.hidden = true;
  googleButton.hidden = true;
  submit.disabled = false;
}

openButton?.addEventListener('click', () => {
  const user = auth.currentUser;
  if (!user) return;
  const providers = providersFor(user);
  email.textContent = user.email || 'your account';
  passwordField.hidden = !providers.has('password');
  googleButton.hidden = !providers.has('google.com');
  profileDropdown.hidden = true;
  profileButton?.setAttribute('aria-expanded', 'false');
  setMessage('');
  dialog.showModal();
});

cancel?.addEventListener('click', closeDialog);
dialog?.addEventListener('click', event => {
  if (event.target === dialog) closeDialog();
});

async function reauthenticate(user) {
  const providers = providersFor(user);
  if (providers.has('password')) {
    const value = password.value;
    if (!value) throw new Error('Enter your current password to continue.');
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, value));
    return;
  }
  if (providers.has('google.com')) {
    await reauthenticateWithPopup(user, new GoogleAuthProvider());
    return;
  }
  throw new Error('This sign-in method cannot be reauthenticated here. Sign out and sign in again, then retry.');
}

googleButton?.addEventListener('click', async () => {
  const user = auth.currentUser;
  if (!user) return;
  googleButton.disabled = true;
  setMessage('Confirming your Google account…');
  try {
    await reauthenticateWithPopup(user, new GoogleAuthProvider());
    setMessage('Google verification succeeded. Type DELETE and confirm below.');
  } catch (error) {
    setMessage(error?.code === 'auth/popup-closed-by-user'
      ? 'Google verification was cancelled.'
      : 'Google verification failed. Please try again or sign in again.');
  } finally {
    googleButton.disabled = false;
  }
});

form?.addEventListener('submit', async event => {
  event.preventDefault();
  const user = auth.currentUser;
  if (!user) {
    setMessage('Your session has expired. Sign in again before deleting your account.');
    return;
  }
  if (phrase.value.trim() !== 'DELETE') {
    setMessage('Type DELETE exactly to confirm permanent account deletion.');
    phrase.focus();
    return;
  }

  submit.disabled = true;
  cancel.disabled = true;
  setMessage('Re-authenticating your account…');
  dialog.setAttribute('aria-busy', 'true');

  try {
    await reauthenticate(user);
    const idToken = await user.getIdToken(true);
    setMessage('Deleting your account and associated learning data…');
    const response = await fetch(`${RAZORPAY_API_BASE_URL}/api/account/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ confirmation: 'DELETE' })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.deleted !== true) {
      throw new Error(result.error || 'The account could not be deleted. Please try again.');
    }

    // The Worker has now removed the Firebase Auth user. Remove only this UID's cache;
    // never clear the shared guest snapshot, which may belong to another browser user.
    try { localStorage.removeItem(`dcl.v2.user.${user.uid}`); } catch {}
    deactivateProgressUser();
    await signOut(auth).catch(() => {});
    dialog.close();
    form.reset();
    window.dispatchEvent(new CustomEvent('bitsecure:account-deleted'));
    window.location.reload();
  } catch (error) {
    const code = error?.code || '';
    const friendly = code === 'auth/wrong-password' || code === 'auth/invalid-credential'
      ? 'The current password is incorrect.'
      : code === 'auth/requires-recent-login'
        ? 'Please sign in again, then retry account deletion.'
        : code === 'auth/network-request-failed'
          ? 'Network error. Check your connection and try again.'
          : error?.message || 'Account deletion failed. Please try again.';
    setMessage(friendly);
  } finally {
    if (dialog.open) {
      submit.disabled = false;
      cancel.disabled = false;
      dialog.removeAttribute('aria-busy');
    }
  }
});
