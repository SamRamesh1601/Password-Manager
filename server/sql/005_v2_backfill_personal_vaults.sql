-- V2: one Personal Vault (+ owner membership + migration row) per existing user. Idempotent.
-- No key material is created here; vaults stay `uninitialized` until the browser uploads the first envelope.

INSERT INTO vault_spaces (id, type, name, owner_id, status, crypto_state, key_version, personal_flag)
SELECT UUID(), 'personal', 'Personal Vault', u.id, 'active', 'uninitialized', 1, 1
FROM users u
WHERE NOT EXISTS (SELECT 1 FROM vault_spaces v WHERE v.type = 'personal' AND v.owner_id = u.id);

INSERT INTO vault_members (vault_id, user_id, role, status, joined_at, owner_flag)
SELECT v.id, v.owner_id, 'owner', 'active', CURRENT_TIMESTAMP(3), 1
FROM vault_spaces v
WHERE v.type = 'personal'
  AND NOT EXISTS (SELECT 1 FROM vault_members m WHERE m.vault_id = v.id AND m.user_id = v.owner_id);

INSERT INTO user_migrations (user_id, state)
SELECT u.id, 'not_started'
FROM users u
WHERE NOT EXISTS (SELECT 1 FROM user_migrations m WHERE m.user_id = u.id);
