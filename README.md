# Personal Password Manager

A minimal, browser-based password vault. It has no backend, API server, or database server.

## Features

- Single-page credential table
- Add, edit, delete credentials
- Search by title, username, IP address, or notes
- Reveal/hide passwords and copy passwords/usernames
- Encrypted JSON import/export
- Master-password unlock
- AES-256-GCM encryption using the browser Web Crypto API
- IndexedDB stores only the encrypted vault
- Docker + Nginx deployment

## Run locally

Requirements: Node.js 22+ and npm.

```bash
npm install
npm run dev
```

Open the local URL printed by Vite.

## Run with Docker

```bash
docker compose up -d --build
```

Open http://localhost:8085

Stop:

```bash
docker compose down
```

## Important storage behavior

The browser stores the encrypted vault in IndexedDB for the current browser profile and origin. Docker serves the static frontend only; it does not store vault data. Browser storage can be cleared by the user or browser, so export regular encrypted backups.

Importing a backup replaces the currently unlocked vault after confirmation. The backup's master password is requested to decrypt it; the imported records are then re-encrypted with the currently unlocked vault's master password.

## Security notes

- Vault contents are encrypted as a whole with AES-256-GCM.
- A random 16-byte salt and 12-byte nonce are generated for each encryption.
- PBKDF2-HMAC-SHA-256 with 600,000 iterations derives the AES key using the Web Crypto API. This is a browser-native compromise; Argon2id would be preferable where a vetted implementation is available.
- The master password is not persisted by the app.
- The browser app must be served from localhost or HTTPS for secure Web Crypto APIs.
- Clipboard access is browser-permission dependent.
- This is a useful personal project starter, not a professionally audited password manager. Do not use it as the only copy of critical credentials until it has been reviewed and tested.

## Notes

The UI intentionally excludes dashboard pages, password generation, registration, cloud sync, and backend services.
