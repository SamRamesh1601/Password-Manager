# Personal Password Manager

A password vault with a **Fastify + MySQL** backend. Accounts are authenticated with an email and master password, and the vault is still **encrypted in the browser** (AES-256-GCM) before it is synced. The server only ever stores ciphertext.

## Documentation

- [Documentation index](docs/README.md) — reading paths and documentation conventions
- [Project Overview](docs/PROJECT_OVERVIEW.md) — product purpose, features, user experience, security at a glance, and deployment options
- [Technical Documentation](docs/TECHNICAL_DOCUMENTATION.md) — architecture, cryptography, API reference, database schema, frontend/backend internals, configuration, deployment, and threat analysis

## Features

- Account creation, sign-in, and sign-out, with tab-scoped auto-restore after a browser refresh (`sessionStorage` auth flag)
- Per-user encrypted vault stored in MySQL via a Fastify REST API
- HttpOnly session cookies, scrypt-hashed login verifiers, rate-limited auth endpoints
- Credential table: add, edit, delete, search, reveal/copy passwords, notes
- Tailwind CSS interface built around a warm "Paper" design-token theme, responsive credential cards on small screens, and a floating row action menu
- Larger, easier-to-read typography plus bigger buttons, inputs, and icon targets for accessibility
- One-click opening of a credential's IP address/host in a new browser tab
- Encrypted JSON import/export
- Automatic migration of a pre-account local (IndexedDB) vault when creating an account with the same master password
- Docker Compose stack: MySQL + API + Nginx (HTTPS, proxies `/api` to the API)

## Architecture

```
Browser (React)
  ├─ master password ─┬─► PBKDF2 (600k) + email salt ─► authKey ─► POST /api/auth/* (login verifier)
  │                   └─► PBKDF2 (600k) + random salt ─► AES-256-GCM vault (never leaves browser in plaintext)
  └─ fetch /api/* ─► Nginx ─► Fastify (server/) ─► MySQL (users, sessions, vaults)
```
Browser (React)
  ├─ master password ─┬─► PBKDF2 (600k) + email salt ─► authKey ─► POST /api/auth/* (login verifier)
  │                   └─► PBKDF2 (600k) + random salt ─► AES-256-GCM vault (never leaves browser in plaintext)
  └─ fetch /api/* ─► Nginx ─► Fastify (server/) ─► MySQL (users, sessions, vaults)
```

- Only the derived `authKey` is sent to the server; the master password never leaves the browser.
- The server hashes the `authKey` again with scrypt before storing it.
- `vaults.envelope` is the encrypted vault blob produced by `src/services/crypto.ts`; the API validates its shape and stores it as-is.

- Only the derived `authKey` is sent to the server; the master password never leaves the browser.
- The server hashes the `authKey` again with scrypt before storing it.
- `vaults.envelope` is the encrypted vault blob produced by `src/services/crypto.ts`; the API validates its shape and stores it as-is.

## Run with Docker Compose

Requirements: Docker.

```bash
cp .env.example .env      # then set MYSQL_ROOT_PASSWORD
docker compose up -d --build
```

Open <https://localhost:8085> (self-signed certificate; accept the browser warning for local development).

Services:

| Service | Container | Notes |
| --- | --- | --- |
| `mysql` | `password-manager-mysql` | MySQL 8.4. Internal port 3306; exposed on `127.0.0.1:${MYSQL_EXPOSED_PORT:-3308}` (default 3308 to avoid clashing with a `dev-mysql` on 3307). Database `password_manager` is created automatically. |
| `api` | `password-manager-api` | Fastify API on internal port 3000. Runs pending SQL migrations at startup. |
| `password-manager` | `password-manager` | Nginx serving the built frontend on 8080/8085 and proxying `/api` to `api:3000`. |

Stop the stack:

```bash
docker compose down
```

## Local development

Requirements: Node.js 22+, npm, and a MySQL 8 server (for example the `dev-mysql` container from the shared dev services on `127.0.0.1:3307`).

1. Install dependencies:

   ```bash
   npm install
   npm run server:install
   ```

2. Configure the API:

   ```bash
   cp server/.env.example server/.env
   ```

   Set `DB_PASSWORD` (the defaults target `127.0.0.1:3307`, user `root`, database `password_manager`). The database is created on first run if it does not exist; you only need a MySQL user that can create databases and tables.

3. Start the API (migrations run automatically on startup):

   ```bash
   npm run server:dev
   ```

   To apply migrations without starting the server: `npm run server:migrate`.

4. Start the frontend in another terminal:

   ```bash
   npm run dev
   ```

   Open <http://localhost:5173>. Vite proxies `/api` to `http://127.0.0.1:3000` (override with `VITE_API_PROXY_TARGET`).

5. Run the API integration tests (uses a separate `password_manager_test` database on the same MySQL server):

   ```bash
   npm run server:test
   ```

## API

All request and response bodies are JSON. Errors use `{ "error": "message" }`.

| Method | Path | Auth | Body | Response |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | — | — | `{ "status": "ok" }` |
| `POST` | `/api/auth/register` | — | `{ "email", "authKey" }` | `201 { "user": { "id", "email" } }` + `pm_session` cookie |
| `GET` | `/api/auth/sessions` | session | — | `200 { sessions: [...] }` (device label, last seen, current flag) |
| `POST` | `/api/auth/sessions/revoke-others` | session + `X-PM-Client: 1` | — | Signs out all other devices |
| `DELETE` | `/api/auth/sessions/:id` | session + `X-PM-Client: 1` | — | Revoke one other session |
| `POST` | `/api/auth/login` | — | `{ "email", "authKey" }` | `200 { "user": { "id", "email" } }` + `pm_session` cookie |
| `POST` | `/api/auth/logout` | cookie | — | `204` |
| `GET` | `/api/auth/me` | cookie | — | `{ "user": { "id", "email" } }` |
| `GET` | `/api/vault` | cookie | — | `{ "vault": <envelope> \| null }` |
| `PUT` | `/api/vault` | cookie | `{ "vault": <envelope> }` | `{ "ok": true }` |

`email` is normalized to lowercase, and `authKey` is a 64-character lowercase hex string derived in the browser. The vault envelope format is validated with a strict JSON schema (`additionalProperties: false`, no coercion, max ciphertext size 8 MB).

## Database

Migrations live in `server/sql/` and are applied in filename order; applied files are tracked in `schema_migrations`. To change the schema, add a new `NNN_description.sql` file — do not edit an applied migration.

| Table | Purpose |
| --- | --- |
| `users` | `id`, unique `email`, scrypt `auth_hash`, timestamps |
| `sessions` | `user_id`, unique SHA-256 `token_hash`, `expires_at`, `created_at` |
| `vaults` | `user_id` (primary key), encrypted `envelope` JSON, timestamps |
| `schema_migrations` | Applied migration filenames |

Deleting a user cascades to their sessions and vault.

## Security notes

- **Zero-knowledge vault:** the vault is encrypted as a whole with AES-256-GCM using a key derived from the master password with PBKDF2-HMAC-SHA-256 (600,000 iterations, random 16-byte salt and 12-byte nonce per save). The server never receives the master password or plaintext credentials.
- **Login verifier:** `authKey = PBKDF2-SHA-256(master password, "personal-password-manager:auth:v1:" + email, 600,000)` as hex. The server hashes it with scrypt (`N=16384, r=8, p=1`, random salt) and compares in constant time. Unknown emails still run a dummy scrypt verification to reduce timing differences.
- **Sessions:** random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` when `COOKIE_SECURE=true`, the default in production). Only the SHA-256 hash of the token is stored. Sessions expire after `SESSION_TTL_DAYS` (default 14) and are revoked on logout.
- **Tab-scoped unlock state:** after sign-in/registration an auth flag (`pm-authenticated`) and the master password are stored in `sessionStorage` for that tab, so a browser refresh restores the credential table directly. `sessionStorage` is cleared when the tab closes; logout removes both keys, and loading the app without the flag revokes the server session and returns to the sign-in screen. Because `sessionStorage` is readable by scripts running in the page, this trades some protection against XSS for refresh persistence.
- **Rate limiting:** `/api/auth/register` and `/api/auth/login` are limited to `AUTH_RATE_LIMIT_MAX` requests per IP per minute (default 20).
- **Over HTTPS:** the Docker setup terminates TLS at Nginx. In any other deployment, serve the app over HTTPS and set `COOKIE_SECURE=true`.
- **MySQL transport:** `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true` is the default so MySQL 8's `caching_sha2_password` works over localhost and the private compose network. For a remote database, disable it and use TLS or a pinned `serverPublicKey`.
- **Limits:** a weak master password can still be brute-forced offline if both the database and a user's vault ciphertext leak. Use a long, unique master password. This remains a personal project and has not been professionally audited.
- **Legacy local vault:** if a pre-account IndexedDB vault exists and decrypts with the master password used during registration, it is uploaded to the new account and removed from IndexedDB. Otherwise it is left untouched.

## Project structure

```
src/                      React frontend (Tailwind CSS v4 with a warm "Paper" design-token theme)
  style.css                   Tailwind import + Paper @theme tokens and base styles
  ui.ts                       Shared Tailwind recipes for buttons, inputs, and alerts
  components/AuthScreen.tsx   Sign in / create account screens
  components/ActionMenu.tsx   Portal-rendered floating row action menu
  components/CredentialDialog.tsx  Add/edit credential dialog
  services/session.ts         sessionStorage auth flag for tab-scoped auto-restore
  services/api.ts             Fetch wrapper for /api
  services/authCrypto.ts      authKey derivation and input validation
  services/crypto.ts          Vault encryption (AES-256-GCM)
  services/storage.ts         Legacy IndexedDB vault reader for migration
server/                   Fastify + MySQL API (separate npm package)
  sql/001_init.sql            Schema migration
  src/app.ts                  Routes, auth, validation
  src/config.ts               Environment configuration
  src/security.ts             scrypt hashing and session tokens
  src/db/migrate.ts           Migration runner (runs on startup)
  test/api.test.ts            Integration tests against MySQL
docs/                     Project overview, technical documentation, and docs index
docker-compose.yml        MySQL + API + Nginx stack
nginx.conf                Static frontend + /api reverse proxy
```


## V2 work in progress

See `docs/V2_PROGRESS.md` for status and `docs/V2_*.md` for design. Nginx now serves a strict Content-Security-Policy and rate-limits `/api/`; HSTS is left commented out in `nginx.conf` because it applies per hostname — enable it for real domains. The client sends `X-PM-Client: 1` on all requests (CSRF guard on V2 routes).

### V2 encryption APIs (checkpoint 3, not yet used by the UI)

| Method | Path | Notes |
| --- | --- | --- |
| `GET`/`PUT` | `/api/keys/me` | Wrapped ECDH P-256 key record (opaque to the server). `PUT` once; `409 KEYS_EXIST` afterwards. |
| `GET`/`PUT` | `/api/vaults/:id/envelope/me` | The caller's HPKE-wrapped vault key. `PUT` initializes a vault (owner only, once). |
| `GET` | `/api/vaults/:id/credentials[/:cid]` | Encrypted records. |
| `PUT` | `/api/vaults/:id/credentials/:cid` | Create with a client UUID (record version 1). |
| `PATCH` | `/api/vaults/:id/credentials/:cid` | Body includes `baseRecordVersion`; `409 VERSION_CONFLICT` if stale. |
| `DELETE` | `/api/vaults/:id/credentials/:cid?baseRecordVersion=n` | `204`. |

Write routes need `X-PM-Client: 1`. Run the browser crypto tests with `npm run test:crypto`.
