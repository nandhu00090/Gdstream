# Onyx Worker deployment

These are independent module Workers. Build from the repository root so both bundles include
the shared Firebase verifier. Use the appropriate config path with Wrangler on each project.
Watch the project's folder and workers/shared/ for changes. No deployment credentials belong in Git.

**Rollout requirement:** v1.9.107 attaches a Firebase ID token only to the library origin.
Its TMDB requests send a query key for metadata and no credentials for images. Keep the
TMDB production route unchanged until clients can send the Firebase bearer header to the
exact proxy origin on both paths. The Worker ignores client API keys. Anonymous calls get 401.

## Cloudflare Variables and Secrets

Use encrypted secrets for credentials, keys, root IDs and user lists. Use plain text for
the project ID. JSON lists can be supplied as JSON text. Configure both Workers separately.

| Both Workers | Value |
| --- | --- |
| FIREBASE_PROJECT_ID | Exact Firebase project ID used for audience and issuer |
| FIREBASE_ALLOWED_UIDS | Nonempty JSON array of permitted Firebase UID strings. No wildcard |

| movies-and-series | Value |
| --- | --- |
| DRIVE_ROOT_IDS | Ordered JSON array of Drive folder or shared drive ID strings. Keep the existing order |
| WORKER_SHIELD_TOKEN | Same value as the Android build secret. Required on native POST requests |
| CRYPTO_BASE_KEY | Existing crypto_base_key text, 16, 24 or 32 UTF-8 bytes for legacy AES links |
| HMAC_BASE_KEY | Existing hmac_base_key text for cached signed links and opaque IDs |
| GOOGLE_CLIENT_ID | Drive OAuth client ID |
| GOOGLE_CLIENT_SECRET | Drive OAuth client secret |
| GOOGLE_REFRESH_TOKEN | Primary Drive OAuth refresh token |
| GOOGLE_REFRESH_TOKEN_2, GOOGLE_REFRESH_TOKEN_3, … | Optional backup secrets, one refresh token per account. GDRIVE_REFRESH_TOKEN_2, GDRIVE_REFRESH_TOKEN_3, … are also accepted |
| GOOGLE_EXTRA_REFRESH_TOKENS | Optional JSON array of additional refresh tokens with the same root access |
| GOOGLE_SERVICE_ACCOUNTS | Optional nonempty JSON array of service account objects with client_email and private_key. Replaces the OAuth settings above |

| onyx-tmdb-proxy | Value |
| --- | --- |
| TMDB_READ_TOKEN | Preferred TMDB API read access token, without a bearer prefix |
| TMDB_API_KEY | Alternative TMDB v3 key if the read token is absent |

Set numbered secrets on the **movies-and-series** Worker in Cloudflare. Use refresh tokens
issued to the same OAuth client. The primary is tried first, then numbered backups in
numeric order (gaps allowed), then the JSON list. Repeated tokens are used only once.
If service accounts are configured, they retain their round-robin starting order.

Each Worker isolate caches access tokens and shares pending exchanges per credential.
Drive quota responses (403 or 429), 403s without a usable reason, and OAuth 429s
cool down that credential for 30 minutes across files and listings. An explicit
file permission denial still fails immediately. The Worker tries each available
credential at most once per failover, replaying the original method and Range.
If all credentials are cooling down, even with a single account, Retry-After indicates
the earliest recovery. Cooldowns are in memory and can reset on a cold start.

Each Drive identity must be able to read every configured root. The library is read-only.
Native login acknowledges a verified Firebase session and shield. Legacy site passwords,
root users, anonymous links, cookie sessions, Drive copy operations and dashboard HTML
are retired. Root zero merges the configured roots. Search is scoped to their immediate
children. New links use authenticated paths. Cached download.aspx links also require their
existing MAC and unexpired timestamp. Rotating legacy keys invalidates those cached links.

## Checks before connecting Git

Run these from the repo root. The scan reports rule names and locations only.

    node workers/check-secrets.cjs
    npx jest --runInBand --runTestsByPath workers/__tests__/security.test.js
    npx wrangler deploy --dry-run --config workers/movies-and-series/wrangler.toml
    npx wrangler deploy --dry-run --config workers/onyx-tmdb-proxy/wrangler.toml

Check staging with an allowed account before switching production traffic. Test a multi-page
folder, a range near the end of an ISO, a seek, a stale token, TMDB metadata and images.
Do not log request URLs, headers or upstream error bodies. Keep dashboard exports out of Git.
