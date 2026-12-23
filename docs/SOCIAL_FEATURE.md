# BitSecure Social / Community System

## Access and visibility
- Community search, follower lists and public learner profiles require a signed-in, email-verified Firebase account.
- Guest access is locked.
- Public profile data is readable only by authenticated users.
- Public fields: XP and level, earned badges, completed quiz modules, weekly league tier/rank, and learning streak.
- Email, private account records, quiz answers, learning-event history and private progress documents are never copied into publicProfiles.

## Firestore documents
- `publicProfiles/{uid}`: signed-in-visible profile projection.
- `users/{uid}/following/{targetUid}`: accounts this user follows.
- `users/{uid}/followers/{followerUid}`: accounts following this user.

Following/unfollowing writes both relationship documents in a Firestore transaction. Counts are derived from relationship documents, rather than trusting client-written counters. No self-follow is allowed. Relationship documents are readable to authenticated users so signed-in users can render follower/following lists; writes are restricted to the authenticated follower's UID and paired with the matching reverse edge.

## Username search
Search uses the existing globally unique, lowercase username convention and a Firestore prefix range over `publicProfiles.usernameLower`. Queries are debounced and limited to 20 results.

## Progress projection
The public profile is refreshed from the current user's already-synced progress object when Community/profile screens are opened. League rank is obtained from the existing weekly league service. This is a projection for display, not a trusted leaderboard or anti-cheat system: current client-submitted XP and league scores remain provisional under the existing project architecture.

## Deployment notes
Deploy the updated `firestore.rules` to the existing Firebase project. No new Firebase project, framework, Node runtime or server dependency is introduced. Existing username reservations and owner-only user/progress documents remain in place.
