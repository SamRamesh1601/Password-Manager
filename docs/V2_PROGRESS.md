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

## Checkpoint 2 — Phase 2, part 2 (pending)

- [ ] Envelope upload at project creation (needs client crypto)
- [ ] Frontend module split of `App.tsx`; navigation (Personal Vault / My Projects / Shared With Me / Invitations / Activity / Settings)
- [ ] Projects UI (create, list, rename, delete)
- [ ] Nginx: CSP, HSTS, edge rate limits; API healthcheck in Compose
- [ ] Session metadata capture (`user_agent`, `last_seen_at`) + session list/revoke
- [ ] Least-privilege DB users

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
