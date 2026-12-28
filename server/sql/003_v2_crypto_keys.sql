-- V2: per-user key material (opaque to the server) and per-user migration state.

CREATE TABLE IF NOT EXISTS user_crypto_keys (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id INT UNSIGNED NOT NULL,
    key_version INT UNSIGNED NOT NULL,
    status ENUM('active', 'retired') NOT NULL DEFAULT 'active',
    algorithm VARCHAR(32) NOT NULL,
    public_key VARBINARY(256) NOT NULL,
    public_key_fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    encrypted_private_key VARBINARY(2048) NOT NULL,
    private_key_nonce VARBINARY(12) NOT NULL,
    kdf VARCHAR(32) NOT NULL,
    kdf_iterations INT UNSIGNED NOT NULL,
    kdf_salt VARBINARY(32) NOT NULL,
    recovery_encrypted_private_key VARBINARY(2048) NULL,
    recovery_nonce VARBINARY(12) NULL,
    encryption_version SMALLINT UNSIGNED NOT NULL,
    active_flag TINYINT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    UNIQUE KEY uq_user_crypto_keys_version (user_id, key_version),
    UNIQUE KEY uq_user_crypto_keys_active (user_id, active_flag),
    CONSTRAINT ck_user_crypto_keys_active CHECK (COALESCE(active_flag, 0) = (status = 'active')),
    CONSTRAINT fk_user_crypto_keys_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS user_migrations (
    user_id INT UNSIGNED NOT NULL,
    state ENUM('not_started', 'in_progress', 'verifying', 'completed', 'failed') NOT NULL DEFAULT 'not_started',
    legacy_envelope_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    expected_count INT UNSIGNED NULL,
    uploaded_count INT UNSIGNED NOT NULL DEFAULT 0,
    manifest_mac CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    last_error_code VARCHAR(64) NULL,
    started_at DATETIME(3) NULL,
    completed_at DATETIME(3) NULL,
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (user_id),
    CONSTRAINT fk_user_migrations_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
