# Personal Password Manager — Project Overview

> **Document type:** Project overview (general audience)
> **Last reviewed:** 2026-12-27
> **Related documents:** [Documentation index](./README.md) · [Technical Documentation](./TECHNICAL_DOCUMENTATION.md) · [Root README](../README.md)

## 1. What is this project?

**Personal Password Manager** is a private, account-based password vault for storing login details and related infrastructure notes in one encrypted place.

Users create an account with an email address and a master password. The browser encrypts the entire vault before it is sent to the server, so the backend stores only ciphertext and the information required to authenticate the account. Users can add, edit, delete, search, reveal, copy, import, and export credentials.

The project is designed as a personal, self-hosted tool. It is not a commercial password manager and has not been professionally security-audited.

## 2. Why it exists

The project aims to combine the convenience of a synced password vault with a simple, inspectable, zero-knowledge design:

- **Private by design:** vault contents are encrypted and decrypted in the browser with a key derived from the master password.
- **Account-based sync:** a Fastify + MySQL backend gives each user their own encrypted vault across sign-ins.
- **Simple deployment:** a Docker Compose stack runs MySQL, the API, and an Nginx-served frontend together.
- **Easy to read and use:** a warm, low-glare "Paper" visual theme, larger typography, and generous touch targets make the app comfortable for users of all ages, including users over 40.
- **Familiar workflow:** the credential table, search, reveal/copy controls, responsive mobile cards, and encrypted import/export are straightforward and uncluttered.

## 3. Intended users and accessibility

The primary user is an individual managing personal or small-team infrastructure credentials, such as server logins, router/admin accounts, and website passwords.

Accessibility and ease of use are explicit product goals:

- Body and control text is larger than a typical dense admin interface, with 15px text on buttons and inputs, 13–14px table content, and 24–30px headings.
- Primary buttons and menu items are at least 44px tall, inputs are about 46px tall, and icon buttons are 36–40px; the sign-in mode switch is 40px tall.
- Color is paired with text, icons, and labels rather than being the only signal.
- Focus rings are visible for keyboard users, dialogs and menus support Escape, and the floating action menu supports arrow-key navigation.
- Layouts are responsive from narrow phones to wide desktops, with no horizontal page scrollbar.

## 4. Feature overview

### Account and session

- Create an account with an email address and master password (minimum 8 characters when registering).
- Sign in, sign out, and automatically restore the unlocked vault after a browser refresh within the same tab.
- Closing the tab clears the tab-scoped session state; opening the app again without that state signs the user out and returns to the sign-in screen.
- The older **Lock** button and separate unlock screen have been removed. Refresh restore is handled by a `sessionStorage` auth flag plus a valid server session.

### Vault and credential management

- Add a credential with **Title** (required), **Username**, **Password**, **IP address**, and **Notes**.
- Edit any credential, delete it with confirmation, and copy the username from the row action menu.
- Search across title, username, IP address, and notes as you type, with a clear-search control.
- Reveal or hide a password per row and copy it with one click.
- Open a credential's IP address or hostname in a new browser tab with the arrow button beside the address. Bare addresses default to `http://`; only `http` and `https` URLs are allowed.
- Desktop layout (900px and wider) shows a fixed-column credential table: **Title / Username**, **Password**, **IP address**, **Notes**, and **Actions**.
- Narrower layout (below 900px) shows the same data as stacked credential cards.

### Backup and migration

- Export the current vault as an encrypted JSON backup, freshly encrypted with the account's master password.
- Import an encrypted backup after entering its backup password; the imported credentials replace the current vault and are re-encrypted with the signed-in account's master password.
- When a user creates an account and a legacy local IndexedDB vault exists that decrypts with the chosen master password, that vault is uploaded to the new account and removed from local storage. Otherwise the legacy vault is left untouched.

### Security and privacy

- Browser-side AES-256-GCM vault encryption with PBKDF2-HMAC-SHA-256 key derivation (600,000 iterations).
- A separate login verifier derived from the master password and email; the master password never leaves the browser.
- Server-side scrypt hashing of the login verifier, constant-time comparison, and a dummy hash verification for unknown emails to reduce timing differences.
- Random session tokens stored only as SHA-256 hashes in MySQL, delivered in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production over HTTPS).
- Rate limiting on registration and login, strict request validation, and per-user vault isolation.

## 5. How it works at a high level

```text
┌──────────────────────────── Browser (React) ────────────────────────────┐
│  Master password                                                        │
│    ├─► PBKDF2 + email salt ──► authKey ──► POST /api/auth/*             │
│    └─► PBKDF2 + vault salt ──► AES-256-GCM encrypted vault (JSON)       │
│                                                                         │
│  sessionStorage: tab-scoped auth flag + master password for refresh     │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    │ HTTPS (local dev: Vite proxy over HTTP)
                                    ▼
                         Nginx (static frontend + /api proxy)
                                    │
                                    ▼
                         Fastify API (server/)
                          ├─ registers / signs in users
                          ├─ issues session cookies
                          └─ stores and returns encrypted vault envelopes
                                    │
                                    ▼
                         MySQL 8.4 (users, sessions, vaults)
```

The browser never sends the master password or plaintext credentials. The server validates and stores the encrypted vault envelope and returns it on later sign-ins, where the browser decrypts it locally.

For a detailed walkthrough, see [How it works](./TECHNICAL_DOCUMENTATION.md#2-architecture) in the technical documentation.

## 6. Security and privacy at a glance

| Question | Answer |
| --- | --- |
| Does the server ever see the master password? | **No.** The browser derives a login verifier (`authKey`) and an independent vault encryption key from it; only the verifier is sent during authentication. |
| Can the server read credentials? | **No.** It stores the encrypted vault envelope; decryption happens in the browser with the master password. |
| What does the server store? | Account email, a salted scrypt hash of the login verifier, SHA-256 hashes of session tokens, session expiry timestamps, and the encrypted vault envelope (JSON) with timestamps. |
| What happens if I forget my master password? | There is **no recovery**. The master password is required to decrypt the vault; the server cannot reset it or recover vault contents. |
| What happens on refresh? | If the tab's `sessionStorage` auth flag and master password are present and the server session is valid, the vault is decrypted and the table is restored directly. Otherwise the app revokes the server session and returns to sign-in. |
| Is the session cookie JavaScript-readable? | **No.** It is `HttpOnly`, `SameSite=Lax`, and marked `Secure` when served over HTTPS. However, the master password is kept in `sessionStorage` for refresh restore, so scripts running in the page could read it. This is a deliberate trade-off. |
| What are the main limitations? | The project is a personal tool and has not been professionally audited. A weak master password can be brute-forced offline if both the database and a user's vault ciphertext leak. There is no password reset, email verification, or multi-factor authentication. |

The full threat model and residual risks are documented in [Security model and threat analysis](./TECHNICAL_DOCUMENTATION.md#10-security-model-and-threat-analysis).

## 7. User experience overview

### First visit

1. The sign-in screen opens with an option to create an account.
2. The user enters an email address, a master password (at least 8 characters), and confirmation.
3. After account creation, the empty vault opens immediately. If an older local IndexedDB vault can be decrypted with that master password, it is migrated automatically.

### Returning use

1. The user signs in with their email and master password.
2. The browser derives the login verifier, signs in, downloads the encrypted vault, and decrypts it locally.
3. The credentials table (or cards on small screens) appears with search, import/export, and add controls.

### Refreshing and signing out

- **Refresh in the same tab:** the vault table is restored directly; no sign-in prompt.
- **Session flag missing:** the app calls logout to revoke the server session and shows the sign-in screen.
- **Sign out:** clears local tab session state, revokes the server session, and returns to sign-in.

### Visual design

The interface uses Tailwind CSS v4 with a "Paper" theme defined as design tokens:

- Warm, low-glare canvas and sheet tones (`#f3efe6`, `#fffdf8`, `#faf6ee`) with dark ink text (`#24211c`).
- Ink-blue accent (`#3f5b8b`) for primary actions and links; green for positive status; red for destructive actions.
- Rounded corners, subtle borders, and soft elevation shadows for cards, menus, dialogs, and the sign-in panel.
- Floating row action menu and add/edit dialog rendered at the document root so they are never clipped by the table.

## 8. Technology stack

| Layer | Technology | Role |
| --- | --- | --- |
| Frontend | React 18, TypeScript, Vite 6 | Single-page application and build tooling |
| Styling | Tailwind CSS v4 (`@tailwindcss/vite`) | Utility-first styling with Paper design tokens in `@theme` |
| Icons | Lucide React | Interface icons |
| Browser crypto | Web Crypto API | PBKDF2-SHA-256 key derivation and AES-256-GCM vault encryption |
| Backend | Node.js 22+, Fastify 5, TypeScript | REST API, auth, validation, rate limiting |
| Database | MySQL 8.4, `mysql2` | Users, sessions, encrypted vault storage, migration tracking |
| Reverse proxy / static hosting | Nginx (Alpine image) | Serves built frontend, TLS termination, `/api` proxy |
| Containers | Docker Compose | MySQL + API + Nginx stack |
| Tests | Node.js test runner (`tsx --test`) | API integration tests against MySQL |

## 9. Deployment and runtime options

### Docker Compose (self-contained)

1. Copy `.env.example` to `.env` and set `MYSQL_ROOT_PASSWORD`.
2. Run `docker compose up -d --build`.
3. Open `https://localhost:8085` and accept the local self-signed certificate warning.

Services started:

- `mysql`: MySQL 8.4, data in the named volume `password_manager_mysql_data`, exposed locally on `127.0.0.1:3308` by default.
- `api`: Fastify API on the private Compose network, running migrations automatically at startup.
- `password-manager`: Nginx serving the built frontend; HTTP on port 8080 redirects to HTTPS on port 8085; `/api/` is proxied to the API.

### Local development

- Run a MySQL 8 server (the default config targets a local `dev-mysql` on `127.0.0.1:3307`).
- Configure `server/.env` from `server/.env.example`.
- Start the API with `npm run server:dev` (port 3000) and Vite with `npm run dev` (http://localhost:5173, proxying `/api` to port 3000).
- Run API integration tests with `npm run server:test`.

Exact commands and environment variables are listed in the [Root README](../README.md#local-development) and the [Configuration reference](./TECHNICAL_DOCUMENTATION.md#8-configuration-reference).

## 10. Project structure (overview)

```text
Password-Manager/
├─ src/                         React frontend
│  ├─ App.tsx                   Main app, auth/session state, vault table/cards
│  ├─ style.css                 Tailwind import + Paper design tokens
│  ├─ ui.ts                     Shared button/input/alert recipes
│  ├─ components/               AuthScreen, CredentialDialog, ActionMenu
│  └─ services/                 api, crypto, authCrypto, session, backup, address, storage
├─ server/                      Fastify + MySQL API (separate npm package)
│  ├─ src/                      app, config, security, db helpers
│  ├─ sql/                      SQL migrations
│  └─ test/                     Integration tests
├─ docs/                        Project overview, technical documentation, docs index
├─ docker-compose.yml           MySQL + API + Nginx
├─ nginx.conf                   TLS, static frontend, /api proxy
├─ Dockerfile                   Frontend build + Nginx image
├─ .env.example                 Compose environment template
└─ README.md                    Quick start and project summary
```

## 11. Current status and limitations

**Current status:** Account-based vault with Fastify/MySQL persistence, tab-scoped refresh restore, Tailwind Paper interface, enlarged accessibility sizing, encrypted import/export, and Docker Compose deployment. The documentation in this folder describes the implementation on the open feature branch / PR for this work.

**Known limitations:**

- No password reset or recovery flow. Forgetting the master password means losing access to vault contents.
- No email verification, multi-factor authentication, or account deletion UI.
- No live multi-device sync or conflict resolution: a vault is fetched on sign-in/refresh and saved as a whole on each change; concurrent edits from multiple tabs/devices use last-write-wins.
- No inactivity auto-lock; refresh restore is tab-scoped, and closing the tab clears `sessionStorage`.
- No credential password generator, password strength meter, sharing, folders, or audit history.
- Backup files and database dumps still depend on a strong master password for confidentiality.
- Not professionally audited; evaluate and harden for your own environment before exposing it beyond a trusted network.

## 12. Documentation map

| Need | Read |
| --- | --- |
| High-level understanding of the product | This document |
| Documentation index and reading paths | [docs/README.md](./README.md) |
| Architecture, crypto, API, database, config, deployment, testing, threats | [Technical Documentation](./TECHNICAL_DOCUMENTATION.md) |
| Quick start and common commands | [Root README](../README.md) |
