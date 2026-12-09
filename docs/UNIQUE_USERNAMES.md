# Unique usernames

BitSecure keeps a learner's full name separate from their unique username.

## Username policy

- 3–20 characters.
- ASCII letters, digits, and underscores only.
- Case-insensitive: `Sahil_25` and `sahil_25` are the same username.
- A username is reserved globally in the Firestore `usernames` collection.
- Guests do not need a username.
- Email/password sign-up reserves a username before sending the verification email.
- Google users and existing accounts without a username are prompted to claim one after sign-in.

## Firestore data model

The root `users/{uid}` document stores identity fields only:

```js
{
  fullName: "Sahil Patra",
  username: "sahil_patra",
  usernameLower: "sahil_patra",
  createdAt: Timestamp,
  updatedAt: Timestamp
}
```

The `usernames/{usernameLower}` document reserves the normalized username:

```js
{
  uid: "Firebase Auth UID",
  username: "sahil_patra",
  updatedAt: Timestamp
}
```

The reservation and user identity document are written in one Firestore transaction. Firestore Security Rules require both documents to agree, so concurrent claims cannot reserve the same username. A rename creates the new reservation, updates the profile, and releases the previous reservation in the same transaction.

## Required deployment step

The repository contains the updated `firestore.rules`. **Publish these rules to the Firebase project before enabling the new signup/profile UI.**

1. Open the Firebase Console for the BitSecure project.
2. Open **Firestore Database → Rules**.
3. Replace the rules with the complete contents of the repository's `firestore.rules` file.
4. Select **Publish**.
5. Test a new email/password signup, a Google first sign-in, a duplicate username claim, and a username change using two separate accounts.

This repository currently does not include a `firebase.json` deployment configuration, so the rules are intended to be published from the Firebase Console unless a deployment configuration is added separately.

## Account deletion

The existing authenticated account-deletion endpoint now reads the user's `usernameLower`, verifies that the matching reservation belongs to that UID, and deletes the reservation before deleting the user's Firestore data and Firebase Authentication account. The Cloudflare Worker already uses the Firebase service account for Firestore cleanup; no additional secret is introduced by this change.

## Existing users

Existing accounts are not assigned a guessed username. On their next verified sign-in, they are asked to choose one. Their full name, email, UID, progress, rewards, bookmarks, and existing league history remain associated with the same Firebase UID. Current weekly leaderboard membership is refreshed with the claimed username when the learner's league is loaded.
