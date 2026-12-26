# Personal Password Manager — Technical Documentation

> **Document type:** Engineering and operations reference
> **Last reviewed:** 2026-12-27
> **Code baseline:** `feature/mysql-fastify-auth` (PR #3) at commit `80cc36a` plus documentation updates
> **Related documents:** [Documentation index](./README.md) · [Project Overview](./PROJECT_OVERVIEW.md) · [Root README](../README.md)

## Contents

1. [Document scope and system summary](#1-document-scope-and-system-summary)
2. [Architecture](#2-architecture)
3. [Cryptography and identity](#3-cryptography-and-identity)
4. [Backend (`server/`)](#4-backend-server)
5. [Database](#5-database)
6. [Frontend (`src/`)](#6-frontend-src)
7. [API reference](#7-api-reference)
8. [Configuration reference](#8-configuration-reference)
9. [Build, test, and deployment](#9-build-test-and-deployment)
10. [Security model and threat analysis](#10-security-model-and-threat-analysis)
11. [Operations and troubleshooting](#11-operations-and-troubleshooting)
12. [Extending the system](#12-extending-the-system)
13. [Verification checklist and related docs](#13-verification-checklist-and-related-docs)

---

## 1. Document scope and system summary

This document is the technical reference for the current implementation of Personal Password Manager. It covers the React frontend, the Fastify API, the MySQL schema, the authentication and encryption protocols, configuration, deployment, testing, and known security trade-offs.

**System summary**

| Aspect | Implementation |
| --- | --- |
| Product type | Account-based, zero-knowledge personal password vault |
| Frontend | React 18 + TypeScript + Vite 6 + Tailwind CSS v4 |
| Backend | Node.js 22+, Fastify 5, TypeScript, `mysql2` |
| Database | MySQL 8.4 (InnoDB, `utf8mb4`) |
| Encryption | Browser-side Web Crypto API: PBKDF2-HMAC-SHA-256 → AES-256-GCM |
| Authentication | Email + client-derived `authKey`; server stores scrypt hash; `pm_session` HttpOnly cookie |
| Vault storage | One encrypted JSON envelope per user in `vaults.envelope` |
| Deployment | Docker Compose: MySQL + Fastify API + Nginx (TLS, static frontend, `/api` proxy) |
| Local development | Vite on `http://localhost:5173` proxying `/api` to Fastify on `127.0.0.1:3000`; MySQL on `127.0.0.1:3307` |
| Automation | `npm run build`, `npm --prefix server run typecheck`, `npm run server:test` |

**Key terminology**

- **Master password:** the user's secret. It never leaves the browser. It is used to derive both the login verifier and the vault encryption key.
- **Auth key / verifier:** a 64-character lowercase hex string derived from the master password and normalized email. It is sent to the API in place of the master password.
- **Vault envelope:** the JSON object containing KDF metadata, salt, IV, and base64 ciphertext stored in `vaults.envelope`.
- **Session:** a server-side row in `sessions` plus the `pm_session` cookie holding the raw random token.
- **Tab session state:** the `sessionStorage` keys `pm-authenticated` and `pm-session-master-password` that enable refresh restore.

---

## 2. Architecture

### 2.1 Components and trust boundaries

```text
┌────────────────────────────── Browser (untrusted from server's view) ──────────────────────────────┐
│                                                                                                     │
│  React UI (src/App.tsx, components/)                                                                │
│    │                                                                                                │
│    ├─ authCrypto.ts: deriveAuthKey(masterPassword, email) ──────────────► authKey (64 hex chars)    │
│    ├─ crypto.ts: encryptVault/decryptVault (PBKDF2 + AES-GCM) ◄─────────► plaintext vault in memory │
│    ├─ session.ts: sessionStorage auth flag + master password (tab-scoped)                           │
│    └─ api.ts: fetch("/api/...", credentials: "same-origin")                                        │
│                                                                                                     │
└───────────────────────────────────────────────┬─────────────────────────────────────────────────────┘
                                                │ HTTP(S); JSON bodies; pm_session cookie
                                                ▼
┌──────────────────────────── Edge / reverse proxy ────────────────────────────┐
│  Local dev: Vite 6 dev server (port 5173, proxy /api → 127.0.0.1:3000)       │
│  Compose:   Nginx (80 → 301 https://…:8085; 443 TLS; static dist; /api → api)│
└───────────────────────────────────────────────┬──────────────────────────────┘
                                                ▼
┌──────────────────────────── Fastify API (server/src) ───────────────────────┐
│  Trust boundary: authenticates sessions, validates JSON schemas, stores data │
│  Routes: /api/health, /api/auth/*, /api/vault                                │
│  Security: scrypt(authKey), SHA-256(session token), dummy hash for unknown  │
│            emails, strict Ajv validation, rate limit on register/login       │
└───────────────────────────────────────────────┬──────────────────────────────┘
                                                ▼
┌──────────────────────────── MySQL 8.4 ───────────────────────────────────────┐
│  users (id, email, auth_hash, timestamps)                                   │
│  sessions (id, user_id, token_hash, expires_at, created_at)                  │
│  vaults (user_id PK, envelope JSON, timestamps)                              │
│  schema_migrations (name PK, applied_at)                                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Trust assumptions**

- The browser and its Web Crypto implementation are trusted to perform key derivation, encryption, and decryption correctly.
- The API and MySQL are trusted for availability and for enforcing authentication/authorization and data isolation. They are **not** trusted with plaintext credentials or the master password, because neither is ever sent to them.
- The channel between browser and server must be HTTPS outside local development, so the session cookie and encrypted vault/metadata are protected in transit.
- The page origin must not run untrusted scripts: the tab-scoped master password in `sessionStorage` is readable by any script executing on the same origin.

### 2.2 Runtime topologies

| Topology | Browser entry point | Frontend | API | MySQL |
| --- | --- | --- | --- | --- |
| Local development | `http://localhost:5173` | Vite dev server (`npm run dev`, host `0.0.0.0`, port `5173`, strict port) | `npm run server:dev` on `0.0.0.0:3000` | Local MySQL 8, default `127.0.0.1:3307` |
| Docker Compose | `https://localhost:8085` (port `8080` redirects) | Nginx container serving `dist/` | `api` container on internal `3000` (not published to host) | `mysql` container on internal `3306`, published on `127.0.0.1:3308` by default |

In local development, Vite proxies `/api` to `VITE_API_PROXY_TARGET` (default `http://127.0.0.1:3000`) with `changeOrigin: true`. In Compose, Nginx proxies `/api/` to `http://api:3000` and adds `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`, and `Host` headers. There is no CORS configuration in the API; the frontend and API are expected to be served from the same origin.

### 2.3 Repository map

| Path | Purpose |
| --- | --- |
| `index.html` | Vite entry HTML (`lang="en"`, theme color `#f3efe6`, title "Vault — Personal Password Manager") |
| `src/main.tsx` | Mounts `<App />` in React Strict Mode and imports `style.css` |
| `src/App.tsx` | Application state machine, auth/session orchestration, vault CRUD/search/import/export, responsive table/cards |
| `src/style.css` | Tailwind CSS import, Paper `@theme` tokens, base element styles |
| `src/ui.ts` | Shared Tailwind class recipes for buttons, inputs, labels, icon buttons, alerts |
| `src/components/AuthScreen.tsx` | Sign-in / create-account form |
| `src/components/CredentialDialog.tsx` | Portal-rendered add/edit credential modal |
| `src/components/ActionMenu.tsx` | Portal-rendered floating row action menu |
| `src/services/authCrypto.ts` | Email normalization/validation, master password minimum length, `deriveAuthKey` |
| `src/services/crypto.ts` | Vault AES-GCM encryption/decryption and envelope validation |
| `src/services/session.ts` | `sessionStorage` auth flag and master password helpers |
| `src/services/api.ts` | Typed `fetch` wrapper for `/api`, `ApiError`, `isUnauthorized` |
| `src/services/backup.ts` | Encrypted JSON backup download/read |
| `src/services/address.ts` | Converts stored IP/host to safe `http(s)` URL |
| `src/services/storage.ts` | Legacy IndexedDB vault read/clear for migration |
| `src/types.ts` | Shared frontend types (`AuthUser`, `Credential`, `VaultData`, `EncryptedVault`) |
| `server/src/index.ts` | API startup: load config → migrate → build app → listen → graceful shutdown |
| `server/src/app.ts` | Fastify app factory, routes, auth/session checks, schemas, error handler |
| `server/src/config.ts` | Environment parsing and defaults |
| `server/src/security.ts` | scrypt hash/verify of auth keys, session token generation/hash |
| `server/src/db/migrate.ts` | Migration runner (creates DB, tracks and applies SQL files) |
| `server/src/db/migrate-cli.ts` | Standalone `npm run migrate` entry point |
| `server/src/db/pool.ts` | `mysql2/promise` pool factory |
| `server/src/types.ts`, `server/src/types/fastify.d.ts` | Server types and Fastify request augmentation (`request.user`) |
| `server/sql/001_init.sql` | Initial schema migration for `users`, `sessions`, `vaults` |
| `server/test/api.test.ts` | API integration tests using Fastify `inject` and a test database |
| `docker-compose.yml` | Three-service stack: `mysql`, `api`, `password-manager` |
| `Dockerfile` (root) | Multi-stage frontend build → `nginx:alpine` image |
| `server/Dockerfile` | Multi-stage API build → non-root `node:22-alpine` runtime |
| `nginx.conf` | TLS server, HTTP→HTTPS redirect, SPA fallback, `/api/` reverse proxy, security headers |
| `.env.example`, `server/.env.example` | Environment templates (actual `.env` files are gitignored) |
| `certs/localhost.pem`, `certs/localhost-key.pem` | Local self-signed certificate mounted into Nginx in Compose |
| `docs/` | This documentation set |

---

## 3. Cryptography and identity

All cryptographic operations use the browser's Web Crypto API (`globalThis.crypto.subtle`). If `crypto.subtle` is unavailable, both `deriveAuthKey` and vault key derivation throw an error and the UI shows it to the user.

### 3.1 Login verifier (`authKey`)

Implemented in `src/services/authCrypto.ts`:

```text
authKey = lowercase_hex(
    PBKDF2-HMAC-SHA-256(
        password  = masterPassword (UTF-8),
        salt      = "personal-password-manager:auth:v1:" + normalizeEmail(email),
        iterations = 600,000,
        dkLen     = 32 bytes (256 bits)
    )
)
```

- `normalizeEmail` trims and lowercases; the same normalized email is required on the server.
- Output is exactly 64 lowercase hex characters, matching the API JSON schema (`^[0-9a-f]{64}$`).
- The email is included in the salt so the same master password produces different verifiers for different accounts.
- The verifier is sent to `POST /api/auth/register` and `POST /api/auth/login`; the master password itself is never transmitted.
- `MASTER_PASSWORD_MIN_LENGTH` is `8`. The minimum is enforced only during registration on the frontend; sign-in does not impose a length check. The server cannot enforce password policy because it never sees the password.

### 3.2 Vault encryption envelope

Implemented in `src/services/crypto.ts` and mirrored in `src/types.ts`:

| Envelope field | Value / constraints | Notes |
| --- | --- | --- |
| `format` | constant `"personal-password-manager"` | Enforced by client and server |
| `version` | constant `1` | Enforced by client and server |
| `kdf` | constant `"PBKDF2-SHA-256"` | Enforced by client and server |
| `iterations` | integer; encryption uses `600000`; accepted range `100000`–`2000000` | Client decryption and server schema both enforce the range |
| `salt` | base64 of a random 16-byte value | New random salt per encryption |
| `iv` | base64 of a random 12-byte value | New random nonce per encryption |
| `ciphertext` | base64 of AES-GCM output (includes authentication tag) | Server max length `8,000,000` characters |

**Encryption parameters**

```text
key = PBKDF2-HMAC-SHA-256(masterPassword, randomSalt16, 600000) → AES-GCM 256-bit key
iv  = random 12 bytes
ciphertext = AES-256-GCM(key, iv, UTF-8(JSON.stringify(vaultData)))
```

- Derivation uses `crypto.subtle.deriveKey` with `{ name: "PBKDF2", salt, iterations, hash: "SHA-256" }` and `{ name: "AES-GCM", length: 256 }`.
- Encryption uses `crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, ...)`; the result includes the GCM authentication tag, so decryption fails if the ciphertext or metadata is tampered with.
- Every save (add, edit, delete, import, sync) re-encrypts the **entire vault** with a fresh random salt and IV. The envelope does not reuse keys/nonces across saves.
- The vault key derivation is independent from `authKey`: `authKey` uses the email-based salt and `deriveBits`, while the vault key uses the envelope's random salt and `deriveKey`. Possession of `authKey` alone does not yield the vault decryption key without the master password.

**Plaintext vault payload (`VaultData`)**

```json
{
  "version": 1,
  "credentials": [
    {
      "id": "UUID v4 from crypto.randomUUID()",
      "title": "Production Server",
      "username": "admin",
      "password": "S3cret!Passw0rd",
      "ipAddress": "10.0.0.5",
      "notes": "SSH bastion",
      "createdAt": "2026-12-27T10:00:00.000Z",
      "updatedAt": "2026-12-27T10:00:00.000Z"
    }
  ]
}
```

`decryptVault` validates the envelope header, derives the key with the envelope's `iterations`, decrypts and parses JSON, then checks `parsed.version === 1` and `Array.isArray(parsed.credentials)`. It does not schema-validate each credential field beyond that; malformed backups rely on the UI tolerating values.

### 3.3 Server-side credential hashing

Implemented in `server/src/security.ts`:

- **Auth key hash (`users.auth_hash`):** Node `crypto.scrypt` with `N=16384`, `r=8`, `p=1`, key length `64` bytes, `maxmem=64 MiB`, random 16-byte salt. Encoded as:
  ```text
  scrypt$<N>$<r>$<p>$<base64 salt>$<base64 derived key>
  ```
- **Verification:** parses the parameters from the stored string, rejects malformed values, re-derives with the same parameters, and compares with `crypto.timingSafeEqual`.
- **Unknown-email mitigation:** at app startup, `buildApp` computes a dummy scrypt hash of a random 64-hex string. Login attempts for unknown emails verify against that dummy hash and return the same `401 {"error":"Invalid email or password."}` as a wrong auth key, reducing timing and response differences.
- **Session token:** `generateSessionToken()` returns `randomBytes(32).toString("base64url")` (256 bits of entropy). Only `hashSessionToken(token) = SHA-256(token)` as lowercase hex is stored in `sessions.token_hash`. The raw token exists only in the `pm_session` cookie.

### 3.4 What each party knows

| Data | Browser (unlocked tab) | Network / Nginx | Fastify API | MySQL |
| --- | --- | --- | --- | --- |
| Master password | Yes (memory + `sessionStorage` for refresh) | No | No | No |
| `authKey` | Derived transiently during auth | In JSON body over TLS | Received during register/login | Not stored raw; scrypt hash in `users.auth_hash` |
| Plaintext credentials | Yes (memory after decryption) | No | No | No |
| Vault envelope (ciphertext + KDF metadata) | Yes | JSON body/response | Validated and proxied | `vaults.envelope` JSON |
| Session token | In HttpOnly cookie (not JS-readable) | Cookie header over TLS | Generated/verified, hashed for lookup | SHA-256 hash in `sessions.token_hash` |
| Account email | Yes | No | Yes | `users.email` |

---

## 4. Backend (`server/`)

The API is a separate npm package (`server/package.json`) with ES modules (`"type": "module"`), TypeScript, and Node 22+.

### 4.1 Startup and lifecycle

`server/src/index.ts`:

1. `loadConfig()` reads environment variables (with `dotenv/config`) and validates required values. `DB_PASSWORD` being `undefined` throws. Positive integer variables are validated; invalid values throw.
2. `migrate(config)` creates the database if needed, ensures `schema_migrations` exists, and applies unapplied `server/sql/*.sql` files in sorted filename order. Applied filenames are logged.
3. `buildApp(config)` creates the MySQL pool and Fastify instance, registers plugins, prepares the dummy scrypt hash, and defines routes.
4. `app.listen({ host, port })` starts listening (defaults `0.0.0.0:3000`).
5. On `SIGINT`/`SIGTERM`, the process calls `app.close()`, which closes the pool via an `onClose` hook (when the app owns the pool) and exits. If the app was built with an injected `options.pool`, it does not end that pool.

`buildApp(config, options)` is exported so tests can construct an app with `app.inject()` without opening a network port.

### 4.2 Fastify setup

| Setting / plugin | Value | Effect |
| --- | --- | --- |
| Logger | Disabled when `nodeEnv === "test"`; `info` in production; `debug` otherwise | Request/error logs via Fastify/Pino |
| `bodyLimit` | `10 * 1024 * 1024` (10 MiB) globally and on `PUT /api/vault` | Oversized bodies return `413` |
| `trustProxy` | `true` | Uses `X-Forwarded-*` headers when present (needed behind Nginx/Vite proxy) |
| Ajv options | `removeAdditional: false`, `coerceTypes: false` | Extra fields are rejected rather than stripped; types are not coerced |
| `@fastify/cookie` | Registered with defaults | Parses/sets `pm_session` |
| `@fastify/rate-limit` | Registered with `{ global: false }` | Only routes opting in (register/login) are limited |
| `request.user` decoration | `null` initially; set by `requireUser` | Typed via `server/src/types/fastify.d.ts` |

**Cookie options** used for `pm_session`:

```text
path: "/"
httpOnly: true
sameSite: "lax"
secure: config.cookieSecure
maxAge: config.sessionTtlDays * 86400 (seconds)
```

The cookie is cleared with the same `path`, `httpOnly`, `sameSite`, and `secure` options on logout and on invalid/expired sessions.

**Database pool** (`server/src/db/pool.ts`): `mysql2/promise` with `waitForConnections: true`, `connectionLimit: 10`, `queueLimit: 0`, `charset: "utf8mb4"`, `timezone: "Z"`, `enableKeepAlive: true`, and `allowPublicKeyRetrieval` from config.

### 4.3 Session creation and request authentication

`createSession(userId, reply)`:

1. Generates a random token and computes `expiresAt = now + sessionTtlDays * 86_400_000 ms`.
2. Inserts `(user_id, SHA-256(token), expires_at)` into `sessions`.
3. Sets the `pm_session` cookie to the raw token with `maxAge` equal to the TTL in seconds.

`requireUser(request, reply)` is a `preHandler` for `/api/auth/me`, `GET /api/vault`, and `PUT /api/vault`:

1. Reads `request.cookies.pm_session`. Missing → `401 "Authentication required."` (no cookie clear).
2. Hashes the token, joins `sessions` to `users`, and looks up the row.
3. No row → clears cookie and throws `401 "Session expired. Please sign in again."`.
4. Invalid or past `expires_at` → deletes the session row, clears the cookie, throws `401 "Session expired. Please sign in again."`.
5. Otherwise sets `request.user = { id, email }` and continues.

Expired session rows are opportunistically purged on every successful login (`DELETE FROM sessions WHERE expires_at <= UTC_TIMESTAMP(3)`, errors ignored). Sessions are also deleted when presented while expired, on logout, and when a user is deleted via `ON DELETE CASCADE`. There is no scheduled cleanup job for expired rows that are never presented again.

### 4.4 Route handlers (summary)

| Route | Auth | Handler summary |
| --- | --- | --- |
| `GET /api/health` | None | Runs `SELECT 1`; returns `{ status: "ok" }` on success. A database failure propagates to the error handler (`500`). |
| `POST /api/auth/register` | None; rate-limited | Validates email pattern after trim/lowercase, checks existing email (`409`), hashes `authKey` with scrypt, inserts user (catching duplicate-key races as `409`), creates session, returns `201 { user }`. |
| `POST /api/auth/login` | None; rate-limited | Validates email, loads user or dummy hash, verifies `authKey` with scrypt; failure returns `401` regardless of whether email exists; cleans expired sessions; creates a new session; returns `200 { user }`. |
| `POST /api/auth/logout` | Cookie optional | If a session cookie is present, deletes the matching session row; always clears the cookie and returns `204` with no body. |
| `GET /api/auth/me` | Cookie | Returns `{ user: { id, email } }`. |
| `GET /api/vault` | Cookie | Returns `{ vault: null }` if no row, otherwise `{ vault: <stored envelope> }`. JSON columns returned as strings by `mysql2` are parsed before responding. |
| `PUT /api/vault` | Cookie | Validates the envelope with the strict schema, serializes it, upserts into `vaults` (`ON DUPLICATE KEY UPDATE envelope = new.envelope, updated_at = CURRENT_TIMESTAMP(3)`), returns `{ ok: true }`. |

Full request/response contracts, examples, and status codes are in [Section 7](#7-api-reference).

### 4.5 Validation and error handling

**Schemas** (inline in `server/src/app.ts`):

- `authBodySchema`: object; `additionalProperties: false`; requires `email` (string, 3–254 chars) and `authKey` (string matching `^[0-9a-f]{64}$`). Both frontend and server normalize email with `trim().toLowerCase()`, and the server additionally checks email format in the handler with `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`.
- `vaultEnvelopeSchema`: object; `additionalProperties: false`; requires `format`, `version`, `kdf`, `iterations`, `salt`, `iv`, `ciphertext` with the constants and bounds in [Section 3.2](#32-vault-encryption-envelope). `salt` and `iv` are 1–64 character strings; `ciphertext` is 1–8,000,000 characters.
- `putVaultBodySchema`: object; `additionalProperties: false`; requires `vault` matching `vaultEnvelopeSchema`.

**Error handler** (`app.setErrorHandler`):

| Condition | Status | Response body |
| --- | --- | --- |
| Ajv validation failure (`error.validation`) | `400` | `{ "error": "Invalid request: <message>" }` |
| Body too large (`statusCode === 413` or `FST_ERR_CTP_BODY_TOO_LARGE`) | `413` | `{ "error": "Request body is too large." }` |
| Malformed body (`statusCode === 400` and code starts with `FST_ERR_CTP`) | `400` | `{ "error": "Invalid request body." }` |
| Other 4xx (`statusCode` 400–499) | Same | `{ "error": "<error.message>" }` |
| 5xx / unexpected | `500` | `{ "error": "Internal server error." }` (details logged via `request.log.error`) |

**Unknown routes:** `setNotFoundHandler` returns `404 { "error": "Not found." }`. All responses are JSON except `204` for logout.

### 4.6 Rate limiting and logging

- `POST /api/auth/register` and `POST /api/auth/login` use per-route `config.rateLimit = { max: config.authRateLimitMax, timeWindow: "1 minute" }`. The default `authRateLimitMax` is `20` per IP per minute; tests raise it to `10000`.
- The limiter applies to those two routes only. `/api/vault` and `/api/auth/me` are not rate-limited.
- `@fastify/rate-limit` uses its default in-memory store. With multiple API processes, each process counts independently unless a shared store is configured.
- `trustProxy: true` means the rate-limit IP comes from `X-Forwarded-For` when a proxy sets it. Deploy the API only behind a trusted proxy that overwrites/sets forwarding headers; do not expose the API directly to untrusted clients.
- Logging: development logs at `debug`, production at `info`, tests at `off`. Unhandled server errors are logged with the error object.

---

## 5. Database

### 5.1 Engine and conventions

- MySQL 8.4, InnoDB, `utf8mb4` / `utf8mb4_0900_ai_ci` (case-insensitive, accent-insensitive collation for general tables).
- Database name is validated as `/^[A-Za-z0-9_]+$/` by the migration runner before being interpolated into `CREATE DATABASE`.
- Connection timezone is `Z` (UTC); timestamps are `DATETIME(3)` with millisecond precision and millisecond-precision defaults.
- All application queries use parameter placeholders (`?`), not string interpolation.

### 5.2 Schema (`server/sql/001_init.sql` plus runner-created table)

**`users`**

| Column | Type | Constraints / notes |
| --- | --- | --- |
| `id` | `INT UNSIGNED` | `AUTO_INCREMENT`, primary key |
| `email` | `VARCHAR(254)` | `NOT NULL`, unique key `uq_users_email`; normalized to lowercase by the app; collation is case-insensitive |
| `auth_hash` | `VARCHAR(255)` | `NOT NULL`; encoded scrypt hash (`scrypt$N$r$p$salt$key`) |
| `created_at` | `DATETIME(3)` | `NOT NULL DEFAULT CURRENT_TIMESTAMP(3)` |
| `updated_at` | `DATETIME(3)` | `NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)` |

**`sessions`**

| Column | Type | Constraints / notes |
| --- | --- | --- |
| `id` | `BIGINT UNSIGNED` | `AUTO_INCREMENT`, primary key |
| `user_id` | `INT UNSIGNED` | `NOT NULL`, index `idx_sessions_user_id`, FK `fk_sessions_user` → `users(id)` `ON DELETE CASCADE` |
| `token_hash` | `CHAR(64)` | `ascii` / `ascii_bin`, `NOT NULL`, unique key `uq_sessions_token_hash` |
| `expires_at` | `DATETIME(3)` | `NOT NULL`, index `idx_sessions_expires_at` |
| `created_at` | `DATETIME(3)` | `NOT NULL DEFAULT CURRENT_TIMESTAMP(3)` |

**`vaults`**

| Column | Type | Constraints / notes |
| --- | --- | --- |
| `user_id` | `INT UNSIGNED` | Primary key; FK `fk_vaults_user` → `users(id)` `ON DELETE CASCADE` |
| `envelope` | `JSON` | `NOT NULL`; the encrypted vault envelope object |
| `created_at` | `DATETIME(3)` | `NOT NULL DEFAULT CURRENT_TIMESTAMP(3)` |
| `updated_at` | `DATETIME(3)` | `NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)` |

**`schema_migrations`** (created by `server/src/db/migrate.ts`)

| Column | Type | Constraints / notes |
| --- | --- | --- |
| `name` | `VARCHAR(255)` | Primary key; migration filename, e.g. `001_init.sql` |
| `applied_at` | `DATETIME(3)` | `NOT NULL DEFAULT CURRENT_TIMESTAMP(3)` |

**Relationships:** one user has zero or many sessions; one user has zero or one vault. Deleting a user cascades to their sessions and vault. There is no cross-user foreign key or shared data.

### 5.3 Migrations

- Location: `server/sql/`; applied in ascending filename order. Current migration: `001_init.sql`.
- Runner: `migrate(config)` in `server/src/db/migrate.ts`. It opens a dedicated connection with `multipleStatements: true`, creates the database if missing, selects it, creates `schema_migrations` if missing, reads applied names, executes each unapplied `.sql` file, and records the filename.
- Automatic execution: `server/src/index.ts` calls `migrate(config)` before building the app and listening.
- Manual execution: `npm run server:migrate` (runs `tsx src/db/migrate-cli.ts`, which loads config, runs `migrate`, logs applied migrations or "Database is already up to date.").
- Failure behavior: DDL in MySQL auto-commits, so migrations are not wrapped in a transaction. If a multi-statement file fails partway, earlier statements may already be applied while the filename is not recorded in `schema_migrations`. Write migrations idempotently (`CREATE TABLE IF NOT EXISTS`, etc.) or repair the schema manually before retrying.
- Rules: never edit a migration that has been applied in any environment; add a new `NNN_description.sql` file instead. The `SQL_DIR` path resolves to `server/sql` for both `tsx` source runs and compiled `server/dist/db/migrate.js` runs.

---

## 6. Frontend (`src/`)

### 6.1 Bootstrap and state machine

`src/main.tsx` renders `<App />` inside `<React.StrictMode>` and imports `src/style.css`. The app has no router; a single `App` component switches between three phases:

```text
loading  ──(restore effect resolves)──►  signedOut (AuthScreen)
   │
   └──────────────────────────────────►  unlocked (vault screen)
unlocked ──(logout / 401 / expired session)──► signedOut
```

Important state in `App`:

| State | Purpose |
| --- | --- |
| `phase` | `"loading" \| "signedOut" \| "unlocked"` |
| `user` | Current `{ id, email }` from API |
| `authMode`, `authBusy`, `authError`, `authNotice` | Auth screen mode/state/messages |
| `masterPassword` | In-memory vault key material for encrypt/decrypt operations |
| `credentials` | Decrypted credentials currently in memory |
| `query` | Search filter string |
| `dialogOpen`, `editing` | Credential add/edit dialog state (`null` editing = add) |
| `visibleIds` | Set of credential IDs whose password is revealed |
| `menuAnchor` | `{ id, el }` for the open floating row action menu |
| `message` | Status banner message (save/copy/delete/import/export/errors) |

`useMediaQuery("(max-width: 899.95px)")` derives `isCompact`, which switches between the desktop table and mobile/tablet cards at runtime.

### 6.2 Authentication and session flows

**On app load (`useEffect`, `restoreSession`)**

1. `readAuthenticatedPassword()` checks `sessionStorage` for `pm-authenticated` (must be present) and `pm-session-master-password` (must be non-empty).
2. **If missing:** calls `clearAuthenticated()`, calls `api.logout()` best-effort (revoking any server session from the cookie), and sets phase `signedOut` with sign-in mode. This is the lockout behavior when the tab session flag is absent.
3. **If present:** calls `api.me()`, then `api.getVault()`.
   - If a vault exists, decrypts it with the saved password. On decryption failure: clears local state, calls `api.logout()` best-effort, shows notice "Your saved session could not be unlocked. Please sign in again.", and returns to sign-in.
   - If no vault exists (account created but initial upload missing), creates and uploads an empty encrypted vault with the saved password.
   - On success: restores `user`, `masterPassword`, `credentials`, and enters `unlocked`.
4. **API errors:** `401` clears local session state and shows "Your session expired. Please sign in again."; other errors show the error message on the sign-in screen with phase `signedOut`.

**Registration (`handleAuthSubmit` with `mode === "register"`)**

1. Normalize email; validate email format and non-empty password; enforce `password.length >= MASTER_PASSWORD_MIN_LENGTH` (8) and `password === confirmPassword`.
2. Derive `authKey = deriveAuthKey(password, email)`.
3. `POST /api/auth/register` → server sets session cookie and returns user.
4. Look for a legacy IndexedDB vault (`readLegacyVault()`); if present, attempt `decryptVault(legacyVault, password)`:
   - If it decrypts: use the legacy envelope and credentials, mark it for cleanup.
   - Otherwise: leave legacy data untouched and create a fresh empty vault.
5. If no migrated envelope, `encryptVault({ version: 1, credentials: [] }, password)`.
6. `PUT /api/vault` uploads the initial envelope. If this or a later step fails after the account was created, the app calls logout, clears local session state, returns to sign-in, and displays "Your account was created, but the vault could not be saved. Please sign in to finish setting it up."
7. On success, if migrated, `clearLegacyVault()` (errors ignored); `markAuthenticated(password)` stores the two `sessionStorage` keys; sets in-memory password/credentials; phase `unlocked`.

**Sign-in (`handleAuthSubmit` with `mode === "signin"`)**

1. Normalize email; validate format and non-empty password; derive `authKey`.
2. `POST /api/auth/login` → session cookie + user.
3. `GET /api/vault`:
   - If a vault exists: decrypt with the entered password. Decryption failure clears session state, logs out best-effort, and throws "Unable to decrypt your vault with that master password. Please try again."
   - If no vault exists: create and upload an empty encrypted vault.
4. `markAuthenticated(password)`, store password/credentials in memory, phase `unlocked`.

**Sign-out (`logout`)**

1. `clearAuthenticated()` removes both `sessionStorage` keys.
2. `POST /api/auth/logout` best-effort (ignores network errors).
3. Resets all vault state (password, credentials, visibility, menu, dialog, query, message), clears user/auth messages, and returns to sign-in.

**Tab-scoped refresh restore**

- `markAuthenticated` writes `pm-authenticated = "true"` and `pm-session-master-password = <master password>` to `sessionStorage`. `sessionStorage` is scoped to the tab and normally cleared when the tab closes.
- On refresh, the restore effect uses these values to fetch and decrypt the vault without prompting. This deliberately trades some XSS resistance for refresh persistence (see [Section 10](#10-security-model-and-threat-analysis)).
- If the flag is missing or the password value is empty, the app treats the tab as locked out and revokes the server session.

### 6.3 Vault operations

- **Persist helper (`persist(next, password = masterPassword)`):** encrypts `{ version: 1, credentials: next }` into a fresh envelope, sends `PUT /api/vault`, and only after success calls `setCredentials(next)`. Failures trigger `reportVaultError`: `401` runs `handleExpiredSession()` (clears local state, shows sign-in with expiry notice); other errors show a status message prefixed with the action fallback ("Could not save the credential.", "Could not delete the credential.").
- **Add:** creates `{ id: crypto.randomUUID(), createdAt: now, updatedAt: now, ...formFields }`, prepends it to the list, persists. Title is required (native `required` plus a trim guard in `CredentialDialog`); title max length is 100 on the input. Other fields have no explicit max length in the form.
- **Edit:** replaces fields on the matching ID, updates `updatedAt`, persists. `id` and `createdAt` are preserved.
- **Copy username:** from the open action menu, calls `navigator.clipboard.writeText(username)` and shows "Username copied to clipboard."
- **Delete:** asks `window.confirm("Delete this credential permanently from the current vault?")`; filters out the ID, persists, shows "Credential deleted."
- **Search:** client-side, case-insensitive substring match across `title`, `username`, `ipAddress`, and `notes`. Passwords are not searched. An empty result shows either "No matching credentials" (when credentials exist) or "Your vault is empty" with an add button. Clear-search button appears when `query` is non-empty.
- **Reveal/hide password:** toggles membership in `visibleIds`; hidden state displays a fixed mask (`••••••••••••`), visible state displays the password in a truncated monospace span (`max-w-[120px]`).
- **Copy password:** writes to the clipboard via `navigator.clipboard.writeText`; failure shows "Clipboard access is unavailable in this browser context."
- **Footer count:** shows `filtered.length` with singular/plural "credential(s)".

**Error handling for expired sessions:** whenever a vault API call returns `401`, `handleExpiredSession()` clears `sessionStorage`, resets in-memory vault state, clears the user, sets the sign-in notice, and returns to `signedOut`.

### 6.4 Import, export, and legacy migration

- **Export (`exportVault` + `downloadVault`):** encrypts the current credentials with `masterPassword` using a fresh salt/IV, serializes the envelope with 2-space indentation, creates a temporary object URL/Blob (`application/json`), triggers an `<a download="password-vault-YYYY-MM-DD.json">`, and revokes the URL. Shows "Encrypted backup exported." or "Export failed."
- **Import (`importVault` + `readBackup`):** triggered by a hidden `<input type="file" accept="application/json,.json">`. `readBackup` parses JSON and requires `format === "personal-password-manager"` and `version === 1`. The app prompts for the backup's master password; if not cancelled, decrypts the backup, confirms replacement of the current vault with the credential count, then calls `persist(data.credentials)` (re-encrypting with the signed-in account's current `masterPassword`). The file input is reset in `finally`. Failure shows "Import failed. The file may be invalid or the master password may be incorrect."; a `401` from the save triggers session-expiry handling.
- **Legacy IndexedDB migration:** `src/services/storage.ts` accesses IndexedDB database `personal-password-manager` (version 1), object store `vault`, key `encrypted-vault`. It is only read on registration. If decryptable with the new master password, the same envelope is uploaded and the legacy entry is deleted; otherwise both the record and IndexedDB are left untouched. Sign-in does not read IndexedDB.

### 6.5 API client

`src/services/api.ts`:

- `request<T>(path, options)` calls `fetch(path, { credentials: "same-origin", ...options })`, adding `Content-Type: application/json` whenever a body is present.
- Network/fetch failures throw `ApiError(0, "Unable to reach the server. Check your connection and try again.")`.
- `204` resolves to `undefined`; other responses parse JSON best-effort.
- Non-2xx responses throw `ApiError(status, message)` where `message` is the server's `error` string when available, otherwise `Request failed with status <status>.`.
- `isUnauthorized(error)` checks `error instanceof ApiError && error.status === 401`.
- Exposed methods: `me`, `register`, `login`, `logout`, `getVault`, `putVault`.

### 6.6 UI and design system

- **Tailwind CSS v4:** activated by `@tailwindcss/vite` in `vite.config.ts`; `src/style.css` starts with `@import "tailwindcss"`.
- **Paper tokens (`src/style.css` `@theme`):**

  | Token | Value | Typical use |
  | --- | --- | --- |
  | `--font-sans` | `"Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif` | Body/heading font stack (Inter is not bundled; system fallback applies) |
  | `--color-paper-canvas` | `#f3efe6` | Page background |
  | `--color-paper-sheet` | `#fffdf8` | Cards, table surface, dialogs, menu |
  | `--color-paper-sheet-muted` | `#faf6ee` | Table header, icon tile, hover row |
  | `--color-paper-sheet-hover` | `#f6f1e7` | Control hover |
  | `--color-paper-ink` | `#24211c` | Primary text |
  | `--color-paper-ink-soft` | `#625c52` | Secondary text |
  | `--color-paper-ink-faint` | `#918a7d` | Placeholders, muted captions |
  | `--color-paper-rule` | `#e5ddcf` | Default borders |
  | `--color-paper-rule-strong` | `#d3c8b5` | Input/button borders |
  | `--color-paper-accent` | `#3f5b8b` | Primary actions, focus rings, links |
  | `--color-paper-accent-dark` | `#2c4268` | Accent hover |
  | `--color-paper-accent-soft` | `#e8eef6` | Info banner, logo tile, selection |
  | `--color-paper-positive` | `#2e7d46` | "Vault unlocked" dot |
  | `--color-paper-danger` | `#b3261e` | Errors, destructive actions |
  | `--shadow-card`, `--shadow-auth`, `--shadow-menu`, `--shadow-dialog` | Soft layered shadows | Elevation for panels/dialogs/menus |

  Tailwind utilities such as `bg-paper-canvas`, `text-paper-ink`, `border-paper-rule-strong`, and `shadow-menu` are generated from these tokens. Base layer styles set `body` background/ink/font, `overflow-x: hidden`, pointer cursor on enabled buttons, and selection colors. The theme-color meta tag in `index.html` matches the canvas.
- **Shared recipes (`src/ui.ts`):**
  - `primaryButton`, `outlineButton`, `ghostButton`: `min-h-[44px]`, 15px semibold text, 10px radius, focus-visible rings, disabled opacity.
  - `inputClass`: 15px text, `py-2.5`, 10px radius, focus border/ring, placeholder color.
  - `labelClass`: 15px medium ink label.
  - `iconButton` (`40px` square) and `iconButtonSmall` (`36px` square) for row/menu/dialog icon actions.
  - `infoAlert`, `dangerAlert`: rounded 10px banners with 13px medium text.
- **Accessibility sizing decisions:** desktop page title `30px` (`26px` mobile), auth/dialog headings `24px`, descriptions `15px`, table title/notes `14px`, username `13px`, table headers `12px` uppercase. Auth primary button `min-h-[48px]`; mode-switch control `min-h-[40px]` with 14px text. No Material UI/Emotion/Roboto packages remain in the dependency tree.

### 6.7 Responsive credential table and cards

- Breakpoint: JS `isCompact = matchMedia("(max-width: 899.95px)")`; at viewport width `>= 900px` the table renders, below `900px` stacked `<article>` cards render. Header "Vault unlocked" chip uses Tailwind `min-[900px]:inline-flex` so it matches the table breakpoint. Other layout changes use `sm:` (`640px`).
- **Desktop table (preserved structure):**
  - Wrapper: rounded `xl` bordered paper sheet with `shadow-card`; internal `overflow-x-auto` container around a `table-fixed` table.
  - Header row: 48px tall, muted background, uppercase 12px labels: `Title / Username` (25%), `Password` (236px), `IP address` (184px), `Notes` (flex), `Actions` (72px, right-aligned, screen-reader-only label).
  - Body rows: 74px tall, bottom rule, hover tint. Title (`14px` semibold) + username (`13px`) with a 36px icon tile; password cell shows masked/visible password plus show/hide and copy icon buttons; IP cell shows truncated address plus a right-arrow open button; notes cell shows truncated notes or `—`; actions cell has the 40px `MoreHorizontal` trigger.
  - Search input is 48px tall with 15px text; primary/outline buttons are 44px.
- **Mobile/tablet cards:** each credential is an `<article>` with title, username, action menu trigger, then labeled sections for Password, IP address (when present), and Notes (when present). Cards use the same reveal/copy and IP buttons.
- **No horizontal page scrollbar:** verified during development at 390, 800, 900, and 1280px widths; fixed table column widths are chosen to fit from 900px upward.

### 6.8 Interactive components

**`AuthScreen.tsx`**

- Native `<form>` with `useId`-generated label/input IDs. Labels are exactly `Email`, `Master password`, and (in register mode) `Confirm master password`; required asterisks are separate `aria-hidden` spans so accessible names stay clean.
- Password visibility toggle (`Show password` / `Hide password` aria-label). Changing mode clears password/confirm/show state and clears error/notice via the parent.
- Submit button disabled while `busy` (`Please wait…`), switches between `Sign in` and `Create account`. Mode switch button toggles between "New here? Create an account" and "Already have an account? Sign in".
- Notices render in `role="status"` (only when there is no error); errors render in `role="alert"`.
- Register mode shows the minimum-length hint and "cannot be recovered" warning.

**`CredentialDialog.tsx`**

- Portaled to `document.body` when `open`. Overlay is a fixed full-screen blurred backdrop (`bg-paper-ink/40`, `z-50`, `p-4`/`sm:p-5`). Clicking the backdrop (mousedown on overlay itself) or the Close button or pressing Escape calls `onClose`; body scroll is locked while open and restored on close.
- Dialog container: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` heading ID, `max-w-[540px]`, `max-h-[calc(100vh-40px)]` with internal scroll, `shadow-dialog`.
- Heading is "Add credential" or "Edit credential" when `initial` is provided; form is seeded from `initial` or blanks each time it opens. Fields: Title (required, autoFocus, maxLength 100), Username, Password (with visibility toggle), IP address, Notes (textarea, 3 rows, resizable vertically).
- Buttons: Cancel (`outlineButton`) and Save credential / Save changes (`primaryButton`). Submission calls `onSave(form)`; title-only whitespace is rejected. The parent persists and closes on success.

**`ActionMenu.tsx`**

- Portaled to `document.body`. A transparent fixed backdrop (`z-40`) closes the menu on `mousedown`; the menu itself is `position: fixed`, `z-50`, `role="menu"`, `aria-label="Actions for <title>"`, min width 210px, Paper sheet styling and `shadow-menu`.
- Items: `Edit`, `Copy username`, `Delete` as `role="menuitem"` buttons (44px min height, 15px text). Delete uses danger text/icon styling.
- Positioning: derived from the trigger's `getBoundingClientRect()`. Right-aligns to the trigger, clamps 8px inside the viewport, opens 8px below the trigger, and flips 8px above when it would overflow the bottom (falling back to viewport-clamped placement). Recomputes on window resize and any scroll (capture listener). Hidden until the first measured position is available.
- Keyboard/focus: focus moves to the first item on open; ArrowDown/ArrowUp cycle through items; Escape closes; focus returns to the previously focused element (the trigger) on unmount.
- Trigger in `App.tsx`: 40px icon button, `aria-haspopup="menu"`, `aria-expanded` reflecting the open row, `aria-label="Actions for <title>"`, `data-action-menu-trigger`.
- Actions: Edit closes the menu, sets `editing` and opens the dialog; Copy username closes the menu and copies; Delete closes the menu and runs the confirm+persist flow.

**IP address open button (`renderIpAddress` + `address.ts`)**

- `toWebUrl(address)`: trims; if input begins with `scheme://` (case-insensitive scheme pattern) it is used as-is, otherwise `http://` is prefixed. It parses with `new URL(candidate)` and returns `url.toString()` only if protocol is `http:` or `https:` and `hostname` is non-empty; otherwise `null`. This rejects `javascript:`, `data:`, `file:`, and other schemes.
- On click, `window.open(url, "_blank", "noopener,noreferrer")`. Invalid values set the status message `"<address>" is not a valid web address.` Examples: `10.0.0.5` → `http://10.0.0.5/`; `https://example.com` → preserved; `host:8080` → `http://host:8080/`.

### 6.9 Accessibility details

- Native semantic elements: `<header>`, `<main>`, `<section>`, `<table>` with `scope="col"`, `<button>`, `<form>`, `<label htmlFor>`, headings in order.
- All icon-only buttons have `aria-label` and `title` (row visibility/copy/IP/menu, dialog close, clear search, dismiss banner, password reveal on auth/dialog).
- Focus-visible rings on interactive controls; focus is moved into the action menu and restored on close.
- Decorative icons are `aria-hidden="true"`.
- Status messages use `role="status"`; sign-in errors use `role="alert"`; menu/dialog ARIA roles and modal attributes are present.
- No color-only status indicators: labels and text accompany colors.
- Body text scaling: buttons/menu items 44px min height, inputs ~46px, table row icon buttons 36px, menu triggers/dialog close 40px.

---

## 7. API reference

Base path: `/api` (same origin). All request/response bodies are JSON with `Content-Type: application/json` unless noted. Errors use `{ "error": "message" }`. Authentication uses the `pm_session` cookie set by register/login.

### 7.1 Endpoint summary

| Method | Path | Auth | Rate limit | Success |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | None | No | `200 { "status": "ok" }` |
| `POST` | `/api/auth/register` | None | Yes | `201 { "user": { "id", "email" } }` + `Set-Cookie: pm_session` |
| `POST` | `/api/auth/login` | None | Yes | `200 { "user": { "id", "email" } }` + `Set-Cookie: pm_session` |
| `POST` | `/api/auth/logout` | Cookie (optional) | No | `204` no body, cleared cookie |
| `GET` | `/api/auth/me` | Cookie | No | `200 { "user": { "id", "email" } }` |
| `GET` | `/api/vault` | Cookie | No | `200 { "vault": <envelope> \| null }` |
| `PUT` | `/api/vault` | Cookie | No | `200 { "ok": true }` |

### 7.2 Common error responses

| Status | When | Body example |
| --- | --- | --- |
| `400` | Invalid JSON / body, schema validation failure, invalid email format | `{ "error": "Invalid request: body must have required property 'vault'" }` or `{ "error": "Enter a valid email address." }` |
| `401` | Missing/invalid/expired session on protected routes; wrong credentials on login | `{ "error": "Authentication required." }`, `{ "error": "Session expired. Please sign in again." }`, `{ "error": "Invalid email or password." }` |
| `404` | Unknown route | `{ "error": "Not found." }` |
| `409` | Register with an email that already exists (case-insensitive) | `{ "error": "An account with this email already exists." }` |
| `413` | Request body larger than 10 MiB / Nginx `client_max_body_size` | `{ "error": "Request body is too large." }` |
| `429` | Register/login rate limit exceeded | `{ "error": "Rate limit exceeded, retry in <window>" }` (window formatted by `@fastify/rate-limit`, e.g. `1 minute`) |
| `500` | Unhandled server/database error | `{ "error": "Internal server error." }` |

### 7.3 Health

`GET /api/health` — no auth, no rate limit.

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "status": "ok" }
```

Executes `SELECT 1` against MySQL, so a `200` confirms both the API process and database connectivity. A database error yields `500`.

### 7.4 Register

`POST /api/auth/register`

Request body (strict — no additional properties):

```json
{
  "email": "user@example.com",
  "authKey": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
}
```

- `email`: string 3–254 chars; trimmed and lowercased; must match `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`.
- `authKey`: 64 lowercase hex chars (`^[0-9a-f]{64}$`).
- Success `201`:

```json
{ "user": { "id": 1, "email": "user@example.com" } }
```

plus `Set-Cookie: pm_session=<opaque token>; Path=/; HttpOnly; SameSite=Lax; Max-Age=1209600` (plus `Secure` when `COOKIE_SECURE=true`).

- Errors: `400` invalid body/schema/email; `409` email already exists (including concurrent duplicate-key races); `429` rate limit.

### 7.5 Login

`POST /api/auth/login`

Same strict body schema as register. On success returns `200` with `{ "user": { "id", "email" } }` and a new `pm_session` cookie (multiple sessions per user are allowed). On unknown email or wrong `authKey`, returns `401 { "error": "Invalid email or password." }` — identical response for both cases. Also opportunistically deletes expired session rows before issuing the new session. Errors: `400`, `401`, `429`.

### 7.6 Logout

`POST /api/auth/logout` — no request body required. If a `pm_session` cookie is present, its session row is deleted. The cookie is cleared regardless. Always returns `204` with no body.

### 7.7 Current user

`GET /api/auth/me` — requires valid session cookie. Returns `200 { "user": { "id": 1, "email": "user@example.com" } }`. Missing cookie → `401 "Authentication required."`; invalid/expired session → cookie cleared + `401 "Session expired. Please sign in again."`.

### 7.8 Get vault

`GET /api/vault` — requires valid session cookie.

- No vault row yet: `200 { "vault": null }`.
- Existing vault: `200 { "vault": <EncryptedVault> }`, for example:

```json
{
  "vault": {
    "format": "personal-password-manager",
    "version": 1,
    "kdf": "PBKDF2-SHA-256",
    "iterations": 600000,
    "salt": "<base64 16 bytes>",
    "iv": "<base64 12 bytes>",
    "ciphertext": "<base64 AES-GCM ciphertext+tag>"
  }
}
```

Only the authenticated user's row is queried (`WHERE user_id = ?`).

### 7.9 Put vault

`PUT /api/vault` — requires valid session cookie. Body:

```json
{ "vault": { "format": "personal-password-manager", "version": 1, "kdf": "PBKDF2-SHA-256", "iterations": 600000, "salt": "...", "iv": "...", "ciphertext": "..." } }
```

- Envelope is validated strictly (constants, iteration range 100,000–2,000,000, salt/IV 1–64 chars, ciphertext 1–8,000,000 chars, no extra properties). Extra fields such as `plaintext` are rejected with `400`, not stored.
- Upserts the single vault row for the user; last write wins. Returns `200 { "ok": true }`.
- Errors: `400` validation; `401` auth; `413` body > 10 MiB; `500` server/DB error.

---

## 8. Configuration reference

Environment files are gitignored (`.env`, `server/.env`). Templates are committed as `.env.example` and `server/.env.example`.

### 8.1 API environment (`server/.env` or container environment)

Loaded by `dotenv/config` from `server/.env` when server scripts run with `server/` as the working directory (the root `npm run server:*` scripts use `npm --prefix server`). In Compose, values are passed directly as container environment variables.

| Variable | Default | Rules / behavior |
| --- | --- | --- |
| `NODE_ENV` | `development` | `"production"` → production (info logs, default secure cookie); `"test"` → test (no logs); anything else → development (debug logs) |
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `3000` | Positive integer; invalid throws |
| `DB_HOST` | `127.0.0.1` | MySQL host (Compose overrides to `mysql`) |
| `DB_PORT` | `3307` | Positive integer; local dev default targets `dev-mysql`; Compose overrides to `3306` |
| `DB_USER` | `root` | MySQL user; needs privileges to create the database and tables when migrations run |
| `DB_PASSWORD` | *(required)* | If `undefined`, config load throws with instructions; can be an empty string only if explicitly set empty |
| `DB_NAME` | `password_manager` | Database name; must match `/^[A-Za-z0-9_]+$/` during migration |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | `true` | Truthy values: `1`, `true`, `yes`, `on` (case-insensitive); needed for MySQL 8 `caching_sha2_password` over non-TLS local/private connections. Disable for remote DBs with TLS/pinned key |
| `SESSION_TTL_DAYS` | `14` | Positive integer; controls DB expiry date and cookie `Max-Age` (`days * 86400` seconds) |
| `COOKIE_SECURE` | `true` when `NODE_ENV=production`, otherwise `false` | Truthy/falsey parsed as above; set `true` when the app is served over HTTPS |
| `AUTH_RATE_LIMIT_MAX` | `20` | Positive integer; register/login requests per IP per minute |

Positive integer parsing rejects non-integers and values `<= 0` by throwing. Boolean parsing treats `1`, `true`, `yes`, `on` (trimmed, lowercased) as true and everything else as false.

### 8.2 Compose environment (root `.env`)

| Variable | Default | Notes |
| --- | --- | --- |
| `MYSQL_ROOT_PASSWORD` | *(required)* | Used by the MySQL container and the API's `DB_PASSWORD`; Compose interpolation fails with `:?` if unset |
| `DB_NAME` | `password_manager` | Passed to both MySQL (`MYSQL_DATABASE`) and the API |
| `MYSQL_EXPOSED_PORT` | `3308` | Host port bound on `127.0.0.1` for MySQL; default avoids clashing with a local `dev-mysql` on 3307 |

### 8.3 Vite environment

| Variable | Default | Notes |
| --- | --- | --- |
| `VITE_API_PROXY_TARGET` | `http://127.0.0.1:3000` | Dev-only proxy target for `/api` in `vite.config.ts` (read from Node `process.env` at config load) |

The Vite dev server runs with `host: "0.0.0.0"`, `port: 5173`, `strictPort: true` over HTTP and proxies `/api` with `changeOrigin: true`.

---

## 9. Build, test, and deployment

### 9.1 Prerequisites

- Node.js 22+ and npm (frontend and `server/` package)
- MySQL 8 server reachable with credentials that can create databases/tables (a local `dev-mysql` on `127.0.0.1:3307` is the default target)
- Docker (optional, for the Compose stack)

### 9.2 npm scripts

**Root (`package.json`)**

| Script | Command | Purpose |
| --- | --- | --- |
| `npm run dev` | `vite --host 0.0.0.0` | Start Vite dev server on port 5173 |
| `npm run build` | `tsc -b && vite build` | Type-check and build frontend into `dist/` |
| `npm run preview` | `vite preview --host 0.0.0.0` | Preview built frontend |
| `npm run format` / `format:check` | Prettier | Format / verify formatting |
| `npm run server:install` | `npm --prefix server install` | Install API dependencies |
| `npm run server:dev` | `npm --prefix server run dev` | Start API with `tsx watch` (migrations run at startup) |
| `npm run server:build` | `npm --prefix server run build` | Compile API to `server/dist` |
| `npm run server:start` | `npm --prefix server run start` | Run compiled API (`node dist/index.js`) |
| `npm run server:migrate` | `npm --prefix server run migrate` | Apply pending SQL migrations |
| `npm run server:test` | `npm --prefix server run test` | Run API integration tests |

**Server (`server/package.json`)**: `dev` (`tsx watch src/index.ts`), `build` (`tsc -p tsconfig.json`), `start` (`node dist/index.js`), `migrate` (`tsx src/db/migrate-cli.ts`), `typecheck` (`tsc -p tsconfig.json --noEmit`), `test` (`tsx --test test/*.test.ts`). Engine: Node `>=22`.

### 9.3 Local development setup

1. Install dependencies:
   ```bash
   npm install
   npm run server:install
   ```
2. Create `server/.env` from `server/.env.example` and set `DB_PASSWORD` (defaults target `127.0.0.1:3307`, user `root`, database `password_manager`).
3. Start the API:
   ```bash
   npm run server:dev
   ```
   The runner creates the database if missing and applies migrations. Verify with `GET http://127.0.0.1:3000/api/health`.
4. Start the frontend in another terminal:
   ```bash
   npm run dev
   ```
   Open `http://localhost:5173`. Vite proxies `/api` to `http://127.0.0.1:3000`. Keep `COOKIE_SECURE=false` for local HTTP.
5. Optional standalone migration: `npm run server:migrate`.
6. Optional production build check: `npm run build` and `npm run server:build`.

### 9.4 Automated tests

`server/test/api.test.ts` uses Node's test runner (`node:test` via `tsx --test`), `assert/strict`, and Fastify `app.inject()` (no network socket).

- Test config: `NODE_ENV=test`, `DB_NAME=process.env.TEST_DB_NAME || "password_manager_test"`, `AUTH_RATE_LIMIT_MAX=10000`, `COOKIE_SECURE=false`, other values inherited from the environment (so `server/.env`/`DB_PASSWORD` must be valid).
- Setup: runs `migrate(config)` (creating `password_manager_test` if needed), builds the app, cleans `test-%@example.test` users before/after.
- Tests are grouped into three suites (9 tests total):
  - **health (1):** `SELECT 1` path returns `{ status: "ok" }`.
  - **auth (4):** registration normalizes email, sets an `HttpOnly`/`SameSite=Lax` cookie, and `/me` returns the user; duplicate email (case-insensitive) and invalid payloads rejected; login accepts derived key, rejects wrong key/unknown email with identical error, normalizes email, logout revokes only that session while the original registration session remains valid; missing and expired sessions return `401` and expired rows are deleted.
  - **vault (4):** stores/returns/updates the envelope for the signed-in user; validates envelope and requires auth (anonymous `401`, invalid/missing/extra fields `400`); isolates vaults between users; unknown routes return JSON `404`.
- Running a single test file or filtering is possible via the `server` package's `tsx --test` invocation; run the full suite with `npm run server:test`.
- There is currently no checked-in frontend unit/E2E test suite; UI behavior has been verified with browser-driven checks during development (register, add/edit/delete, reveal/copy, search, refresh restore, lockout, invalid login, logout, IP arrow, layout at 390/800/900/1280px, menu/dialog behavior, action menu viewport positioning). Add automated frontend tests if the UI grows.

### 9.5 Docker images and Compose

**Root `Dockerfile` (frontend + Nginx):**

1. `node:22-alpine` builder: copy `package*.json`, `npm install`, copy repository, `npm run build` → `dist/`.
2. `nginx:alpine` runtime: copy `nginx.conf` to `/etc/nginx/conf.d/default.conf` and `dist/` to `/usr/share/nginx/html`; expose port 80; default Nginx command.

**`server/Dockerfile` (API):**

1. `node:22-alpine` builder: copy `package*.json`, `npm ci --no-audit --no-fund`, copy `tsconfig.json`, `src/`, `sql/`, run `npm run build`, prune dev dependencies (`npm prune --omit=dev ...`).
2. `node:22-alpine` runner: `NODE_ENV=production`, copy `node_modules`, `package.json`, `dist/`, `sql/`; expose 3000; run as non-root `node` user; `CMD ["node", "dist/index.js"]`.

**`docker-compose.yml`:**

| Service | Image/build | Container | Ports | Key settings |
| --- | --- | --- | --- | --- |
| `mysql` | `mysql:8.4` | `password-manager-mysql` | `127.0.0.1:${MYSQL_EXPOSED_PORT:-3308}:3306` | `MYSQL_ROOT_PASSWORD` required; `MYSQL_DATABASE=${DB_NAME:-password_manager}`; named volume `password_manager_mysql_data:/var/lib/mysql`; healthcheck `mysqladmin ping` every 5s (timeout 5s, retries 20, start period 15s) |
| `api` | build `./server` | `password-manager-api` | none published | `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=3000`, `DB_HOST=mysql`, `DB_PORT=3306`, `DB_USER=root`, `DB_PASSWORD=${MYSQL_ROOT_PASSWORD}`, `DB_NAME`, `COOKIE_SECURE="true"`; waits for `mysql` healthy; runs migrations at startup |
| `password-manager` | build `.` (root) | `password-manager` | `0.0.0.0:8080:80`, `0.0.0.0:8085:443` | Mounts `./nginx.conf` read-only and `./certs` read-only; depends on `api` |

**Nginx (`nginx.conf`):**

- Port 80: `301` redirect to `https://$host:8085$request_uri`.
- Port 443 TLS (`TLSv1.2`, `TLSv1.3`) using `/etc/nginx/certs/localhost.pem` and `localhost-key.pem` (the repository includes a local self-signed pair for localhost; replace for any real deployment).
- `client_max_body_size 10m` aligns with the API's 10 MiB body limit.
- Security headers on the HTTPS server: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- `location /api/`: `proxy_pass http://api:3000` (preserves the `/api/...` URI), HTTP/1.1, sets `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`, `proxy_read_timeout 30s`.
- `location /`: `try_files $uri $uri/ /index.html` for SPA routing.

**Run the stack:**

```bash
cp .env.example .env   # set MYSQL_ROOT_PASSWORD
docker compose up -d --build
# open https://localhost:8085 and accept the local self-signed certificate warning
docker compose down    # add -v only if you intend to delete the MySQL data volume
```

The frontend container depends on `api` but not on an API healthcheck; a brief `502` immediately after startup can occur while the API applies migrations and begins listening.

### 9.6 Manual verification checklist

For day-to-day verification after changes, use this browser-driven checklist against either local dev or Compose:

1. Register a new account → empty vault appears, `sessionStorage` contains `pm-authenticated` and `pm-session-master-password`.
2. Add a credential via the dialog → appears in the table/cards; `PUT /api/vault` succeeds.
3. Reveal/hide and copy password; copy username from the action menu.
4. Edit via action menu → dialog is prefilled; Save changes updates the row.
5. Search for matching and non-matching terms; clear search returns all rows; empty state renders.
6. Use the IP address arrow → `window.open(normalizedUrl, "_blank", "noopener,noreferrer")`.
7. Refresh the page with the tab session present → table restores without a sign-in form.
8. Clear `sessionStorage` and refresh → sign-in screen appears and `/api/auth/me` returns `401`.
9. Sign in with a wrong password → "Invalid email or password."; sign in correctly → vault opens.
10. Delete a credential via action menu; sign out → `sessionStorage` keys removed.
11. Check layouts at 390, 800, 900, and 1280px: no horizontal page scrollbar/overflow, cards below 900px, table at 900px+, action menu fixed in `body` within viewport and topmost, dialog accessible via label names, no page errors.
12. Run `npm run build`, `npm --prefix server run typecheck`, and `npm run server:test`.

---

## 10. Security model and threat analysis

### 10.1 Security controls implemented

| Area | Control |
| --- | --- |
| Password confidentiality | Master password never sent; only a PBKDF2-derived `authKey` is sent for authentication |
| Vault confidentiality | Browser-side AES-256-GCM with PBKDF2-HMAC-SHA-256 (600,000 iterations); fresh random salt and IV per save |
| Server-side verifier storage | scrypt (`N=16384, r=8, p=1`, 64-byte key, random 16-byte salt) encoded with parameters; constant-time comparison |
| Account enumeration on login | Same `401` message for unknown email and wrong password; dummy scrypt verification for unknown emails |
| Session token handling | 256-bit random token; only SHA-256 hash stored in DB; `HttpOnly`, `SameSite=Lax`, `Secure` configurable |
| Session lifetime | Configurable TTL (default 14 days); expired sessions rejected and deleted on presentation; logout revokes the session |
| Authorization | Vault queries and upserts are scoped by `request.user.id`; no cross-user access path; strict session check |
| Input validation | Strict Ajv schemas (`additionalProperties: false`, no coercion); email regex; max lengths on email, authKey, envelope metadata, ciphertext; 10 MiB body limit |
| Transport (Compose) | TLS at Nginx with HTTP→HTTPS redirect and HSTS-adjacent security headers; API not published to host |
| Rate limiting | Per-IP per-minute limit on register/login (default 20) |
| URL safety | IP/host links restricted to `http`/`https` and opened with `noopener,noreferrer` |
| Dependency surface | Frontend dependencies reduced to `react`, `react-dom`, `lucide-react`; backend has Fastify, cookie/rate-limit plugins, `mysql2`, `dotenv` |
| Error handling | 5xx details hidden from clients and logged server-side; JSON 404 handler |
| SQL safety | Parameterized queries for all user input |

### 10.2 Threat analysis

| Threat | Current mitigation | Residual risk / notes |
| --- | --- | --- |
| **XSS / malicious script on the app origin** | React escaping, no `dangerouslySetInnerHTML`, no third-party scripts, CSP is not configured | High impact: any same-origin script can read `sessionStorage` (including the master password), call the API with the session cookie, and read the decrypted DOM/in-memory credentials. The sessionStorage refresh design trades XSS resistance for refresh persistence. Add CSP and keep dependencies minimal if hardening. |
| **Server or database compromise** | Server stores only scrypt hashes of `authKey`, hashes of session tokens, emails, and AES-GCM ciphertext envelopes | Attacker cannot directly read vault plaintext. However, a stolen `authKey` hash is not directly usable (scrypt), but a live `authKey` or session cookie captured before compromise can impersonate a user. With both DB and ciphertext, offline guessing of weak master passwords is possible against PBKDF2 600k. |
| **Offline brute-force after DB + ciphertext leak** | PBKDF2-SHA-256 600,000 iterations, AES-256-GCM, per-save random salt | Weak or reused master passwords can be guessed offline. Use a long, unique master password. Minimum length is only 8 characters and there is no strength meter. |
| **Stolen session cookie** | `HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS, DB stores only hash, TTL default 14 days, logout revokes | A stolen cookie allows API access until expiry/logout. There is no device list, session rotation on privilege change, or per-session invalidation UI. The stolen cookie alone does not decrypt the vault. |
| **Stolen `authKey` (e.g., from client memory or logs)** | Not persisted in browser storage; server stores scrypt hash; TLS protects transit | An attacker holding a valid `authKey` can authenticate as the user (pass-the-hash) and read/overwrite the encrypted vault, but still cannot decrypt its contents without the master password. |
| **Network attacker / MITM** | Compose terminates TLS 1.2/1.3; `COOKIE_SECURE=true` in Compose | Local dev runs over HTTP. Compose uses a bundled self-signed localhost certificate; clients accepting the warning are not protected against an active MITM in that session. Real deployments must use a trusted certificate and HTTPS everywhere. |
| **CSRF** | `SameSite=Lax` cookie; API expects JSON request bodies | No explicit CSRF token. Lax blocks cross-site POSTs from sending the cookie; JSON content type adds friction for simple form posts. Same-site subdomain attacks are not fully mitigated. |
| **Rate-limit bypass / brute force online** | Per-IP limit on register/login (default 20/min); dummy hash timing mitigation | In-memory limiter is per process; distributed deployment needs a shared store (e.g., Redis) or proxy-level limits. `trustProxy: true` requires a trusted proxy that overwrites `X-Forwarded-For`; direct exposure lets clients spoof it. First-party clients share IPs (NAT). |
| **Session timing / enumeration** | Constant-time hash compare; dummy scrypt for unknown email; duplicate registration returns 409 | Registration reveals whether an email exists (409); login does not. Rate limiting mitigates mass enumeration. |
| **Malicious or corrupted vault/backup** | Strict server envelope schema; AES-GCM authentication detects tampering; client envelope header validation; backup format/version check | A corrupted/tampered ciphertext fails decryption with a generic error. A malicious but validly-encrypted backup can only be created by someone knowing its password; importing replaces the vault. No per-credential schema validation after decrypt. |
| **Dangerous URL in IP address field** | `toWebUrl` allows only `http:`/`https:`; opens with `noopener,noreferrer` | The target website's security is outside this app's control. Users can store arbitrary text in the encrypted vault. |
| **SQL injection** | Parameterized queries; validated DB name with safe character set for migration identifiers | Schema/table names come from code/migration files, not user input. |
| **Malicious file upload / oversized requests** | Import accepts `.json`/`application/json`, parses client-side after decryption; server caps envelope ciphertext at 8M chars and body at 10 MiB; Nginx caps at 10m | Client-side JSON parsing of a large backup can consume memory; import is user-initiated only. |
| **Supply chain / dependencies** | Small dependency set; lockfiles committed; server image uses `npm ci` and prunes dev deps | No automated dependency scanning/SBOM in repo. Root Dockerfile uses `npm install` rather than `npm ci`. |
| **Tab session storage / shared device** | sessionStorage is tab-scoped and cleared on logout/tab close; session expired handling clears local state | Leaving an unlocked tab open exposes the vault to anyone with the device. Closing a tab normally clears sessionStorage, but browser crash/session-restore behavior varies. No inactivity auto-lock or lock button. |
| **Legacy IndexedDB data** | Migrated only when decrypts with chosen master password; otherwise untouched; cleared after successful upload | Old local ciphertext may remain in browser storage indefinitely if not migrated; it is encrypted with its old password. |
| **Concurrent edits / lost updates** | None (last write wins) | Two tabs/devices editing concurrently can overwrite each other because the whole vault envelope is upserted without version checks. |
| **Server availability / DB outage** | `/api/health` checks DB; startup fails fast if config invalid; Compose MySQL healthcheck and restart policy | API returns generic 500 on DB errors; frontend shows status messages; no offline queue or retry logic beyond user retry. |
| **Secrets in environment / logs** | `.env` files gitignored; passwords/ciphertext not logged intentionally; 5xx logs error details | Compose passes MySQL root password as env var; process env/docker inspect can see it. Logs may include request metadata; avoid logging bodies. |

### 10.3 Deployment hardening guidance

- Serve only over HTTPS with a trusted certificate and set `COOKIE_SECURE=true`; never expose the API without a trusted reverse proxy that sets forwarding headers and rate-limits at the edge.
- Use a dedicated least-privilege MySQL user for the API rather than `root`; disable `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` when using TLS or a pinned server key to a remote database.
- Add a Content-Security-Policy at Nginx for the SPA (the current config sets only the four headers listed above) to reduce XSS impact.
- Consider a shared rate-limit store if running multiple API instances.
- Back up the MySQL volume and/or export encrypted vault backups regularly; test restore. Protect backups knowing they still depend on master-password strength.
- Replace the bundled local self-signed certificate and avoid exposing port 8080/8085 to untrusted networks without further hardening.
- Keep dependencies updated and review the security implications of any new script/asset on the app origin.

---

## 11. Operations and troubleshooting

### 11.1 Health and logs

- Health: `GET /api/health` (through Nginx: `https://localhost:8085/api/health`; local dev: `http://127.0.0.1:3000/api/health`).
- Compose container status/logs:
  ```bash
  docker compose ps
  docker compose logs -f api
  docker compose logs -f mysql
  ```
- API logs use Fastify/Pino: `debug` in development, `info` in production (`NODE_ENV=production`), disabled in tests. Startup logs list applied migrations.
- Server image runs as the `node` user in `server/Dockerfile`.

### 11.2 Backups and data management

- **MySQL volume:** `password_manager_mysql_data`. `docker compose down` keeps it; `docker compose down -v` deletes it.
- **Logical backup example:**
  ```bash
  docker exec password-manager-mysql sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction password_manager' > backup.sql
  ```
  Backups contain emails, scrypt hashes, session hashes, and encrypted envelopes — still protect them, but vault contents require the master password to decrypt.
- **User deletion:** `DELETE FROM users WHERE id = ?` cascades to sessions and vault. There is no account-deletion UI or API endpoint.
- **Vault export/import:** available in the UI as encrypted JSON (fresh encryption for export; re-encryption under the signed-in account password on import).

### 11.3 Common issues

| Symptom | Likely cause / fix |
| --- | --- |
| API exits with "DB_PASSWORD is required..." | `server/.env` missing or running from a different working directory / no env injected. Copy `server/.env.example` to `server/.env` and set `DB_PASSWORD` (or pass env vars in Compose). |
| `ECONNREFUSED` connecting to MySQL | MySQL not running or wrong `DB_HOST`/`DB_PORT`. Local default is `127.0.0.1:3307`; Compose uses `mysql:3306` internally. Check `dev-mysql`/Compose health. |
| Migration fails midway | MySQL DDL auto-commits and failed files are not recorded. Inspect error; make migrations idempotent or repair partial objects, then rerun `npm run server:migrate`. Never edit already-applied migration files. |
| Sign-in says "Unable to reach the server" | API not running, Vite proxy target wrong (`VITE_API_PROXY_TARGET`), or Compose API still starting. Check `/api/health` and container logs. |
| `401` immediately after login / session not sticking | Cookie is `Secure` but site is HTTP (`COOKIE_SECURE=true` over HTTP), or frontend/API are on different origins without proxy. For local HTTP set `COOKIE_SECURE=false`; use same-origin proxy. |
| Browser cert warning on `https://localhost:8085` | Expected for the bundled self-signed localhost certificate. Accept for local use or replace certs for real deployments. |
| `502 Bad Gateway` from Nginx | API container not ready, crashed, or failed migrations. Check `docker compose logs api`. |
| `413` on vault save | Vault envelope exceeds limits (ciphertext 8,000,000 chars or request body > 10 MiB / Nginx `client_max_body_size`). Reduce vault size/notes. |
| `429` on login/register | Rate limit exceeded (`AUTH_RATE_LIMIT_MAX`, default 20/min/IP). Wait or raise the limit appropriately. |
| Table/cards switch unexpectedly around 900px | Expected responsive behavior (`(max-width: 899.95px)` cards; 900px+ table). |
| Action menu appears clipped or off-screen | Should not happen: menu is portaled to `body` with `position: fixed`. Verify CSS is rebuilt (`npm run build` or dev server) and custom CSS has not overridden `.fixed`/z-index. |
| Refresh returns to sign-in instead of restoring vault | Tab session flag/password missing (new tab, tab closed/reopened, storage cleared), server session expired/revoked, or vault cannot decrypt with the saved password. The app clears state and calls logout in this case; sign in again. |
| "Unable to decrypt your vault with that master password" | Wrong master password for an existing vault, or corrupted/tampered vault envelope. The login verifier and vault encryption key are independent, so sign-in can succeed while decryption fails if the stored envelope was not encrypted with the same master password (for example after manual database edits or data corruption). No recovery exists. |
| Import fails | File is not valid JSON or not `format: "personal-password-manager"`, `version: 1`; or entered backup password is wrong; or save failed (including `401` session expiry). |
| Docker Compose fails with "Set MYSQL_ROOT_PASSWORD in .env" | Root `.env` missing `MYSQL_ROOT_PASSWORD`. Copy `.env.example` and set it. |
| Tests fail connecting to DB | `server/.env`/env not configured or MySQL unavailable; tests use `password_manager_test` on the same server and need create-database privileges. |

---

## 12. Extending the system

### 12.1 Adding or changing API behavior

1. Add route logic and (if needed) a JSON schema in `server/src/app.ts`; keep `additionalProperties: false` and explicit bounds for user-controlled fields.
2. Use `preHandler: requireUser` for any per-user data and scope SQL by `request.user.id`.
3. Add integration tests in `server/test/api.test.ts` using `app.inject()`; keep test data prefixed `test-` so cleanup remains safe.
4. Run `npm --prefix server run typecheck` and `npm run server:test`; update [Section 7](#7-api-reference).

### 12.2 Adding a migration

1. Create `server/sql/NNN_description.sql` with the next numeric prefix (e.g., `002_add_feature.sql`). Use idempotent DDL where practical (`CREATE TABLE IF NOT EXISTS`, guarded `ALTER TABLE`).
2. Never modify an applied migration. The runner applies new files in filename order on startup or via `npm run server:migrate`.
3. Update [Section 5](#5-database) with the schema change.

### 12.3 Changing crypto or envelope format

- The vault envelope version and server schema are coupled: `vaultEnvelopeSchema` in `server/src/app.ts`, `EncryptedVault`/`VaultData` in `src/types.ts`, `encryptVault`/`decryptVault` in `src/services/crypto.ts`, and backup format validation in `src/services/backup.ts`.
- Do not weaken `iterations` bounds or ciphertext limits without considering server body limits and backward compatibility.
- Support decrypting old envelope versions before switching encryption to a new version, or migration will make existing vaults unreadable. Update the technical docs' crypto section and verification tests in the same change.

### 12.4 Adding a configuration variable

1. Add parsing/validation in `server/src/config.ts` (use `readPositiveInt`/`readBoolean` patterns or add a strict parser) and include it in `AppConfig`.
2. Document it in `server/.env.example`, the root `.env.example`/`docker-compose.yml` if it affects Compose, and [Section 8](#8-configuration-reference).

### 12.5 Frontend conventions

- Keep shared visual recipes in `src/ui.ts` and design tokens in `src/style.css`; use Tailwind utilities and literal class names so Tailwind's scanner emits them.
- Keep modal/menu overlays portal-rendered to `document.body` with fixed positioning to avoid clipping in the table/card containers.
- Preserve the accessible naming conventions (`<label htmlFor>`, exact `aria-label`s, required asterisks outside `<label>` as `aria-hidden`).
- Preserve the table's DOM structure/columns at `>= 900px` and the cards below; the action menu trigger and IP-arrow flows are covered by browser checks.
- Any change to session/auth flow must keep the flag semantics in `src/services/session.ts` and the lockout behavior (no flag → logout + sign-in) intact unless intentionally redesigned and documented.

### 12.6 Implementing a master-password change (not currently supported)

Changing the master password would require a coordinated flow: verify the current password, derive the new `authKey`, update `users.auth_hash` (new scrypt hash) server-side, re-encrypt the vault envelope client-side with the new master password, update `sessionStorage`, and revoke or rotate other sessions. None of these endpoints exist today; an import/export workaround does not change the login password.

---

## 13. Verification checklist and related docs

**Before merging backend/frontend changes:**

- [ ] `npm run build` passes (TypeScript project build + Vite production build).
- [ ] `npm --prefix server run typecheck` passes.
- [ ] `npm run server:test` passes against MySQL (9/9 currently).
- [ ] Manual/browser checklist in [Section 9.6](#96-manual-verification-checklist) passes, including responsive widths and session flag behavior.
- [ ] No secrets (`.env`, DB passwords, master passwords) are staged or logged.
- [ ] `README.md` and the documents in `docs/` are updated for any behavior, API, schema, config, or security changes.

**Related documents:**

- [Documentation index](./README.md)
- [Project Overview](./PROJECT_OVERVIEW.md)
- [Root README](../README.md)
