# DC_Project live iterative DNS service

This hosted Cloudflare Worker performs real iterative DNS lookups. It starts at a DNS root server, follows TLD referrals, follows authoritative referrals, and returns actual response records and TTLs.

## Does a learner need Python or local software?

No. Learners open DC_Project, select Application Layer > DNS > Live iterative DNS, enter a domain, and click Run real lookup. No Python, terminal, local agent, or local server is required on their device.

The Worker is a hosted service and must be deployed once by the project owner. The static frontend calls its HTTPS endpoint.

## Deploy once using the Cloudflare dashboard

1. Sign in to Cloudflare and open Workers & Pages.
2. Open the existing Worker named `dc-project-live-dns`.
3. Deploy the complete contents of `src/index.js` from this folder.
4. The existing BitSecure Worker URL is `https://dc-project-live-dns.sahilpatra274.workers.dev`.
5. Open DC_Project > Application Layer > DNS > Live iterative DNS and use that URL as the Hosted resolver URL.

The Worker exposes GET `/health` and GET `/trace?name=google.com&type=A`. It uses Cloudflare outbound TCP sockets to contact DNS servers on TCP port 53. Documentation: https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/.

## Razorpay + Firestore contribution API

The same Worker exposes these routes:

- `POST /api/create-order`: creates a Razorpay INR order and stores an initial `created` contribution record in Firestore. Request amount is integer paise; accepted range is ₹1–₹1,00,000.
- `POST /api/verify-payment`: verifies the Razorpay checkout HMAC signature, confirms the order was created by BitSecure, fetches the payment from Razorpay, checks order ID/amount/currency and requires `captured` status before marking the contribution captured.
- `POST /api/razorpay-webhook`: verifies the webhook HMAC against the raw request body and handles `payment.captured`, `payment.failed`, and `refund.processed`. Event IDs are stored to prevent duplicate processing.

### Exact Razorpay webhook URL

Configure this URL in Razorpay Dashboard → Account & Settings → Webhooks:

```text
https://dc-project-live-dns.sahilpatra274.workers.dev/api/razorpay-webhook
```

**Do not use the Vercel site URL for the webhook.** The payment API and webhook handler run on the Cloudflare Worker, not as Vercel serverless functions. The Vercel site calls the Worker for checkout/order operations, but Razorpay sends webhook events directly to the Worker.

Subscribe to these events:

- `payment.captured`
- `payment.failed`
- `refund.processed`

Do not add `order.paid` unless the Worker is updated to handle it explicitly.

### Required Cloudflare Worker secrets

Add these in Cloudflare Workers & Pages → `dc-project-live-dns` → Settings → Variables and Secrets. Store them as secrets:

- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `RAZORPAY_WEBHOOK_SECRET` — must exactly match the secret configured for this Razorpay webhook.
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`

**The webhook secret belongs in Cloudflare Worker secrets, not Vercel Environment Variables**, because Razorpay posts to the Worker URL. Never commit any of these values to GitHub or expose them in browser JavaScript.

### Required Worker variables

- `FIREBASE_PROJECT_ID=bit-7ce8a`
- `ALLOWED_ORIGINS=https://bitsecure-ten.vercel.app`

Use the exact deployed site origin(s); do not use a wildcard in production. Keep service-account private keys and Razorpay secrets in Cloudflare secrets, never in the frontend or repository. Publish the root `firestore.rules` file so browser clients cannot access the contribution collections.

The Support Us frontend reads the public Worker origin from `js/app/support-config.js`. The UPI QR remains available alongside Razorpay Checkout. Direct QR payments are not automatically confirmed by BitSecure. The Support Us page does not expose a contribution dashboard; Firestore records are retained for backend payment verification and reconciliation.

For Firebase service-account permissions, Razorpay webhook setup, test checklist and production cutover steps, follow [docs/PAYMENTS_SETUP.md](../docs/PAYMENTS_SETUP.md).

## Important notes

- The existing simulated DNS lookup, cache clock, recursive/iterative teaching mode, message-byte explorer and record-type guide remain available.
- Live mode shows actual DNS referrals and returned records. It does not fabricate root/TLD/authoritative steps from a recursive DoH answer.
- DNS infrastructure or hosting network policies can cause individual traces to fail. The interface displays the returned error.
- Add Cloudflare rate limiting/WAF protections to public payment endpoints and monitor Worker usage. CORS is not a security boundary.


## Account deletion API

The Worker exposes `POST /api/account/delete`. The authenticated frontend must first re-authenticate the user (password or Google), then send a fresh Firebase ID token as a Bearer token and the exact confirmation value `DELETE`. The Worker verifies the token against Firebase Authentication, removes the account's Firestore documents and nested subcollections, removes league member entries without deleting other learners' data, anonymizes matching contribution records for reconciliation, and finally deletes the Firebase Authentication account.

Add the browser Firebase Web API key as the Worker secret `FIREBASE_WEB_API_KEY` (Firebase Console → Project settings → General → Your apps). This is the public web API key used by the Identity Toolkit REST API; storing it as a Worker secret keeps the deletion endpoint configuration centralized. Keep `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` as existing Worker secrets. Never send service-account credentials to the browser.

If deletion reports an error, do not manually remove Firestore records: retry from the still-authenticated account after the underlying service/configuration issue is fixed.


## Cloudflare Turnstile — server-enforced Firebase authentication

BitSecure protects email/password registration and password-reset requests with Cloudflare Turnstile. The important enforcement point is the Worker: it verifies the single-use Turnstile token with Cloudflare Siteverify and then performs the protected Firebase Authentication operation itself. The browser does not create accounts or send reset emails directly.

### Protected Worker routes

- `POST /api/auth/signup`: accepts `email`, `password`, and the Turnstile `token`. The Worker verifies the token's success, the expected widget action (`account_security`), and the hostname allowlist. Only after all checks pass does it call Firebase Identity Toolkit `accounts:signUp`. The browser then signs in to the newly created account with the Firebase SDK so the app can establish its normal client session. That browser sign-in cannot create the account.
- `POST /api/auth/password-reset`: accepts `email` and the Turnstile `token`. After the same server-side verification, the Worker calls Firebase Identity Toolkit `accounts:sendOobCode` with `PASSWORD_RESET`. The browser no longer calls `sendPasswordResetEmail`.
- There is no standalone `/api/verify-turnstile` success endpoint. A browser-side verification response is not used as authorization for either operation.

**Enforcement boundary:** this guarantees that BitSecure's registration and password-reset flows cannot carry out those operations through the site without a valid token accepted by the Worker. Firebase's Web API key is necessarily public to browser clients, so an independent caller could still attempt to call Firebase's public Identity Toolkit endpoints directly. For project-wide protection against those independent callers, configure Firebase App Check for Authentication as an additional control. Firebase's Auth App Check enforcement covers operations including `SignUp` and `GetOobCode`, but it also affects other Authentication operations (including sign-in); pilot it before enforcing. App Check is separate from Turnstile and does not replace the Worker checks.

Both routes fail closed if the Turnstile secret, hostname allowlist, or Firebase Web API key is missing, or if Cloudflare does not confirm the submitted token. Password-reset responses do not reveal whether an email address has an account.

### Required Cloudflare Worker secrets and variables

Configure these in Cloudflare Workers & Pages → `dc-project-live-dns` → Settings → Variables and Secrets:

- Secret `TURNSTILE_SECRET_KEY`: the Turnstile secret key. Set it with `wrangler secret put TURNSTILE_SECRET_KEY`; never commit the real value.
- Secret `FIREBASE_WEB_API_KEY`: the Firebase Web API key from Firebase Console → Project settings → General → Your apps. This is already used by the account-deletion endpoint and is also required by the Worker-side signup and password-reset routes. Keep it configured as a Worker secret; do not place it in a request body.
- Variable `TURNSTILE_ALLOWED_HOSTNAMES`: comma-separated exact hostnames accepted from Siteverify, for example `bitsecure-ten.vercel.app`. At least one hostname is required; an empty allowlist fails closed.
- Variable `ALLOWED_ORIGINS` (or the existing `ALLOWED_ORIGIN`): include the exact website origin, for example `https://bitsecure-ten.vercel.app`. CORS is not an authorization boundary.

The existing `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` settings remain in use for the Firestore/account-deletion operations. Never expose service-account credentials in the browser or commit them to GitHub.

### Frontend setup

The public Turnstile site key is configured as `TURNSTILE_SITE_KEY` in `js/auth/login.js`. It must belong to the same Turnstile widget as the Worker secret and include each production hostname. The frontend sends the token together with the signup/reset request to the Worker; it does not treat a browser verification response as proof.

For local Wrangler development, copy `.dev.vars.example` to an untracked `.dev.vars` file and set a matching Turnstile test site key/secret pair and hostname allowlist. Do not commit `.dev.vars`.

### Verification checklist

1. With no Turnstile token, direct calls to either protected Worker route must fail and must not create an Auth account or send a reset email.
2. With an invalid, expired, reused, or wrong-host token, both routes must fail before calling Firebase.
3. With a valid token, signup must create the Firebase account on the Worker; the frontend then signs in and continues the existing profile/verification flow.
4. With a valid token, password reset must be sent by the Worker. A non-existent email should receive the same generic browser message as an existing email.
5. Remove/disable the Worker Turnstile secret or Firebase Web API key in a test environment and confirm both protected operations fail closed.
