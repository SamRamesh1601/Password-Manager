# V2 Progress Tracker

Branch: `feature/v2-foundation` (based on `feature/mysql-fastify-auth` @ `7e908b8`).
Legend: `[x]` done · `[ ]` pending · `[~]` written but **not executed/verified** (see "Verification status").
Updated at every checkpoint. Design reference: `docs/V2_*.md` proposal documents.

## Verification status (honest)

| Check | Status |
| --- | --- |
| `npm --prefix server run typecheck` | **Passed** (checkpoint 1) |
| Pure unit tests (`test/permissions.test.ts`: role × permission matrix, Personal Vault guards, audit allow-list) | **Passed, 65 tests** (checkpoint 1) |
| SQL migrations 002–005 | **Smoke-tested on MariaDB 10.11 only** (collation swapped): apply, re-apply (idempotent), backfill counts, and the invariants (one personal vault per user, one active owner, one pending invite, RESTRICT on owner delete). **Not run on MySQL 8.4.** |
| Server typecheck + pure tests (`permissions`, `useragent`) | **Passed, 66 tests** (checkpoint 2) |
| Frontend `npm run build` | **Passed** (checkpoint 2); `dist/index.html` has no inline script/style |
| Browser E2E (Playwright, strict CSP, API mocked) | **Passed** (checkpoint 2): sign-up, 6-item nav, Projects create/delete (type-name confirm), Personal Vault + credential menu, no CSP violations, no horizontal scroll at 390px, `X-PM-Client` on every call. API is mocked, so this does not exercise the real server. |
| nginx config (`nginx -t`, headers, rate limit) | **Verified** with a scratch config: CSP/COOP/CORP/X-Frame-Options served; auth limiter returned 429 after the burst. Not run through Docker Compose. |
| Client crypto module tests (`npm run test:crypto`, 14 tests, real Web Crypto + HPKE in Node) | **Passed** (checkpoint 3): round trips, wrong password, flipped bits in every field, AAD binding (vault/credential/key version/record version), swapped public key, HPKE envelope bound to vault/recipient/version, forged-sender envelope rejected, payload schema, 20,000 unique nonces |
| Server integration tests on **MariaDB 10.11** (scratch copy with the collation swapped; **not MySQL 8.4**) | **100 of 102 passed** (checkpoint 3). The 2 failures are V1 vault tests: V1 uses `INSERT … AS new ON DUPLICATE KEY UPDATE`, MySQL 8.0.19+ syntax that MariaDB rejects. Not a regression, but **unconfirmed on MySQL 8.4**. |
| Client ↔ server round trip (scratch script, MariaDB) | **Passed**: keys, vault envelope, create/update credential on device A; fresh unlock on "device B" with only the password; DB ciphertext holds no plaintext. Not shipped as a test file. |
| MySQL integration tests (`test/vaults.test.ts`, existing `test/api.test.ts`, migration runner lock/checksum) | **Written, not executed.** No MySQL 8.4 in the build sandbox. Run `npm run server:test` locally against MySQL 8.4 before merging. |

Defect found by the smoke test and fixed: a stored generated column over a `CASCADE` foreign-key column is rejected (MySQL has the same rule). Replaced by flag columns + `CHECK` + unique index.

## Checkpoint 1 — Server foundation (Phase 2, part 1)

- [x] Branch created from the V1 feature branch
- [x] Progress tracker (this file)
- [~] Migration runner: advisory lock + checksum column + checksum verification (typechecks; not executed)
- [~] `002_v2_users_sessions.sql` (users.public_id/auth_version/deleted_at, sessions metadata) — idempotent
- [~] `003_v2_crypto_keys.sql` (`user_crypto_keys`, `user_migrations`)
- [~] `004_v2_vaults.sql` (`vault_spaces`, `vault_members`, `vault_credentials`, `vault_key_envelopes`, `vault_invitations`, `audit_logs`)
- [~] `005_v2_backfill_personal_vaults.sql` (one Personal Vault per existing user)
- [~] Register creates `public_id` + Personal Vault + owner membership in one transaction
- [x] Authorization registry (`authz/permissions.ts`) — unit-tested
- [~] `authorize()` (404 for non-members, 403 for missing permission) — needs MySQL run
- [x] Audit metadata allow-list — unit-tested
- [~] Audit writes in the same transaction — needs MySQL run
- [~] Vault routes: `GET/POST /api/vaults`, `GET/PATCH/DELETE /api/vaults/:id`
- [~] CSRF guard (`X-PM-Client` header) for new non-GET routes
- [x] Tests: permission registry (pure) — passing
- [~] Tests: vault API / migration runner (MySQL) — written, not executed
- [ ] Run MySQL integration tests on MySQL 8.4 (user)

## Checkpoint 2 — Phase 2, part 2

- [x] Navigation shell: Personal Vault / My Projects / Shared With Me / Invitations / Activity / Settings (`src/modules/navigation`)
- [x] Projects UI: list, create, rename, delete with type-the-name confirmation (`src/modules/projects`); Shared With Me/Invitations/Activity/Settings are placeholders
- [x] API client sends `X-PM-Client: 1`; `ApiError.code`; vault/project calls
- [~] Session metadata (`user_agent`, `last_seen_at`) + `GET /api/auth/sessions`, `POST /api/auth/sessions/revoke-others`, `DELETE /api/auth/sessions/:id` (typechecks; `describeUserAgent` unit-tested; routes need MySQL run)
- [~] `test/sessions.test.ts` written, not executed
- [x] Nginx: strict CSP, COOP/CORP, edge rate limits (auth 30 r/min, API 20 r/s) — verified with scratch config
- [x] HSTS intentionally left off by default (per-hostname; documented in `nginx.conf`); enable for real domains
- [x] Compose: API healthcheck; nginx waits for healthy API (not run under Docker)
- [x] Dockerfile uses `npm ci`
- [ ] Envelope upload at project creation (needs client crypto, Phase 3)
- [ ] Full split of `App.tsx` (credentials area still inline)
- [ ] Least-privilege DB users
- [ ] Prettier reports style issues in 19 existing files (not addressed)

## Checkpoint 3 — Phase 3, part 1: crypto + credential API

- [x] Client crypto module `src/crypto/v2/` (format/AAD builders, user key record, HPKE vault-key envelopes, credential encrypt/decrypt, payload validation). Dependency added: `@hpke/core` 1.10.1 (pinned, lockfile committed). **Not externally reviewed (gate D-14).**
- [x] `GET/PUT /api/keys/me` (one-time create; server checks shape/size only, computes the fingerprint)
- [x] `GET/PUT /api/vaults/:id/envelope/me` (owner initializes a vault once; sets `crypto_state = ready`)
- [x] `GET/PUT/PATCH/DELETE /api/vaults/:id/credentials[/:cid]` with per-record optimistic concurrency, key-version check, role checks, `ROTATION_REQUIRED` write block, audit rows without ciphertext
- [x] Tests: `server/test/credentials.test.ts` (MariaDB-run only), `src/crypto/v2/crypto.test.ts`
- [x] Bugs found by running the tests and fixed: (1) `DELETE /api/auth/sessions/:id` used an integer schema but the app disables type coercion, so every revoke returned 400 (shipped in checkpoint 2); (2) the global error handler was registered after the plugins, so route errors lost their friendly `error` message (clients saw "Conflict" instead of the text)
- [ ] **Not done: the UI still uses the V1 encrypted blob.** Switching the Personal Vault UI to these APIs is deliberately deferred until the V1→V2 migration (Phase 6) exists, otherwise existing V1 data would be hidden.
- [ ] Idle lock + unlock screen, V1 import, V2 backup (next checkpoint)
- [ ] Master-password change / re-wrap, recovery key (D-09), key-record replacement
- [ ] Public-key fingerprint UI and pinning (Phase 4/5)

## Later phases (pending)

- [ ] Phase 3 — client crypto module, credential CRUD API + UI, idle lock, backups
- [ ] Phase 4 — HPKE sharing, confirm flow, atomic key rotation (after crypto review gate)
- [ ] Phase 5 — invitations, members, roles UI, activity, ownership transfer
- [ ] Phase 6 — V1→V2 client migration wizard
- [ ] Phase 7 — hardening, a11y, performance, Docker verification, docs sync

## Things that still need your decision or action

- [ ] Run the MySQL integration tests locally (or allow MySQL downloads for the sandbox).
- [ ] Rotate `DB_PASSWORD` from the shipped `server/.env`; untrack `certs/localhost-key.pem`.
- [ ] Confirm defaults D-01…D-20 (taken as approved by "start").
