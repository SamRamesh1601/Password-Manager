/**
 * Single source of truth for roles and permissions (V2 requirements §3).
 * Add a role by adding an entry to ROLE_PERMISSIONS; no schema change is needed.
 */
export const PERMISSIONS = [
    "vault:read",
    "vault:update",
    "vault:delete",
    "vault:transfer",
    "vault:rotate_key",
    "vault:leave",
    "credential:read",
    "credential:create",
    "credential:update",
    "credential:delete",
    "member:list",
    "member:invite",
    "member:confirm",
    "member:update_role",
    "member:remove",
    "invitation:list",
    "invitation:revoke",
    "audit:read",
    "export:vault",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const VIEWER: readonly Permission[] = ["vault:read", "credential:read", "member:list", "vault:leave", "export:vault"];
const EDITOR: readonly Permission[] = [...VIEWER, "credential:create", "credential:update", "credential:delete"];
const OWNER: readonly Permission[] = PERMISSIONS.filter((permission) => permission !== "vault:leave");

export const ROLE_PERMISSIONS: Readonly<Record<string, ReadonlySet<Permission>>> = {
    owner: new Set(OWNER),
    editor: new Set(EDITOR),
    viewer: new Set(VIEWER),
};

/** Permissions that are never allowed on a Personal Vault, whatever the role. */
export const PERSONAL_VAULT_DENIED: ReadonlySet<Permission> = new Set(["vault:update", "vault:delete", "vault:transfer", "vault:leave"]);

export function roleHasPermission(role: string, permission: Permission, vaultType: "personal" | "project" = "project"): boolean {
    if (vaultType === "personal" && PERSONAL_VAULT_DENIED.has(permission)) return false;
    return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function permissionsForRole(role: string, vaultType: "personal" | "project"): Permission[] {
    return PERMISSIONS.filter((permission) => roleHasPermission(role, permission, vaultType));
}
