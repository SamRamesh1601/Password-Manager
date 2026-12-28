import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PERMISSIONS, ROLE_PERMISSIONS, permissionsForRole, roleHasPermission, type Permission } from "../src/authz/permissions.js";
import { sanitizeMetadata } from "../src/services/audit.js";

// Expected matrix from docs/V2_PRODUCT_REQUIREMENTS.md §3 (project vaults). true = allowed.
const MATRIX: Record<Permission, { owner: boolean; editor: boolean; viewer: boolean }> = {
    "vault:read": { owner: true, editor: true, viewer: true },
    "credential:read": { owner: true, editor: true, viewer: true },
    "credential:create": { owner: true, editor: true, viewer: false },
    "credential:update": { owner: true, editor: true, viewer: false },
    "credential:delete": { owner: true, editor: true, viewer: false },
    "member:list": { owner: true, editor: true, viewer: true },
    "member:invite": { owner: true, editor: false, viewer: false },
    "invitation:revoke": { owner: true, editor: false, viewer: false },
    "invitation:list": { owner: true, editor: false, viewer: false },
    "member:confirm": { owner: true, editor: false, viewer: false },
    "member:update_role": { owner: true, editor: false, viewer: false },
    "member:remove": { owner: true, editor: false, viewer: false },
    "vault:leave": { owner: false, editor: true, viewer: true },
    "vault:update": { owner: true, editor: false, viewer: false },
    "vault:delete": { owner: true, editor: false, viewer: false },
    "vault:transfer": { owner: true, editor: false, viewer: false },
    "vault:rotate_key": { owner: true, editor: false, viewer: false },
    "audit:read": { owner: true, editor: false, viewer: false },
    "export:vault": { owner: true, editor: true, viewer: true },
};

describe("permission registry", () => {
    it("covers every permission in the expected matrix and nothing else", () => {
        assert.deepEqual([...PERMISSIONS].sort(), Object.keys(MATRIX).sort());
    });

    for (const permission of PERMISSIONS) {
        for (const role of ["owner", "editor", "viewer"] as const) {
            it(`${role} ${MATRIX[permission][role] ? "may" : "may not"} ${permission}`, () => {
                assert.equal(roleHasPermission(role, permission, "project"), MATRIX[permission][role]);
            });
        }
    }

    it("denies unknown roles everything", () => {
        for (const permission of PERMISSIONS) assert.equal(roleHasPermission("admin", permission), false);
    });

    it("never allows rename/delete/transfer/leave on a Personal Vault, even for the owner", () => {
        for (const permission of ["vault:update", "vault:delete", "vault:transfer", "vault:leave"] as const) {
            assert.equal(roleHasPermission("owner", permission, "personal"), false, permission);
        }
        assert.equal(roleHasPermission("owner", "credential:create", "personal"), true);
    });

    it("viewer permissions are a subset of editor, editor a subset of owner (except leave)", () => {
        const viewer = ROLE_PERMISSIONS.viewer;
        const editor = ROLE_PERMISSIONS.editor;
        for (const permission of viewer) assert.ok(editor.has(permission), permission);
        for (const permission of editor) if (permission !== "vault:leave") assert.ok(ROLE_PERMISSIONS.owner.has(permission), permission);
    });

    it("lists permissions for a role", () => {
        assert.ok(permissionsForRole("viewer", "project").includes("credential:read"));
        assert.ok(!permissionsForRole("viewer", "project").includes("credential:create"));
    });
});

describe("audit metadata allow-list", () => {
    it("drops unknown keys and non-primitive values so secrets cannot be stored", () => {
        const clean = sanitizeMetadata({ name: "Prod", password: "hunter2", ciphertext: "abc", role: "editor", nested: { a: 1 }, count: 3 });
        assert.deepEqual(clean, { name: "Prod", role: "editor", count: 3 });
    });

    it("returns null when nothing is allowed", () => {
        assert.equal(sanitizeMetadata({ password: "x" }), null);
        assert.equal(sanitizeMetadata(undefined), null);
    });

    it("truncates long strings", () => {
        const clean = sanitizeMetadata({ name: "x".repeat(500) });
        assert.equal(String(clean?.name).length, 200);
    });
});
