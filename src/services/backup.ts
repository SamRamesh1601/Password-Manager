import type { EncryptedVault } from "../types";

export function downloadVault(vault: EncryptedVault) {
    const blob = new Blob([JSON.stringify(vault, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `password-vault-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
}

export async function readBackup(file: File): Promise<EncryptedVault> {
    const parsed = JSON.parse(await file.text()) as EncryptedVault;
    if (!parsed || parsed.format !== "personal-password-manager" || parsed.version !== 1) {
        throw new Error("That file is not a supported encrypted vault backup.");
    }
    return parsed;
}
