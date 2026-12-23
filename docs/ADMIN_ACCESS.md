# NIMBUS Administrator Access

## Authentication model

NIMBUS uses a **single-administrator password login**, not the old operator-issued bearer-token workflow.

- The administrator signs in through the Admin Login page using a password.
- On first initialization only, the Worker compares the submitted password with the server-side `ADMIN_BOOTSTRAP_PASSWORD` secret. It then hashes the password with PBKDF2-HMAC-SHA256 using a fresh random salt and stores the credential in the `GameCoordinator` Durable Object's SQLite storage.
- After initialization, `ADMIN_BOOTSTRAP_PASSWORD` is ignored. Subsequent sign-ins are checked against the stored password hash.
- The Worker creates a signed opaque session cookie named `nimbus_admin_session`. The cookie is HttpOnly and is validated against a server-side session record; only the SHA-256 hash of the cookie value is stored in Durable Object SQLite.
- Session lifetime is 8 hours. Logout revokes the server-side session and clears the cookie. Changing the password invalidates existing sessions and requires the administrator to sign in again.

Students do not use administrator credentials.

## Password requirements and protections

The current password policy requires:

- 12–128 characters.
- At least two character classes (uppercase, lowercase, numbers, symbols).
- At least four distinct characters.
- No known common weak passwords.

Passwords are stored as salted PBKDF2-HMAC-SHA256 hashes (100,000 iterations in the current implementation), never as plaintext. Login failures are rate-limited: the implementation tracks per-IP and global failures and applies a 15-minute lockout after the configured threshold (5 failures per IP or 20 globally within the rate window).

## First-time local setup

1. Create a strong, unique local administrator bootstrap password (at least 12 characters and compliant with the policy).
2. Create `worker/.dev.vars` (gitignored) with:
   ```dotenv
   ADMIN_AUTH_SECRET=replace-with-a-long-random-session-signing-secret
   ADMIN_BOOTSTRAP_PASSWORD=replace-with-a-strong-local-bootstrap-password
   ```
3. Start the Worker locally from `worker/`:
   ```bash
   npx wrangler dev --port 8787
   ```
4. Open the local NIMBUS Admin Login page and sign in with the bootstrap password.
5. After first successful initialization, change the password from the administrator password settings. The bootstrap secret is not used again after the credential row has been initialized.

The `ADMIN_AUTH_SECRET` signs and verifies the HttpOnly session cookie. It is not the administrator password and must never be entered in the login form.

## Production secret setup

The production Worker requires two separate encrypted secrets:

- `ADMIN_AUTH_SECRET`: long random secret used to sign and verify session cookies.
- `ADMIN_BOOTSTRAP_PASSWORD`: one-time initial password used only if no administrator credential has yet been initialized.

Set these only through the approved Cloudflare Worker secret workflow. Do not put secret values in `wrangler.toml`, source control, frontend variables, logs, or browser storage.

Before setting or replacing production secrets, inspect the deployed Worker configuration and coordinate with the project owner. **Do not overwrite an existing production `ADMIN_AUTH_SECRET` casually**: changing it invalidates existing signed session cookies. Do not replace `ADMIN_BOOTSTRAP_PASSWORD` after the administrator credential has already been initialized; it will not reset the stored password.

For a first-time production bootstrap, ensure the bootstrap password is available only to the authorised administrator, initialize the password once, then change it through the Admin UI. Retain the session-signing secret securely for ongoing session verification.

## Login, logout and password changes

- Sign in: submit the administrator password through `POST /api/admin/login`.
- Session check: the frontend uses `GET /api/admin/me` and the bootstrap endpoint with the HttpOnly cookie.
- Logout: `POST /api/admin/logout` revokes the current session and clears the cookie.
- Change password: `POST /api/admin/change-password` requires the current password and a confirmed new password. The Worker applies the password policy, updates the stored hash, invalidates sessions, and clears the current cookie.

The browser does not need to display or store a bearer token for administrator sign-in. The repository still contains a signed-token utility used by host-side authorization code, but it is separate from the browser Admin Login flow. Do not use `npm run admin:token` as a way to sign in to the Admin Login page.

## Implementation references

- Password hashing, policy and signed cookie helpers: `worker/src/auth/admin-auth.ts`.
- Login, logout, session and password-change routes: `worker/src/worker-entry.ts`.
- Credential initialization, persistent sessions, rate limiting and password updates: `worker/src/durable-objects/game-coordinator.ts`.
- Frontend login and password-management UI: `frontend/src/pages/AdminAccessPage.tsx`.
