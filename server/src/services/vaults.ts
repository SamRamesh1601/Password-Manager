import { randomUUID } from "node:crypto";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import { authorize, HttpError, type VaultAccess } from "../authz/authorize.js";
import { permissionsForRole } from "../authz/permissions.js";
import { withTransaction } from "../db/tx.js";
import { writeAudit } from "./audit.js";

export type VaultSummary = {
    id: string;
    type: "personal" | "project";
    name: string;
    description: string | null;
    role: string;
    relation: "personal" | "owned" | "shared";
    cryptoState: "uninitialized" | "ready";
    keyVersion: number;
    rotationRequired: boolean;
    rowVersion: number;
    memberCount: number;
    credentialCount: number;
    createdAt: string;
    updatedAt: string;
};

/** Creates the Personal Vault row, owner membership and migration row for a new user (inside the caller's transaction). */
export async function createPersonalVault(connection: PoolConnection, userId: number): Promise<string> {
    const vaultId = randomUUID();
    await connection.execute(
        "INSERT INTO vault_spaces (id, type, name, owner_id, status, crypto_state, key_version, personal_flag) VALUES (?, 'personal', 'Personal Vault', ?, 'active', 'uninitialized', 1, 1)",
        [vaultId, userId]
    );
    await connection.execute(
        "INSERT INTO vault_members (vault_id, user_id, role, status, joined_at, owner_flag) VALUES (?, ?, 'owner', 'active', CURRENT_TIMESTAMP(3), 1)",
        [vaultId, userId]
    );
    await connection.execute("INSERT INTO user_migrations (user_id, state) VALUES (?, 'not_started')", [userId]);
    return vaultId;
}

function iso(value: unknown): string {
    return new Date(value as Date | string).toISOString();
}

function toSummary(row: RowDataPacket): VaultSummary {
    const type = row.type === "personal" ? "personal" : "project";
    return {
        id: String(row.id),
        type,
        name: String(row.name),
        description: row.description === null ? null : String(row.description),
        role: String(row.role),
        relation: type === "personal" ? "personal" : String(row.role) === "owner" ? "owned" : "shared",
        cryptoState: row.crypto_state === "ready" ? "ready" : "uninitialized",
        keyVersion: Number(row.key_version),
        rotationRequired: Boolean(row.rotation_required),
        rowVersion: Number(row.row_version),
        memberCount: Number(row.member_count),
        credentialCount: Number(row.credential_count),
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at),
    };
}

const SUMMARY_SELECT = `
    SELECT v.id, v.type, v.name, v.description, v.crypto_state, v.key_version, v.rotation_required, v.row_version,
           v.created_at, v.updated_at, m.role,
           (SELECT COUNT(*) FROM vault_members x WHERE x.vault_id = v.id AND x.status = 'active') AS member_count,
           (SELECT COUNT(*) FROM vault_credentials c WHERE c.vault_id = v.id) AS credential_count
    FROM vault_spaces v
    INNER JOIN vault_members m ON m.vault_id = v.id AND m.user_id = ? AND m.status = 'active'
    WHERE v.status = 'active'`;

export async function listVaults(pool: Pool, userId: number, filter: { type?: string; relation?: string }): Promise<VaultSummary[]> {
    const [rows] = await pool.execute<RowDataPacket[]>(`${SUMMARY_SELECT} ORDER BY v.type = 'personal' DESC, v.name ASC`, [userId]);
    return rows
        .map(toSummary)
        .filter((vault) => (filter.type ? vault.type === filter.type : true))
        .filter((vault) => (filter.relation ? vault.relation === filter.relation : true));
}

export async function createProject(pool: Pool, userId: number, input: { name: string; description?: string | null }): Promise<VaultSummary> {
    const name = input.name.trim();
    if (name.length === 0) throw new HttpError(400, "INVALID_REQUEST", "Enter a project name.");
    const description = input.description?.trim() ? input.description.trim() : null;
    const vaultId = randomUUID();

    await withTransaction(pool, async (connection) => {
        await connection.execute(
            "INSERT INTO vault_spaces (id, type, name, description, owner_id, status, crypto_state, key_version) VALUES (?, 'project', ?, ?, ?, 'active', 'uninitialized', 1)",
            [vaultId, name, description, userId]
        );
        await connection.execute(
            "INSERT INTO vault_members (vault_id, user_id, role, status, joined_at, owner_flag) VALUES (?, ?, 'owner', 'active', CURRENT_TIMESTAMP(3), 1)",
            [vaultId, userId]
        );
        await writeAudit(connection, { vaultId, actorId: userId, action: "vault.created", resourceType: "vault", resourceId: vaultId, metadata: { type: "project" } });
    });
    return getVaultSummary(pool, userId, vaultId);
}

export async function getVaultSummary(pool: Pool, userId: number, vaultId: string): Promise<VaultSummary> {
    const access = await authorize(pool, userId, vaultId, "vault:read");
    const [rows] = await pool.execute<RowDataPacket[]>(`${SUMMARY_SELECT} AND v.id = ? LIMIT 1`, [userId, access.vaultId]);
    if (!rows[0]) throw new HttpError(404, "NOT_FOUND", "Not found.");
    return toSummary(rows[0]);
}

export async function getVaultDetail(pool: Pool, userId: number, vaultId: string) {
    const vault = await getVaultSummary(pool, userId, vaultId);
    return { vault, role: vault.role, permissions: permissionsForRole(vault.role, vault.type) };
}

export async function updateVault(
    pool: Pool,
    userId: number,
    vaultId: string,
    input: { baseRowVersion: number; name?: string; description?: string | null }
): Promise<VaultSummary> {
    await withTransaction(pool, async (connection) => {
        const access: VaultAccess = await authorize(connection, userId, vaultId, "vault:update", { forUpdate: true });
        if (access.rowVersion !== input.baseRowVersion) {
            throw new HttpError(409, "VERSION_CONFLICT", "This project was changed by someone else. Reload and try again.");
        }
        const name = input.name === undefined ? undefined : input.name.trim();
        if (name !== undefined && name.length === 0) throw new HttpError(400, "INVALID_REQUEST", "Enter a project name.");
        const description = input.description === undefined ? undefined : input.description?.trim() ? input.description.trim() : null;

        const sets: string[] = ["row_version = row_version + 1"];
        const values: Array<string | null> = [];
        if (name !== undefined) {
            sets.push("name = ?");
            values.push(name);
        }
        if (description !== undefined) {
            sets.push("description = ?");
            values.push(description);
        }
        await connection.execute(`UPDATE vault_spaces SET ${sets.join(", ")} WHERE id = ?`, [...values, vaultId]);
        await writeAudit(connection, {
            vaultId,
            actorId: userId,
            action: "vault.updated",
            resourceType: "vault",
            resourceId: vaultId,
            metadata: name === undefined ? undefined : { name },
        });
    });
    return getVaultSummary(pool, userId, vaultId);
}

export async function deleteVault(pool: Pool, userId: number, vaultId: string, confirmName: string): Promise<void> {
    await withTransaction(pool, async (connection) => {
        await authorize(connection, userId, vaultId, "vault:delete", { forUpdate: true });
        const [rows] = await connection.execute<RowDataPacket[]>("SELECT name FROM vault_spaces WHERE id = ? LIMIT 1", [vaultId]);
        if (String(rows[0]?.name) !== confirmName) {
            throw new HttpError(400, "CONFIRMATION_MISMATCH", "Type the project name exactly to confirm deletion.");
        }
        await connection.execute("UPDATE vault_spaces SET status = 'deleted', deleted_at = CURRENT_TIMESTAMP(3) WHERE id = ?", [vaultId]);
        await writeAudit(connection, { vaultId, actorId: userId, action: "vault.deleted", resourceType: "vault", resourceId: vaultId });
    });
}
