import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import { roleHasPermission, type Permission } from "./permissions.js";

export type VaultAccess = {
    vaultId: string;
    type: "personal" | "project";
    role: string;
    ownerId: number;
    keyVersion: number;
    cryptoState: "uninitialized" | "ready";
    rotationRequired: boolean;
    rowVersion: number;
};

export class HttpError extends Error {
    statusCode: number;
    code: string;
    constructor(statusCode: number, code: string, message: string) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
    }
}

export const notFound = () => new HttpError(404, "NOT_FOUND", "Not found.");
export const forbidden = () => new HttpError(403, "FORBIDDEN", "You do not have permission to do that.");

/**
 * The only place that decides whether a user may act on a vault.
 * - No active membership, unknown vault, or deleted vault: 404 (existence is not revealed).
 * - Active member lacking the permission: 403.
 * Membership is read from the database on every call, so role/membership changes apply immediately.
 */
export async function authorize(
    db: Pool | PoolConnection,
    userId: number,
    vaultId: string,
    permission: Permission,
    options: { forUpdate?: boolean } = {}
): Promise<VaultAccess> {
    const [rows] = await db.execute<RowDataPacket[]>(
        `SELECT v.id, v.type, v.owner_id, v.key_version, v.crypto_state, v.rotation_required, v.row_version, m.role
         FROM vault_spaces v
         INNER JOIN vault_members m ON m.vault_id = v.id AND m.user_id = ? AND m.status = 'active'
         WHERE v.id = ? AND v.status = 'active'
         LIMIT 1${options.forUpdate ? " FOR UPDATE" : ""}`,
        [userId, vaultId]
    );
    const row = rows[0];
    if (!row) throw notFound();

    const access: VaultAccess = {
        vaultId: String(row.id),
        type: row.type === "personal" ? "personal" : "project",
        role: String(row.role),
        ownerId: Number(row.owner_id),
        keyVersion: Number(row.key_version),
        cryptoState: row.crypto_state === "ready" ? "ready" : "uninitialized",
        rotationRequired: Boolean(row.rotation_required),
        rowVersion: Number(row.row_version),
    };
    if (!roleHasPermission(access.role, permission, access.type)) throw forbidden();
    return access;
}
