-- V2 container, membership, credential, envelope, invitation and audit tables.
-- The V1 table `vaults` is intentionally left untouched (ADR-D1); the V2 container is `vault_spaces`.

CREATE TABLE IF NOT EXISTS vault_spaces (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    type ENUM('personal', 'project') NOT NULL,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(500) NULL,
    owner_id INT UNSIGNED NOT NULL,
    status ENUM('active', 'deleted') NOT NULL DEFAULT 'active',
    crypto_state ENUM('uninitialized', 'ready') NOT NULL DEFAULT 'uninitialized',
    key_version INT UNSIGNED NOT NULL DEFAULT 1,
    rotation_required TINYINT(1) NOT NULL DEFAULT 0,
    row_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
    deleted_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    personal_flag TINYINT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_vault_spaces_personal_owner (owner_id, personal_flag),
    CONSTRAINT ck_vault_spaces_personal CHECK (COALESCE(personal_flag, 0) = (type = 'personal')),
    KEY idx_vault_spaces_owner (owner_id, type, status),
    CONSTRAINT fk_vault_spaces_owner FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS vault_members (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    vault_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    role VARCHAR(32) NOT NULL,
    status ENUM('awaiting_key', 'active', 'removed') NOT NULL,
    invited_by INT UNSIGNED NULL,
    joined_at DATETIME(3) NULL,
    removed_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    owner_flag TINYINT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_vault_members_vault_user (vault_id, user_id),
    UNIQUE KEY uq_vault_members_owner (vault_id, owner_flag),
    CONSTRAINT ck_vault_members_owner CHECK (COALESCE(owner_flag, 0) = (role = 'owner' AND status = 'active')),
    KEY idx_vault_members_user (user_id, status),
    CONSTRAINT fk_vault_members_vault FOREIGN KEY (vault_id) REFERENCES vault_spaces (id) ON DELETE CASCADE,
    CONSTRAINT fk_vault_members_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS vault_credentials (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    vault_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    record_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
    key_version INT UNSIGNED NOT NULL,
    encryption_version SMALLINT UNSIGNED NOT NULL,
    nonce VARBINARY(12) NOT NULL,
    ciphertext MEDIUMBLOB NOT NULL,
    created_by INT UNSIGNED NULL,
    updated_by INT UNSIGNED NULL,
    legacy_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    KEY idx_vault_credentials_vault (vault_id, updated_at),
    CONSTRAINT fk_vault_credentials_vault FOREIGN KEY (vault_id) REFERENCES vault_spaces (id) ON DELETE CASCADE,
    CONSTRAINT fk_vault_credentials_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_vault_credentials_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS vault_key_envelopes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    vault_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    user_id INT UNSIGNED NOT NULL,
    key_version INT UNSIGNED NOT NULL,
    sender_user_id INT UNSIGNED NOT NULL,
    sender_key_version INT UNSIGNED NOT NULL,
    recipient_key_version INT UNSIGNED NOT NULL,
    encryption_version SMALLINT UNSIGNED NOT NULL,
    encapsulated_key VARBINARY(256) NOT NULL,
    wrapped_key VARBINARY(256) NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    UNIQUE KEY uq_vault_key_envelopes (vault_id, user_id, key_version),
    CONSTRAINT fk_vault_key_envelopes_vault FOREIGN KEY (vault_id) REFERENCES vault_spaces (id) ON DELETE CASCADE,
    CONSTRAINT fk_vault_key_envelopes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS vault_invitations (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    vault_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    invited_email VARCHAR(254) NOT NULL,
    invited_user_id INT UNSIGNED NULL,
    invited_by INT UNSIGNED NOT NULL,
    role VARCHAR(32) NOT NULL,
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    status ENUM('pending', 'accepted', 'rejected', 'revoked', 'expired') NOT NULL DEFAULT 'pending',
    expires_at DATETIME(3) NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    responded_at DATETIME(3) NULL,
    pending_flag TINYINT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_vault_invitations_pending (vault_id, invited_email, pending_flag),
    CONSTRAINT ck_vault_invitations_pending CHECK (COALESCE(pending_flag, 0) = (status = 'pending')),
    KEY idx_vault_invitations_email (invited_email, status),
    KEY idx_vault_invitations_user (invited_user_id, status),
    KEY idx_vault_invitations_vault (vault_id, status),
    CONSTRAINT fk_vault_invitations_vault FOREIGN KEY (vault_id) REFERENCES vault_spaces (id) ON DELETE CASCADE,
    CONSTRAINT fk_vault_invitations_invited_by FOREIGN KEY (invited_by) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    vault_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
    actor_id INT UNSIGNED NULL,
    action VARCHAR(64) NOT NULL,
    resource_type VARCHAR(32) NULL,
    resource_id VARCHAR(64) NULL,
    source ENUM('server', 'client') NOT NULL DEFAULT 'server',
    metadata JSON NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    KEY idx_audit_logs_vault (vault_id, id),
    KEY idx_audit_logs_actor (actor_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
