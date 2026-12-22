/* Real email/password authentication through Firebase Auth. */
import { auth, storage } from './firebase-client.js';
import { claimUsername, getUserProfile, validateUsername } from './username-service.js';
import { RAZORPAY_API_BASE_URL } from '../app/support-config.js';
import { activateGuestProgress, activateProgressForUser, deactivateProgressUser, flushProgressSync } from '../core/storage.js';
import { ref as storageRef, uploadBytes, getDownloadURL, deleteObject } from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-storage.js';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  GoogleAuthProvider,
  getRedirectResult,
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  reauthenticateWithCredential,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithRedirect,
  signOut,
  updateProfile,
  updatePassword,
  reauthenticateWithPopup
} from 'https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js';

const loginScreen = document.getElementById('login-screen');
const appScreen = document.querySelector('.app');
const loginForm = document.getElementById('login-form');
const emailInput = document.getElementById('login-email');
const passwordInput = document.getElementById('login-password');
const errorBox = document.getElementById('login-error');
const showPasswordBtn = document.getElementById('show-password');
const logoutBtn = document.getElementById('logoutBtn');
const profileMenu = document.getElementById('profileMenu');
const profileBtn = document.getElementById('profileBtn');
const profileDropdown = document.getElementById('profileDropdown');
const profileName = document.getElementById('profileName');
const profileUsername = document.getElementById('profileUsername');
const profileEmail = document.getElementById('profileEmail');
const profileAvatarImage = document.getElementById('profileAvatarImage');
const profileAvatarFallback = document.getElementById('profileAvatarFallback');
const profileImageInput = document.getElementById('profileImageInput');
const profileImagePreview = document.getElementById('profileImagePreview');
const profileImagePreviewEmpty = document.getElementById('profileImagePreviewEmpty');
const profileImageChooseBtn = document.getElementById('profileImageChooseBtn');
const profileImageUploadBtn = document.getElementById('profileImageUploadBtn');
const profileImageRemoveBtn = document.getElementById('profileImageRemoveBtn');
const profileImageMessage = document.getElementById('profileImageMessage');
const profileTriggerLabel = document.getElementById('profileTriggerLabel');
const profileAccessNote = document.getElementById('profileAccessNote');
const profileSignInBtn = document.getElementById('profileSignInBtn');
const profileSignUpBtn = document.getElementById('profileSignUpBtn');
const profileSyncBtn = document.getElementById('profileSyncBtn');
const guestContinueBtn = document.getElementById('guest-continue-btn');
const changePasswordBtn = document.getElementById('changePasswordBtn');
const deleteAccountBtn = document.getElementById('deleteAccountBtn');
const deleteAccountDialog = document.getElementById('deleteAccountDialog');
const deleteAccountForm = document.getElementById('deleteAccountForm');
const deleteAccountPassword = document.getElementById('deleteAccountPassword');
const deleteAccountConfirmation = document.getElementById('deleteAccountConfirmation');
const deleteAccountMessage = document.getElementById('deleteAccountMessage');
const deleteAccountSubmit = document.getElementById('deleteAccountSubmit');
const cancelDeleteAccount = document.getElementById('cancelDeleteAccount');
const deleteAccountLoading = document.getElementById('delete-account-loading');

const editUsernameBtn = document.getElementById('editUsernameBtn');
const editUsernameDialog = document.getElementById('editUsernameDialog');
const editUsernameForm = document.getElementById('editUsernameForm');
const editUsernameInput = document.getElementById('editUsernameInput');
const editFullNameInput = document.getElementById('editFullNameInput');
const usernameChangeMessage = document.getElementById('usernameChangeMessage');
const usernameChangeSubmit = document.getElementById('usernameChangeSubmit');
const cancelUsernameChange = document.getElementById('cancelUsernameChange');
const changePasswordDialog = document.getElementById('changePasswordDialog');
const changePasswordForm = document.getElementById('changePasswordForm');
const currentPasswordInput = document.getElementById('currentPassword');
const newPasswordInput = document.getElementById('newPassword');
const confirmNewPasswordInput = document.getElementById('confirmNewPassword');
const passwordChangeMessage = document.getElementById('passwordChangeMessage');
const passwordChangeSubmit = document.getElementById('passwordChangeSubmit');
const cancelPasswordChange = document.getElementById('cancelPasswordChange');
const signInTab = document.getElementById('signin-tab');
const signUpTab = document.getElementById('signup-tab');
const nameField = document.getElementById('name-field');
const nameInput = document.getElementById('login-name');
const usernameField = document.getElementById('username-field');
const usernameInput = document.getElementById('login-username');
const intro = document.getElementById('login-intro');
const submitBtn = document.getElementById('login-submit');
const googleSignInBtn = document.getElementById('google-signin-btn');
const rememberMe = document.getElementById('remember-me');
const forgotPasswordLink = document.getElementById('forgot-password');
const verificationPanel = document.getElementById('verification-panel');
const verificationEmail = document.getElementById('verification-email');
const verificationContinue = document.getElementById('verification-continue');

const appAuthLoading = document.getElementById('app-auth-loading');
const appAuthLoadingTitle = document.getElementById('app-auth-loading-title');
const passwordAuthLoading = document.getElementById('password-auth-loading');

function showPasswordAuthLoading() {
  passwordAuthLoading.hidden = false;
  changePasswordDialog.setAttribute('aria-busy', 'true');
}

function hidePasswordAuthLoading() {
  passwordAuthLoading.hidden = true;
  changePasswordDialog.removeAttribute('aria-busy');
}

function showAppAuthLoading(message) {
  appAuthLoadingTitle.textContent = message;
  appAuthLoading.hidden = false;
  appScreen.setAttribute('aria-busy', 'true');
}

function hideAppAuthLoading() {
  appAuthLoading.hidden = true;
  appScreen.removeAttribute('aria-busy');
}

let authMode = 'signin';
let authScreenRequested = false;
let currentUserProfile = null;
let usernameSetupRequired = false;
let pendingProfileImage = null;
let profileImagePreviewUrl = null;

const authLoading = document.getElementById('auth-loading');
const authLoadingTitle = document.getElementById('auth-loading-title');

function showAuthLoading(message = 'Signing in...') {
  authLoadingTitle.textContent = message;
  authLoading.hidden = false;
  loginScreen.setAttribute('aria-busy', 'true');
}

function hideAuthLoading() {
  authLoading.hidden = true;
  loginScreen.removeAttribute('aria-busy');
}

// Firebase restores a persisted session asynchronously after the page loads.
showAuthLoading('Checking your session...');

function setMessage(message, kind = 'error') {
  errorBox.textContent = message;
  errorBox.classList.toggle('is-success', kind === 'success');
}

function closeProfileMenu({ restoreFocus = false } = {}) {
  const wasOpen = !profileDropdown.hidden;
  profileDropdown.hidden = true;
  profileBtn.setAttribute('aria-expanded', 'false');
  if (restoreFocus && wasOpen) profileBtn.focus();
}

function profileMenuItems() {
  return [...profileDropdown.querySelectorAll('.profile-menu-item:not([hidden]):not(:disabled)')];
}

function openProfileMenu({ focus = 'none' } = {}) {
  profileDropdown.hidden = false;
  profileBtn.setAttribute('aria-expanded', 'true');
  const items = profileMenuItems();
  if (focus === 'first') items[0]?.focus();
  if (focus === 'last') items.at(-1)?.focus();
}

function renderProfileAvatar(photoURL, fallback) {
  profileAvatarFallback.textContent = fallback || 'U';
  profileAvatarImage.onerror = () => {
    profileAvatarImage.hidden = true;
    profileAvatarImage.removeAttribute('src');
    profileAvatarFallback.hidden = false;
  };
  if (photoURL) {
    profileAvatarImage.src = photoURL;
    profileAvatarImage.hidden = false;
    profileAvatarFallback.hidden = true;
  } else {
    profileAvatarImage.hidden = true;
    profileAvatarImage.removeAttribute('src');
    profileAvatarFallback.hidden = false;
  }
}

function renderProfile(user) {
  const name = currentUserProfile?.fullName || user.displayName?.trim() || user.email?.split('@')[0] || 'User';
  profileName.textContent = name;
  profileUsername.textContent = currentUserProfile?.usernameLower ? `@${currentUserProfile.usernameLower}` : 'Username setup required';
  profileEmail.textContent = user.email || '';
  renderProfileAvatar(user.photoURL, name.charAt(0).toUpperCase());
  profileTriggerLabel.textContent = 'User Profile';
  profileAccessNote.hidden = true;
  profileSignInBtn.hidden = true;
  profileSignUpBtn.hidden = true;
  profileSyncBtn.hidden = true;
  editUsernameBtn.hidden = false;
  changePasswordBtn.hidden = !user.providerData.some(provider => provider.providerId === 'password');
  logoutBtn.hidden = false;
  deleteAccountBtn.hidden = false;
  profileBtn.setAttribute('aria-label', `User Profile: ${name}`);
}

function renderGuestProfile() {
  profileName.textContent = 'Guest Mode';
  profileUsername.textContent = '';
  profileEmail.textContent = 'Progress is saved on this device.';
  renderProfileAvatar(null, 'G');
  profileTriggerLabel.textContent = 'Guest Mode';
  profileAccessNote.hidden = false;
  profileSignInBtn.hidden = false;
  profileSignUpBtn.hidden = false;
  profileSyncBtn.hidden = false;
  editUsernameBtn.hidden = true;
  changePasswordBtn.hidden = true;
  logoutBtn.hidden = true;
  deleteAccountBtn.hidden = true;
  profileBtn.setAttribute('aria-label', 'Guest Mode. Sign in or create an account to unlock cloud features.');
}

function showApp(user = auth.currentUser) {
  authScreenRequested = false;
  hideAuthLoading();
  hideAppAuthLoading();
  window.__bitSecureAuthenticated = Boolean(user);
  window.__bitSecureGuestMode = !user;
  if (user) renderProfile(user);
  else renderGuestProfile();
  closeProfileMenu();
  loginScreen.hidden = true;
  appScreen.hidden = false;
  document.dispatchEvent(new CustomEvent('auth-success'));
}

async function showGuestApp() {
  await activateGuestProgress();
  if (auth.currentUser?.emailVerified) return;
  showApp(null);
}

function showLogin({ focus = false, mode = 'signin' } = {}) {
  authScreenRequested = true;
  hideAppAuthLoading();
  window.__bitSecureAuthenticated = false;
  window.__bitSecureGuestMode = false;
  appScreen.hidden = true;
  loginScreen.hidden = false;
  passwordInput.value = '';
  setMode(mode);
  if (focus) emailInput.focus();
}

function setMode(mode) {
  verificationPanel.hidden = true;
  document.querySelector('.auth-tabs').hidden = false;
  loginForm.hidden = false;
  authMode = mode;
  const signingUp = mode === 'signup';
  signInTab.classList.toggle('is-active', !signingUp);
  signUpTab.classList.toggle('is-active', signingUp);
  signInTab.setAttribute('aria-selected', String(!signingUp));
  signUpTab.setAttribute('aria-selected', String(signingUp));
  signInTab.tabIndex = signingUp ? -1 : 0;
  signUpTab.tabIndex = signingUp ? 0 : -1;
  nameField.hidden = !signingUp;
  nameInput.required = signingUp;
  usernameField.hidden = !signingUp;
  usernameInput.required = signingUp;
  passwordInput.autocomplete = signingUp ? 'new-password' : 'current-password';
  passwordInput.placeholder = signingUp ? 'At least 8 characters' : 'Your password';
  forgotPasswordLink.hidden = signingUp;
  document.getElementById('login-title').textContent = signingUp ? 'Create your account.' : 'Welcome back.';
  intro.textContent = signingUp
    ? 'Create your BitSecure account to get started with the networking lab.'
    : 'Sign in to explore protocols, simulate networks, and follow a message end to end.';
  submitBtn.innerHTML = signingUp
    ? 'Create Account <span aria-hidden="true">→</span>'
    : 'Sign In <span aria-hidden="true">→</span>';
  googleSignInBtn.querySelector('span').textContent = signingUp ? 'Sign up with Google' : 'Continue with Google';
  setMessage('');
}

function showVerificationNotice(email) {
  verificationEmail.textContent = email;
  document.querySelector('.auth-tabs').hidden = true;
  loginForm.hidden = true;
  verificationPanel.hidden = false;
  document.getElementById('login-title').textContent = 'One last step!';
  intro.textContent = 'Your account is ready. Verify your email address to activate it.';
  setMessage('');
}

verificationContinue.addEventListener('click', () => {
  verificationPanel.hidden = true;
  document.querySelector('.auth-tabs').hidden = false;
  loginForm.hidden = false;
  setMode('signin');
  emailInput.value = verificationEmail.textContent;
  passwordInput.value = '';
  setMessage('Sign in after verifying your email. If you have not received the message, signing in will send a fresh verification email.');
});

function friendlyError(error) {
  const messages = {
    'auth/email-already-in-use': 'An account with this email already exists. Choose Sign In instead.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/weak-password': 'Choose a stronger password with at least 8 characters.',
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/user-not-found': 'Email or password is incorrect.',
    'auth/wrong-password': 'Email or password is incorrect.',
    'auth/user-disabled': 'This account has been disabled. Contact the site administrator.',
    'auth/too-many-requests': 'Too many attempts. Please wait a while and try again.',
    'auth/network-request-failed': 'Network error. Check your internet connection and try again.',
    'auth/operation-not-allowed': 'Email/password sign-in is not enabled. Enable it in Firebase Authentication settings.',
    'auth/unauthorized-domain': 'This website domain is not authorized in Firebase. Add it under Authentication settings → Authorized domains.',
    'auth/invalid-api-key': 'Firebase configuration is invalid. Check the web app configuration.'
  };
  return messages[error?.code] || error?.message || 'Authentication failed. Please try again.';
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

function friendlyGoogleError(error) {
  const messages = {
    'auth/account-exists-with-different-credential': 'An account already exists with this email using another sign-in method. Sign in with that method first; do not create a second account.',
    'auth/credential-already-in-use': 'This Google account is already linked to another BitSecure account.',
    'auth/operation-not-allowed': 'Google sign-in is not enabled. Enable the Google provider in Firebase Authentication settings.',
    'auth/unauthorized-domain': 'This website domain is not authorized in Firebase. Add it under Authentication → Settings → Authorized domains.',
    'auth/network-request-failed': 'Network error. Check your internet connection and try again.',
    'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow redirects/pop-ups and try again.',
    'auth/too-many-requests': 'Too many attempts. Please wait a while and try again.'
  };
  return messages[error?.code] || friendlyError(error);
}

async function handleGoogleSignIn() {
  googleSignInBtn.disabled = true;
  setMessage('');
  showAuthLoading(authMode === 'signup' ? 'Creating your account with Google...' : 'Connecting to Google...');
  try {
    // Respect the same Remember me choice used by email/password sign-in.
    const persistence = rememberMe.checked ? browserLocalPersistence : browserSessionPersistence;
    await setPersistence(auth, persistence);
    await signInWithRedirect(auth, googleProvider);
    // Firebase redirects away from this page; onAuthStateChanged restores the user on return.
  } catch (error) {
    hideAuthLoading();
    setMessage(friendlyGoogleError(error));
    googleSignInBtn.disabled = false;
  }
}

googleSignInBtn.addEventListener('click', handleGoogleSignIn);

// A successful redirect is completed by the existing auth-state listener below.
// This also surfaces provider/configuration errors when Google sends the user back.
getRedirectResult(auth).catch(error => {
  hideAuthLoading();
  setMessage(friendlyGoogleError(error));
  googleSignInBtn.disabled = false;
});

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

signInTab.addEventListener('click', () => setMode('signin'));
signUpTab.addEventListener('click', () => setMode('signup'));

profileSignInBtn.addEventListener('click', () => showLogin({ focus: true, mode: 'signin' }));
profileSignUpBtn.addEventListener('click', () => showLogin({ focus: true, mode: 'signup' }));
profileSyncBtn.addEventListener('click', () => showLogin({ focus: true, mode: 'signup' }));
guestContinueBtn.addEventListener('click', async () => {
  authScreenRequested = false;
  hideAuthLoading();
  await showGuestApp();
});
window.addEventListener('bitsecure:open-auth', event => {
  showLogin({ focus: true, mode: event.detail?.mode === 'signup' ? 'signup' : 'signin' });
});

document.querySelector('.auth-tabs').addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const useSignUp = event.key === 'End'
    ? true
    : event.key === 'Home'
      ? false
      : event.target === signInTab;
  const nextTab = useSignUp ? signUpTab : signInTab;
  setMode(useSignUp ? 'signup' : 'signin');
  nextTab.focus();
});

loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  setMessage('');

  const email = emailInput.value.trim().toLowerCase();
  const password = passwordInput.value;
  const name = nameInput.value.trim().replace(/\s+/gu, ' ');
  const username = usernameInput.value.trim();

  if (!validEmail(email)) {
    setMessage('Enter a valid email address.');
    emailInput.focus();
    return;
  }
  if (!password || (authMode === 'signup' && (!name || !username))) {
    setMessage(authMode === 'signup'
      ? 'Enter your full name, username and password.'
      : 'Enter your password.');
    return;
  }
  if (authMode === 'signup' && (name.length < 2 || name.length > 60)) {
    setMessage('Enter a full name between 2 and 60 characters.');
    nameInput.focus();
    return;
  }
  if (authMode === 'signup') {
    const usernameValidation = validateUsername(username);
    if (!usernameValidation.valid) {
      setMessage(usernameValidation.message);
      usernameInput.focus();
      return;
    }
  }
  if (password.length < 8) {
    setMessage('Use a password with at least 8 characters.');
    passwordInput.focus();
    return;
  }

  submitBtn.disabled = true;
  let keepAuthLoading = false;
  showAuthLoading(authMode === 'signup' ? 'Creating your account...' : 'Signing in...');
  try {
    if (authMode === 'signup') {
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      try {
        await updateProfile(credential.user, { displayName: name });
        currentUserProfile = await claimUsername(credential.user, username, name);
      } catch (signupError) {
        // Do not leave an unusable Auth account behind if username reservation fails.
        await deleteUser(credential.user).catch(() => {});
        currentUserProfile = null;
        throw signupError;
      }
      // Keep the claimed username if email delivery fails so the user can retry verification.
      await sendEmailVerification(credential.user);
      await signOut(auth);

      showVerificationNotice(email);
      return;
    }

    const persistence = rememberMe.checked
      ? browserLocalPersistence
      : browserSessionPersistence;
    await setPersistence(auth, persistence);

    keepAuthLoading = true;
    showAuthLoading('Verifying your account...');
    const credential = await signInWithEmailAndPassword(auth, email, password);
    if (!credential.user.emailVerified) {
      // A retry here gives users another verification email if the original was missed.
      await sendEmailVerification(credential.user);
      await signOut(auth);
      keepAuthLoading = false;
      setMessage('Your email is not verified yet. We sent a fresh verification email. Check your inbox and spam folder, verify your address, then sign in again.');
      return;
    }

    setMessage('');
    // onAuthStateChanged opens the app once Firebase confirms the verified session.
  } catch (error) {
    keepAuthLoading = false;
    // If signup created an unverified account but a later step failed, clear that temporary session.
    if (auth.currentUser && !auth.currentUser.emailVerified) {
      await signOut(auth).catch(() => {});
    }
    setMessage(friendlyError(error));
  } finally {
    submitBtn.disabled = false;
    if (!keepAuthLoading) hideAuthLoading();
  }
});

forgotPasswordLink.addEventListener('click', async event => {
  event.preventDefault();
  const email = emailInput.value.trim().toLowerCase();

  if (!validEmail(email)) {
    setMessage('Enter your email address first, then select Forgot password.');
    emailInput.focus();
    return;
  }

  forgotPasswordLink.setAttribute('aria-disabled', 'true');
  try {
    await sendPasswordResetEmail(auth, email);
    setMessage('If an account exists for this email, a password-reset message will be sent.', 'success');
  } catch (error) {
    if (error?.code === 'auth/unauthorized-domain' ||
        error?.code === 'auth/operation-not-allowed' ||
        error?.code === 'auth/invalid-api-key' ||
        error?.code === 'auth/network-request-failed') {
      setMessage(friendlyError(error));
    } else {
      // Do not reveal whether a particular email address has an account.
      setMessage('If an account exists for this email, a password-reset message will be sent.', 'success');
    }
  } finally {
    forgotPasswordLink.removeAttribute('aria-disabled');
  }
});

function setPasswordVisibility(button, input, fieldLabel) {
  const reveal = input.type === 'password';
  input.type = reveal ? 'text' : 'password';
  button.setAttribute('aria-pressed', String(reveal));
  button.setAttribute('aria-label', `${reveal ? 'Hide' : 'Show'} ${fieldLabel}`);
  button.setAttribute('title', `${reveal ? 'Hide' : 'Show'} ${fieldLabel}`);
}

showPasswordBtn.addEventListener('click', () => {
  setPasswordVisibility(showPasswordBtn, passwordInput, 'password');
});

function resetPasswordVisibility() {
  document.querySelectorAll('.password-toggle-btn').forEach(button => {
    button.setAttribute('aria-pressed', 'false');
    const targetId = button.dataset.passwordTarget || (button.id === 'show-password' ? 'login-password' : '');
    const input = targetId ? document.getElementById(targetId) : null;
    if (input) input.type = 'password';
    const fieldLabel = button.id === 'show-password'
      ? 'password'
      : targetId === 'currentPassword'
        ? 'current password'
        : targetId === 'newPassword'
          ? 'new password'
          : 'password confirmation';
    button.setAttribute('aria-label', `Show ${fieldLabel}`);
    button.setAttribute('title', `Show ${fieldLabel}`);
  });
}

profileBtn.addEventListener('click', () => {
  if (profileDropdown.hidden) openProfileMenu();
  else closeProfileMenu();
});

profileBtn.addEventListener('keydown', event => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  openProfileMenu({ focus: event.key === 'ArrowDown' ? 'first' : 'last' });
});

profileDropdown.addEventListener('keydown', event => {
  const items = profileMenuItems();
  const currentIndex = items.indexOf(document.activeElement);
  let nextIndex = null;
  if (event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % items.length;
  if (event.key === 'ArrowUp') nextIndex = (currentIndex - 1 + items.length) % items.length;
  if (event.key === 'Home') nextIndex = 0;
  if (event.key === 'End') nextIndex = items.length - 1;
  if (nextIndex !== null && items.length) {
    event.preventDefault();
    items[nextIndex].focus();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeProfileMenu({ restoreFocus: true });
  }
});

document.addEventListener('click', event => {
  if (!profileMenu.contains(event.target)) closeProfileMenu();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !profileDropdown.hidden) closeProfileMenu({ restoreFocus: true });
});

// Toggle visibility independently for each password field in the change-password dialog.
document.querySelectorAll('.password-visibility-btn[data-password-target]').forEach(button => {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.passwordTarget);
    if (!input) return;

    const fieldLabel = input.id === 'currentPassword'
      ? 'current password'
      : input.id === 'newPassword'
        ? 'new password'
        : 'password confirmation';
    setPasswordVisibility(button, input, fieldLabel);
  });
});

function revokeProfileImagePreview() {
  if (profileImagePreviewUrl) URL.revokeObjectURL(profileImagePreviewUrl);
  profileImagePreviewUrl = null;
}

function showProfileImagePreview(url) {
  if (url) {
    profileImagePreview.src = url;
    profileImagePreview.hidden = false;
    profileImagePreviewEmpty.hidden = true;
  } else {
    profileImagePreview.removeAttribute('src');
    profileImagePreview.hidden = true;
    profileImagePreviewEmpty.hidden = false;
  }
}

function setProfileImageMessage(message, success = false) {
  profileImageMessage.textContent = message;
  profileImageMessage.classList.toggle('is-success', success);
}

function storagePathFromPhotoURL(photoURL, uid) {
  if (!photoURL) return null;
  try {
    const parsed = new URL(photoURL);
    if (parsed.hostname !== 'firebasestorage.googleapis.com') return null;
    const encodedPath = parsed.pathname.match(/\/o\/(.+)$/)?.[1];
    if (!encodedPath) return null;
    const objectPath = decodeURIComponent(encodedPath);
    return objectPath.startsWith(`users/${uid}/profile/avatar-`) && objectPath.endsWith('.webp')
      ? objectPath
      : null;
  } catch {
    return null;
  }
}

async function makeSquareProfileImage(file) {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedTypes.includes(file.type)) throw new Error('Choose a JPG, PNG or WebP image.');
  if (file.size > 2 * 1024 * 1024) throw new Error('The image must be 2 MB or smaller.');

  const bitmap = await createImageBitmap(file);
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40000000) {
      throw new Error('The image dimensions are too large. Choose a smaller image.');
    }
    const side = Math.min(bitmap.width, bitmap.height);
    const left = Math.floor((bitmap.width - side) / 2);
    const top = Math.floor((bitmap.height - side) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser could not prepare this image.');
    context.drawImage(bitmap, left, top, side, side, 0, 0, 512, 512);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(result => result ? resolve(result) : reject(new Error('Unable to process this image.')), 'image/webp', 0.88);
    });
    if (blob.size > 2 * 1024 * 1024) throw new Error('The processed image is too large. Choose another image.');
    return blob;
  } finally {
    bitmap.close?.();
  }
}

const pendingProfileImageDeletions = new Set();

function pendingProfileImageDeletionKey(uid) {
  return `bitsecure.profile-image-deletions.${uid}`;
}

function readPendingProfileImageDeletions(uid) {
  let stored = [];
  try {
    const parsed = JSON.parse(localStorage.getItem(pendingProfileImageDeletionKey(uid)) || '[]');
    if (Array.isArray(parsed)) stored = parsed;
  } catch {}
  const prefix = `users/${uid}/profile/avatar-`;
  return [...new Set([...stored, ...pendingProfileImageDeletions].filter(path =>
    typeof path === 'string' && path.startsWith(prefix) && path.endsWith('.webp')
  ))];
}

function savePendingProfileImageDeletions(uid, paths) {
  const prefix = `users/${uid}/profile/avatar-`;
  const safePaths = [...new Set(paths.filter(path =>
    typeof path === 'string' && path.startsWith(prefix) && path.endsWith('.webp')
  ))];
  pendingProfileImageDeletions.clear();
  safePaths.forEach(path => pendingProfileImageDeletions.add(path));
  try {
    if (safePaths.length) localStorage.setItem(pendingProfileImageDeletionKey(uid), JSON.stringify(safePaths));
    else localStorage.removeItem(pendingProfileImageDeletionKey(uid));
  } catch (error) {
    console.warn('Pending profile-image deletions could not be persisted locally:', error);
  }
  return safePaths;
}

async function deleteProfileImageObject(path, uid) {
  const pending = readPendingProfileImageDeletions(uid);
  try {
    await deleteObject(storageRef(storage, path));
    savePendingProfileImageDeletions(uid, pending.filter(item => item !== path));
    return true;
  } catch (error) {
    if (error?.code === 'storage/object-not-found') {
      savePendingProfileImageDeletions(uid, pending.filter(item => item !== path));
      return true;
    }
    savePendingProfileImageDeletions(uid, [...pending, path]);
    console.warn('A profile image could not be removed from Storage and is queued for retry:', path, error);
    return false;
  }
}

async function retryPendingProfileImageDeletions(uid) {
  const pending = readPendingProfileImageDeletions(uid);
  const remaining = [];
  for (const path of pending) {
    try {
      await deleteObject(storageRef(storage, path));
    } catch (error) {
      if (error?.code !== 'storage/object-not-found') {
        remaining.push(path);
        console.warn('A queued profile-image deletion is still pending:', path, error);
      }
    }
  }
  savePendingProfileImageDeletions(uid, remaining);
  return { deleted: pending.length - remaining.length, remaining: remaining.length };
}

async function removePreviousStoredProfileImage(photoURL, uid) {
  const oldPath = storagePathFromPhotoURL(photoURL, uid);
  if (!oldPath) return { deleted: false, remaining: readPendingProfileImageDeletions(uid).length };
  const deleted = await deleteProfileImageObject(oldPath, uid);
  return { deleted, remaining: readPendingProfileImageDeletions(uid).length };
}

function pendingDeletionMessage(count) {
  return count === 1
    ? ' 1 old image deletion is pending and will be retried.'
    : ` ${count} old image deletions are pending and will be retried.`;
}

function openProfileEditor({ required = false } = {}) {
  const user = auth.currentUser;
  if (!user) return;
  usernameSetupRequired = required;
  editUsernameForm.reset();
  pendingProfileImage = null;
  revokeProfileImagePreview();
  profileImageInput.value = '';
  showProfileImagePreview(user.photoURL || null);
  profileImageUploadBtn.disabled = true;
  profileImageRemoveBtn.hidden = !user.photoURL;
  setProfileImageMessage('');
  retryPendingProfileImageDeletions(user.uid).then(result => {
    if (result.remaining) {
      setProfileImageMessage(`${result.remaining} old image deletion${result.remaining === 1 ? ' is' : 's are'} still pending; BitSecure will retry later.`);
    }
  });
  editFullNameInput.value = currentUserProfile?.fullName || user.displayName?.trim() || '';
  editUsernameInput.value = currentUserProfile?.usernameLower || '';
  document.getElementById('editUsernameDialogTitle').textContent = required ? 'Choose your BitSecure username' : 'Edit Profile';
  cancelUsernameChange.hidden = required;
  usernameChangeSubmit.textContent = required ? 'Save Username' : 'Save Profile';
  usernameChangeMessage.textContent = required
    ? 'Choose a unique username to finish setting up your account.'
    : '';
  usernameChangeMessage.classList.remove('is-success');
  if (!editUsernameDialog.open) editUsernameDialog.showModal();
  editUsernameInput.focus();
}

profileImageChooseBtn.addEventListener('click', () => profileImageInput.click());

profileImageInput.addEventListener('change', () => {
  const file = profileImageInput.files?.[0];
  pendingProfileImage = null;
  profileImageUploadBtn.disabled = true;
  revokeProfileImagePreview();
  if (!file) {
    showProfileImagePreview(auth.currentUser?.photoURL || null);
    setProfileImageMessage('');
    return;
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    profileImageInput.value = '';
    showProfileImagePreview(auth.currentUser?.photoURL || null);
    setProfileImageMessage('Choose a JPG, PNG or WebP image.');
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    profileImageInput.value = '';
    showProfileImagePreview(auth.currentUser?.photoURL || null);
    setProfileImageMessage('The image must be 2 MB or smaller.');
    return;
  }
  pendingProfileImage = file;
  profileImagePreviewUrl = URL.createObjectURL(file);
  showProfileImagePreview(profileImagePreviewUrl);
  profileImageUploadBtn.disabled = false;
  setProfileImageMessage('Preview ready. Upload to publish your new picture.');
});

profileImageUploadBtn.addEventListener('click', async () => {
  const user = auth.currentUser;
  if (!user?.emailVerified || !pendingProfileImage) return;
  profileImageUploadBtn.disabled = true;
  profileImageChooseBtn.disabled = true;
  profileImageRemoveBtn.disabled = true;
  setProfileImageMessage('Preparing and uploading your picture...');
  let uploadedRef = null;
  let profilePhotoSaved = false;
  try {
    const imageBlob = await makeSquareProfileImage(pendingProfileImage);
    const objectPath = `users/${user.uid}/profile/avatar-${Date.now()}.webp`;
    uploadedRef = storageRef(storage, objectPath);
    await uploadBytes(uploadedRef, imageBlob, {
      contentType: 'image/webp',
      cacheControl: 'public,max-age=3600'
    });
    const photoURL = await getDownloadURL(uploadedRef);
    const previousPhotoURL = user.photoURL;
    await updateProfile(user, { photoURL });
    profilePhotoSaved = true;
    renderProfile(user);
    const cleanup = await removePreviousStoredProfileImage(previousPhotoURL, user.uid);
    pendingProfileImage = null;
    profileImageInput.value = '';
    revokeProfileImagePreview();
    showProfileImagePreview(photoURL);
    profileImageRemoveBtn.hidden = false;
    setProfileImageMessage(
      'Your profile picture has been updated.' + (cleanup.remaining ? pendingDeletionMessage(cleanup.remaining) : ''),
      true
    );
  } catch (error) {
    let cleanupNote = '';
    if (uploadedRef && !profilePhotoSaved) {
      const cleaned = await deleteProfileImageObject(uploadedRef.fullPath, user.uid);
      const remaining = readPendingProfileImageDeletions(user.uid).length;
      if (!cleaned && remaining) cleanupNote = pendingDeletionMessage(remaining);
    }
    setProfileImageMessage((error?.message || 'Unable to upload your picture. Please try again.') + cleanupNote);
  } finally {
    profileImageUploadBtn.disabled = !pendingProfileImage;
    profileImageChooseBtn.disabled = false;
    profileImageRemoveBtn.disabled = false;
  }
});

profileImageRemoveBtn.addEventListener('click', async () => {
  const user = auth.currentUser;
  if (!user?.emailVerified || !user.photoURL) return;
  profileImageRemoveBtn.disabled = true;
  profileImageChooseBtn.disabled = true;
  profileImageUploadBtn.disabled = true;
  setProfileImageMessage('Removing your profile picture...');
  const previousPhotoURL = user.photoURL;
  try {
    await updateProfile(user, { photoURL: null });
    renderProfile(user);
    const cleanup = await removePreviousStoredProfileImage(previousPhotoURL, user.uid);
    pendingProfileImage = null;
    profileImageInput.value = '';
    revokeProfileImagePreview();
    showProfileImagePreview(null);
    profileImageRemoveBtn.hidden = true;
    setProfileImageMessage(
      'Your profile picture has been removed.' + (cleanup.remaining ? pendingDeletionMessage(cleanup.remaining) : ''),
      true
    );
  } catch (error) {
    setProfileImageMessage(error?.message || 'Unable to remove your picture. Please try again.');
    showProfileImagePreview(user.photoURL || null);
  } finally {
    profileImageRemoveBtn.disabled = false;
    profileImageChooseBtn.disabled = false;
  }
});

editUsernameBtn.addEventListener('click', () => {
  closeProfileMenu();
  openProfileEditor();
});

editUsernameDialog.addEventListener('cancel', event => {
  if (usernameSetupRequired) event.preventDefault();
});

editUsernameDialog.addEventListener('close', () => {
  pendingProfileImage = null;
  profileImageInput.value = '';
  revokeProfileImagePreview();
});

cancelUsernameChange.addEventListener('click', () => {
  if (usernameSetupRequired) return;
  editUsernameDialog.close();
  editUsernameForm.reset();
  usernameChangeMessage.textContent = '';
  usernameChangeMessage.classList.remove('is-success');
});

function setUsernameMessage(message, success = false) {
  usernameChangeMessage.textContent = message;
  usernameChangeMessage.classList.toggle('is-success', success);
}

changePasswordBtn.addEventListener('click', () => {
  if (changePasswordBtn.hidden) return;
  closeProfileMenu();
  changePasswordForm.reset();
  resetPasswordVisibility();
  passwordChangeMessage.textContent = '';
  passwordChangeMessage.classList.remove('is-success');
  changePasswordDialog.showModal();
  currentPasswordInput.focus();
});

cancelPasswordChange.addEventListener('click', () => {
  changePasswordDialog.close();
  changePasswordForm.reset();
  resetPasswordVisibility();
  passwordChangeMessage.textContent = '';
  passwordChangeMessage.classList.remove('is-success');
});

function setPasswordMessage(message, success = false) {
  passwordChangeMessage.textContent = message;
  passwordChangeMessage.classList.toggle('is-success', success);
}

changePasswordForm.addEventListener('submit', async event => {
  event.preventDefault();

  const currentPassword = currentPasswordInput.value;
  const newPassword = newPasswordInput.value;
  const confirmPassword = confirmNewPasswordInput.value;

  if (newPassword.length < 8) {
    setPasswordMessage('The new password must contain at least 8 characters.');
    return;
  }
  if (newPassword !== confirmPassword) {
    setPasswordMessage('The new password and confirmation do not match.');
    return;
  }
  if (currentPassword === newPassword) {
    setPasswordMessage('Choose a new password different from the current one.');
    return;
  }

  const user = auth.currentUser;
  if (!user || !user.email) {
    setPasswordMessage('Your session is unavailable. Please sign in again.');
    return;
  }

  passwordChangeSubmit.disabled = true;
  setPasswordMessage('');
  showPasswordAuthLoading();
  try {
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await updatePassword(user, newPassword);
    changePasswordForm.reset();
    setPasswordMessage('Your password has been changed successfully.', true);
  } catch (error) {
    const messages = {
      'auth/invalid-credential': 'Your current password is incorrect.',
      'auth/wrong-password': 'Your current password is incorrect.',
      'auth/weak-password': 'Please choose a stronger password.',
      'auth/requires-recent-login': 'Please sign in again before changing your password.',
      'auth/network-request-failed': 'Network error. Check your connection and try again.'
    };
    setPasswordMessage(messages[error?.code] || 'Unable to change the password. Please try again.');
  } finally {
    passwordChangeSubmit.disabled = false;
    hidePasswordAuthLoading();
  }
});

editUsernameForm.addEventListener('submit', async event => {
  event.preventDefault();

  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    setUsernameMessage('Your session is unavailable. Please sign in again.');
    return;
  }

  const newUsername = editUsernameInput.value.trim();
  const newFullName = editFullNameInput.value.trim().replace(/\s+/gu, ' ');
  const usernameValidation = validateUsername(newUsername);
  if (!usernameValidation.valid) {
    setUsernameMessage(usernameValidation.message);
    editUsernameInput.focus();
    return;
  }
  if (newFullName.length < 2 || newFullName.length > 60) {
    setUsernameMessage('Enter a full name between 2 and 60 characters.');
    editFullNameInput.focus();
    return;
  }

  if (usernameValidation.username === currentUserProfile?.usernameLower &&
      newFullName === (currentUserProfile?.fullName || user.displayName || '').trim()) {
    setUsernameMessage('Your profile is already up to date.', true);
    return;
  }

  usernameChangeSubmit.disabled = true;
  editUsernameDialog.setAttribute('aria-busy', 'true');
  setUsernameMessage('Saving your profile and reserving your username...');
  const previousDisplayName = user.displayName || '';
  try {
    await updateProfile(user, { displayName: newFullName });
    try {
      currentUserProfile = await claimUsername(user, usernameValidation.username, newFullName);
    } catch (claimError) {
      await updateProfile(user, { displayName: previousDisplayName }).catch(() => {});
      throw claimError;
    }
    renderProfile(user);

    // Keep the existing weekly leaderboard identity in sync; profile saving does not
    // depend on the optional leaderboard refresh succeeding.
    try {
      const { syncLeagueDisplayName } = await import('../game/league-service.js');
      await syncLeagueDisplayName(newFullName, user.uid);
    } catch (error) {
      console.warn('Profile saved, but the weekly leaderboard identity could not be refreshed:', error);
    }

    editUsernameInput.value = currentUserProfile.usernameLower;
    editFullNameInput.value = newFullName;
    setUsernameMessage('Your profile has been updated successfully.', true);
    if (usernameSetupRequired) {
      usernameSetupRequired = false;
      editUsernameDialog.close();
    }
  } catch (error) {
    const messages = {
      'auth/network-request-failed': 'Network error. Check your connection and try again.',
      'auth/user-token-expired': 'Your session has expired. Please sign in again.',
      'auth/invalid-user-token': 'Your session is no longer valid. Please sign in again.',
      'auth/user-not-found': 'Your account could not be found. Please sign in again.'
    };
    setUsernameMessage(messages[error?.code] || error?.message || 'Unable to update your profile. Please try again.');
  } finally {
    usernameChangeSubmit.disabled = false;
    editUsernameDialog.removeAttribute('aria-busy');
  }
});


function setDeleteAccountMessage(message, success = false) {
  deleteAccountMessage.textContent = message;
  deleteAccountMessage.classList.toggle('is-success', success);
}
function setDeleteAccountLoading(loading) {
  deleteAccountLoading.hidden = !loading;
  deleteAccountDialog.setAttribute('aria-busy', String(loading));
  deleteAccountSubmit.disabled = loading;
  cancelDeleteAccount.disabled = loading;
}
deleteAccountBtn.addEventListener('click', () => {
  closeProfileMenu();
  const user = auth.currentUser;
  if (!user) return;
  deleteAccountPassword.hidden = !user.providerData.some(p => p.providerId === 'password');
  deleteAccountPassword.querySelector('input').required = !deleteAccountPassword.hidden;
  deleteAccountConfirmation.value = '';
  deleteAccountForm.reset();
  setDeleteAccountMessage('');
  deleteAccountDialog.showModal();
});
cancelDeleteAccount.addEventListener('click', () => {
  if (deleteAccountDialog.getAttribute('aria-busy') === 'true') return;
  deleteAccountDialog.close();
  deleteAccountForm.reset();
  setDeleteAccountMessage('');
});
deleteAccountForm.addEventListener('submit', async event => {
  event.preventDefault();
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    setDeleteAccountMessage('Your session is unavailable. Sign in again before deleting your account.');
    return;
  }
  if (deleteAccountConfirmation.value.trim() !== 'DELETE') {
    setDeleteAccountMessage('Type DELETE exactly to confirm permanent account deletion.');
    deleteAccountConfirmation.focus();
    return;
  }
  setDeleteAccountLoading(true);
  setDeleteAccountMessage('Re-authenticating your account...');
  try {
    const providers = user.providerData.map(p => p.providerId);
    if (providers.includes('password')) {
      const password = deleteAccountPassword.querySelector('input').value;
      if (!password) throw new Error('Enter your current password to continue.');
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    } else if (providers.includes('google.com')) {
      await reauthenticateWithPopup(user, googleProvider);
    } else {
      throw new Error('This sign-in method cannot re-authenticate in this browser. Sign out and sign in again, then retry.');
    }
    setDeleteAccountMessage('Securely deleting your account and associated learning data...');
    const idToken = await user.getIdToken(true);
    const response = await fetch(`${RAZORPAY_API_BASE_URL}/api/account/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ confirmation: 'DELETE' })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.deleted) {
      throw new Error(result.error || 'The account could not be deleted. Your sign-in account is still active.');
    }
    const uid = user.uid;
    deactivateProgressUser();
    try {
      localStorage.removeItem(`dcl.v2.user.${uid}`);
      localStorage.removeItem(pendingProfileImageDeletionKey(uid));
      pendingProfileImageDeletions.clear();
    } catch {}
    // Leave unrelated session and guest-mode state untouched.
    deleteAccountDialog.close();
    authScreenRequested = false;
    await signOut(auth);
    window.location.hash = '#/';
    // Firebase's auth-state listener switches to guest mode after sign-out.
  } catch (error) {
    const messages = {
      'auth/wrong-password': 'The current password is incorrect.',
      'auth/invalid-credential': 'The current password is incorrect.',
      'auth/requires-recent-login': 'Please sign in again, then retry account deletion.',
      'auth/popup-closed-by-user': 'Google re-authentication was cancelled.',
      'auth/network-request-failed': 'Network error. Check your connection and try again.'
    };
    setDeleteAccountMessage(messages[error?.code] || error.message || 'Unable to delete your account. Please try again.');
  } finally {
    setDeleteAccountLoading(false);
  }
});

logoutBtn.addEventListener('click', async () => {
  logoutBtn.disabled = true;
  closeProfileMenu();
  showAppAuthLoading('Signing you out...');
  try {
    // Flush this account's latest progress before the Firebase session is cleared.
    await flushProgressSync();
    authScreenRequested = false;
    await signOut(auth);
    hideAppAuthLoading();
    // onAuthStateChanged restores the guest-local snapshot and returns to the learning app.
  } catch (error) {
    hideAppAuthLoading();
    setMessage(friendlyError(error));
  } finally {
    logoutBtn.disabled = false;
  }
});

// Remove the old client-only demo flags so they cannot unlock the application.
sessionStorage.removeItem('bitsecure.demo-session');
localStorage.removeItem('bitsecure.demo-remembered');
localStorage.removeItem('bitsecure.demo-accounts');

onAuthStateChanged(auth, async user => {
  if (user?.emailVerified) {
    currentUserProfile = null;
    // Keep the loader visible while the account's cloud/local progress is restored.
    showAuthLoading('Restoring your learning progress...');
    try {
      await activateProgressForUser(user.uid);
      currentUserProfile = await getUserProfile(user.uid);
    } catch (error) {
      // A progress-sync issue should not leave authentication stuck behind a spinner.
      console.warn('Unable to fully restore learning progress or profile:', error);
    }

    // Auth events can overlap while a slow Firestore request is in flight. Do not display stale
    // progress if the user signed out or changed accounts before this restore finished.
    if (auth.currentUser?.uid !== user.uid || !auth.currentUser?.emailVerified) return;
    showApp(user);
    if (!currentUserProfile?.usernameLower) openProfileEditor({ required: true });
    return;
  }

  // Unverified accounts stay on the requested sign-in screen. A normal signed-out visitor
  // enters guest mode instead of being forced back to authentication.
  deactivateProgressUser();
  if (authScreenRequested) {
    hideAuthLoading();
    loginScreen.hidden = false;
    appScreen.hidden = true;
    return;
  }
  hideAuthLoading();
  void showGuestApp();
});
