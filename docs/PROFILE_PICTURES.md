# Profile pictures

BitSecure profile pictures are public so they can be displayed alongside usernames in profile and social experiences.

## Behaviour

- Signed-in, email-verified users can upload, replace, or remove their profile picture from **Profile → Edit Profile**.
- JPG, PNG, and WebP source images are accepted up to 2 MB.
- Images are center-cropped to a 512 × 512 square and converted to WebP before upload.
- The processed image is stored at `users/{uid}/profile/avatar-{timestamp}.webp`.
- The Firebase Authentication `photoURL` is updated after a successful upload. The previous BitSecure-owned Storage object is then removed.
- Removing a picture clears the Authentication `photoURL` and deletes the corresponding BitSecure-owned Storage object. Provider-hosted Google photo URLs are never deleted.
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
