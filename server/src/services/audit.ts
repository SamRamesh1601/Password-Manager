import type { Pool, PoolConnection } from "mysql2/promise";

export type AuditAction =
    | "user.registered"
    | "vault.created"
    | "vault.updated"
    | "vault.deleted"
    | "vault.restored"
    | "keys.created"
    | "vault.crypto_initialized"
    | "credential.created"
    | "credential.updated"
    | "credential.deleted";

/** Only these metadata keys may be stored; anything else is dropped so secrets cannot leak into the log. */
const ALLOWED_METADATA_KEYS = new Set(["name", "type", "role", "count", "recordVersion", "keyVersion", "fromVersion", "toVersion"]);

export function sanitizeMetadata(metadata: Record<string, unknown> | undefined): Record<string, string | number | boolean> | null {
    if (!metadata) return null;
    const clean: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(metadata)) {
        if (!ALLOWED_METADATA_KEYS.has(key)) continue;
        if (typeof value === "string") clean[key] = value.slice(0, 200);
        else if (typeof value === "number" || typeof value === "boolean") clean[key] = value;
    }
    return Object.keys(clean).length > 0 ? clean : null;
}

export async function writeAudit(
    db: Pool | PoolConnection,
    event: {
        vaultId: string | null;
        actorId: number | null;
        action: AuditAction;
        resourceType?: string;
        resourceId?: string;
        metadata?: Record<string, unknown>;
    }
): Promise<void> {
    const metadata = sanitizeMetadata(event.metadata);
    await db.execute(
        `INSERT INTO audit_logs (vault_id, actor_id, action, resource_type, resource_id, source, metadata)
         VALUES (?, ?, ?, ?, ?, 'server', ?)`,
        [
            event.vaultId,
            event.actorId,
            event.action,
            event.resourceType ?? null,
            event.resourceId ?? null,
            metadata ? JSON.stringify(metadata) : null,
        ]
    );
}
