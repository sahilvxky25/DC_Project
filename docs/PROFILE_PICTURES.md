# Profile pictures

BitSecure profile pictures are public so they can be displayed alongside usernames in profile and social experiences.

## Behaviour

- Signed-in, email-verified users can upload, replace, or remove their profile picture from **Profile → Edit Profile**.
- JPG, PNG, and WebP source images are accepted up to 2 MB.
- Images are center-cropped to a 512 × 512 square and converted to WebP before upload.
- The processed image is stored at `users/{uid}/profile/avatar-{timestamp}.webp`.
- The Firebase Authentication `photoURL` is updated after a successful upload. The previous BitSecure-owned Storage object is then removed.
- Removing a picture clears the Authentication `photoURL` and deletes the corresponding BitSecure-owned Storage object. If deletion fails, the object path is retained in account-scoped local storage and retried the next time the profile editor opens; the new/cleared `photoURL` is not reverted. Provider-hosted Google photo URLs are never deleted.
- Account deletion removes every object under `users/{uid}/profile/` in the Cloudflare Worker before deleting the Firestore tree or Firebase Auth account. If Storage cleanup fails, account deletion stops and the account remains active so the user can retry.
- Storage read access is public by design. Upload, replacement, and deletion are restricted to the matching authenticated UID.

## Deploy Firebase Storage rules

This repository does not currently contain a Firebase CLI deployment configuration. Publish the complete `storage.rules` file manually:

1. Open the [Firebase Console](https://console.firebase.google.com/) and select the BitSecure project.
2. Open **Storage → Rules**.
3. Replace the rules with the contents of the repository's `storage.rules` file.
4. Publish the rules.
5. Confirm that Firebase Storage is enabled for the project and that the configured storage bucket in `js/auth/firebase-client.js` matches the project.
6. Sign in with a verified account and test upload, replacement, removal, a rejected unsupported file, and a rejected file larger than 2 MB.

Do not publish permissive test-mode rules. Without these rules, profile-picture uploads will fail with a Storage permission error.


## Cloudflare Worker account-deletion permissions

The Worker uses its Firebase service account to list and delete profile-image objects. Grant that service account **Storage Object Admin** (`roles/storage.objectAdmin`) on the BitSecure Storage bucket, and configure the Worker variable `FIREBASE_STORAGE_BUCKET` to the exact bucket name shown in Firebase Console → Storage. For this project the current bucket is `bit-7ce8a.firebasestorage.app`. The Worker defaults to that bucket when the variable is omitted.
