/**
 * Tab-scoped unlock state.
 *
 * `pm-authenticated` is the flag checked when the app loads: if it exists (and
 * the server session is still valid) the vault table is restored without asking
 * for the master password again. The master password is stored alongside it in
 * sessionStorage because the vault envelope is encrypted in the browser and a
 * refresh needs the key to decrypt it. Both keys are removed on logout and
 * whenever the flag is missing or the session cannot be restored.
 */
export const AUTH_FLAG_KEY = "pm-authenticated";
const MASTER_PASSWORD_KEY = "pm-session-master-password";

export function markAuthenticated(masterPassword: string): void {
    try {
        sessionStorage.setItem(AUTH_FLAG_KEY, "true");
        sessionStorage.setItem(MASTER_PASSWORD_KEY, masterPassword);
    } catch {
        // sessionStorage may be unavailable (e.g. strict privacy settings);
        // the in-memory session still works until the page is refreshed.
    }
}

export function readAuthenticatedPassword(): { password: string } | null {
    try {
        if (sessionStorage.getItem(AUTH_FLAG_KEY) === null) return null;
        const password = sessionStorage.getItem(MASTER_PASSWORD_KEY);
        if (!password) return null;
        return { password };
    } catch {
        return null;
    }
}

export function clearAuthenticated(): void {
    try {
        sessionStorage.removeItem(AUTH_FLAG_KEY);
        sessionStorage.removeItem(MASTER_PASSWORD_KEY);
    } catch {
        // Ignore storage access failures.
    }
}
