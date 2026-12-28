import { useEffect, useMemo, useRef, useState } from "react";
import {
    ArrowRight,
    Copy,
    Eye,
    EyeOff,
    FileDown,
    FileUp,
    KeyRound,
    LockKeyhole,
    LogOut,
    MoreHorizontal,
    Plus,
    Search,
    ShieldCheck,
    X,
} from "lucide-react";
import ActionMenu from "./components/ActionMenu";
import AuthScreen, { type AuthSubmit } from "./components/AuthScreen";
import CredentialDialog from "./components/CredentialDialog";
import Placeholder from "./modules/common/Placeholder";
import AppNav, { type AppView } from "./modules/navigation/AppNav";
import ProjectsPanel from "./modules/projects/ProjectsPanel";
import { toWebUrl } from "./services/address";
import { ApiError, api, isUnauthorized } from "./services/api";
import { MASTER_PASSWORD_MIN_LENGTH, deriveAuthKey, isValidEmail, normalizeEmail } from "./services/authCrypto";
import { downloadVault, readBackup } from "./services/backup";
import { decryptVault, encryptVault } from "./services/crypto";
import { clearAuthenticated, markAuthenticated, readAuthenticatedPassword } from "./services/session";
import { clearLegacyVault, readLegacyVault } from "./services/storage";
import type { AuthUser, Credential, EncryptedVault } from "./types";
import { ghostButton, iconButton, iconButtonSmall, infoAlert, outlineButton, primaryButton } from "./ui";

type Phase = "loading" | "signedOut" | "unlocked";

function useMediaQuery(query: string) {
    const [matches, setMatches] = useState(() => window.matchMedia(query).matches);

    useEffect(() => {
        const media = window.matchMedia(query);
        const onChange = () => setMatches(media.matches);
        onChange();
        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, [query]);

    return matches;
}

const serviceIconClass =
    "grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-paper-rule bg-paper-sheet-muted text-paper-ink-soft";
const fieldLabelClass = "mb-1 block text-[11px] font-bold tracking-[0.05em] text-paper-ink-faint uppercase";

export default function App() {
    const isCompact = useMediaQuery("(max-width: 899.95px)");
    const [phase, setPhase] = useState<Phase>("loading");
    const [user, setUser] = useState<AuthUser | null>(null);
    const [authMode, setAuthMode] = useState<"signin" | "register">("signin");
    const [authBusy, setAuthBusy] = useState(false);
    const [authError, setAuthError] = useState("");
    const [authNotice, setAuthNotice] = useState("");
    const [masterPassword, setMasterPassword] = useState("");
    const [credentials, setCredentials] = useState<Credential[]>([]);
    const [query, setQuery] = useState("");
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editing, setEditing] = useState<Credential | null>(null);
    const [visibleIds, setVisibleIds] = useState<Set<string>>(new Set());
    const [menuAnchor, setMenuAnchor] = useState<{ id: string; el: HTMLElement } | null>(null);
    const [message, setMessage] = useState("");
    const [view, setView] = useState<AppView>("personal");
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => {
        let cancelled = false;

        const restoreSession = async () => {
            const saved = readAuthenticatedPassword();

            // No sessionStorage auth flag: lock out of the app and return to sign-in.
            if (!saved) {
                clearAuthenticated();
                await api.logout().catch(() => undefined);
                if (cancelled) return;
                setUser(null);
                setAuthMode("signin");
                setPhase("signedOut");
                return;
            }

            try {
                const { user: currentUser } = await api.me();
                if (cancelled) return;
                const { vault } = await api.getVault();
                if (cancelled) return;

                let nextCredentials: Credential[];
                if (vault) {
                    try {
                        const data = await decryptVault(vault, saved.password);
                        nextCredentials = data.credentials;
                    } catch {
                        clearAuthenticated();
                        await api.logout().catch(() => undefined);
                        if (cancelled) return;
                        setUser(null);
                        setAuthMode("signin");
                        setAuthNotice("Your saved session could not be unlocked. Please sign in again.");
                        setPhase("signedOut");
                        return;
                    }
                } else {
                    // The account exists but its initial vault upload never finished.
                    const emptyVault = await encryptVault({ version: 1, credentials: [] }, saved.password);
                    await api.putVault(emptyVault);
                    if (cancelled) return;
                    nextCredentials = [];
                }

                setUser(currentUser);
                setMasterPassword(saved.password);
                setCredentials(nextCredentials);
                setPhase("unlocked");
            } catch (error) {
                if (cancelled) return;
                if (isUnauthorized(error)) {
                    clearAuthenticated();
                    setUser(null);
                    setAuthMode("signin");
                    setAuthNotice("Your session expired. Please sign in again.");
                    setPhase("signedOut");
                    return;
                }
                setAuthError(error instanceof Error ? error.message : "Unable to reach the server.");
                setPhase("signedOut");
            }
        };

        restoreSession();
        return () => {
            cancelled = true;
        };
    }, []);

    const filtered = useMemo(
        () =>
            credentials.filter((item) =>
                [item.title, item.username, item.ipAddress, item.notes].some((value) => value.toLowerCase().includes(query.toLowerCase()))
            ),
        [credentials, query]
    );

    const menuCredential = menuAnchor ? (credentials.find((item) => item.id === menuAnchor.id) ?? null) : null;

    function closeMenu() {
        setMenuAnchor(null);
    }

    function toggleMenu(id: string, trigger: HTMLElement) {
        setMenuAnchor((current) => (current?.id === id ? null : { id, el: trigger }));
    }

    function openAddDialog() {
        setEditing(null);
        setDialogOpen(true);
    }

    function toggleVisible(id: string) {
        setVisibleIds((old) => {
            const next = new Set(old);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    }

    function openIpAddress(address: string) {
        const url = toWebUrl(address);
        if (!url) {
            setMessage(`"${address}" is not a valid web address.`);
            return;
        }
        window.open(url, "_blank", "noopener,noreferrer");
    }

    async function persist(next: Credential[], password = masterPassword) {
        const encrypted = await encryptVault({ version: 1, credentials: next }, password);
        await api.putVault(encrypted);
        setCredentials(next);
    }

    function resetVaultState() {
        setView("personal");
        setMasterPassword("");
        setCredentials([]);
        setVisibleIds(new Set());
        closeMenu();
        setDialogOpen(false);
        setEditing(null);
        setQuery("");
        setMessage("");
    }

    function handleExpiredSession() {
        clearAuthenticated();
        resetVaultState();
        setUser(null);
        setAuthMode("signin");
        setAuthError("");
        setAuthNotice("Your session expired. Please sign in again.");
        setPhase("signedOut");
    }

    function reportVaultError(error: unknown, fallback: string) {
        if (isUnauthorized(error)) {
            handleExpiredSession();
            return;
        }
        setMessage(error instanceof ApiError && error.message ? `${fallback} ${error.message}` : fallback);
    }

    async function handleAuthSubmit(values: AuthSubmit) {
        setAuthBusy(true);
        setAuthError("");
        setAuthNotice("");
        let pendingUser: AuthUser | null = null;

        try {
            const email = normalizeEmail(values.email);
            if (!isValidEmail(email)) throw new Error("Enter a valid email address.");
            if (!values.password) throw new Error("Enter your master password.");

            if (values.mode === "register") {
                if (values.password.length < MASTER_PASSWORD_MIN_LENGTH) {
                    throw new Error(`Use a master password with at least ${MASTER_PASSWORD_MIN_LENGTH} characters.`);
                }
                if (values.password !== values.confirmPassword) {
                    throw new Error("The master passwords do not match.");
                }
            }

            const authKey = await deriveAuthKey(values.password, email);

            if (values.mode === "register") {
                const { user: newUser } = await api.register(email, authKey);
                pendingUser = newUser;
                setUser(newUser);

                // Carry over a vault from the pre-account (IndexedDB) version when
                // it can be decrypted with the newly chosen master password.
                let envelope: EncryptedVault | null = null;
                let initialCredentials: Credential[] = [];
                let migratedLegacyVault = false;
                const legacyVault = await readLegacyVault().catch(() => null);
                if (legacyVault) {
                    try {
                        const legacyData = await decryptVault(legacyVault, values.password);
                        envelope = legacyVault;
                        initialCredentials = legacyData.credentials;
                        migratedLegacyVault = true;
                    } catch {
                        // The local vault uses a different password; leave it untouched.
                    }
                }

                if (!envelope) {
                    envelope = await encryptVault({ version: 1, credentials: [] }, values.password);
                }
                await api.putVault(envelope);
                if (migratedLegacyVault) {
                    await clearLegacyVault().catch(() => undefined);
                }

                pendingUser = null;
                markAuthenticated(values.password);
                setMasterPassword(values.password);
                setCredentials(initialCredentials);
                setPhase("unlocked");
                return;
            }

            const { user: signedInUser } = await api.login(email, authKey);
            setUser(signedInUser);
            const { vault } = await api.getVault();
            let data;

            if (vault) {
                try {
                    data = await decryptVault(vault, values.password);
                } catch {
                    clearAuthenticated();
                    await api.logout().catch(() => undefined);
                    setUser(null);
                    throw new Error("Unable to decrypt your vault with that master password. Please try again.");
                }
            } else {
                data = { version: 1 as const, credentials: [] as Credential[] };
                await api.putVault(await encryptVault(data, values.password));
            }

            markAuthenticated(values.password);
            setMasterPassword(values.password);
            setCredentials(data.credentials);
            setPhase("unlocked");
        } catch (error) {
            if (pendingUser) {
                await api.logout().catch(() => undefined);
                clearAuthenticated();
                setUser(null);
                setAuthMode("signin");
                setPhase("signedOut");
                setAuthError("Your account was created, but the vault could not be saved. Please sign in to finish setting it up.");
                return;
            }
            setAuthError(error instanceof Error ? error.message : "Something went wrong. Please try again.");
        } finally {
            setAuthBusy(false);
        }
    }

    async function saveCredential(value: Omit<Credential, "id" | "createdAt" | "updatedAt">) {
        const now = new Date().toISOString();
        const next = editing
            ? credentials.map((item) => (item.id === editing.id ? { ...item, ...value, updatedAt: now } : item))
            : [{ ...value, id: crypto.randomUUID(), createdAt: now, updatedAt: now }, ...credentials];

        try {
            await persist(next);
            setDialogOpen(false);
            setEditing(null);
            setMessage("Credential saved.");
        } catch (error) {
            reportVaultError(error, "Could not save the credential.");
        }
    }

    async function removeCredential(id: string) {
        closeMenu();
        if (!window.confirm("Delete this credential permanently from the current vault?")) return;
        try {
            await persist(credentials.filter((item) => item.id !== id));
            setMessage("Credential deleted.");
        } catch (error) {
            reportVaultError(error, "Could not delete the credential.");
        }
    }

    async function exportVault() {
        try {
            const encrypted = await encryptVault({ version: 1, credentials }, masterPassword);
            downloadVault(encrypted);
            setMessage("Encrypted backup exported.");
        } catch {
            setMessage("Export failed.");
        }
    }

    async function importVault(file?: File) {
        if (!file) return;
        try {
            const backup = await readBackup(file);
            const password = window.prompt("Enter the master password for this backup:");
            if (password === null) return;
            const data = await decryptVault(backup, password);
            if (!window.confirm(`Import ${data.credentials.length} credentials? This will replace the current vault.`)) return;
            await persist(data.credentials);
            setMessage("Encrypted backup imported.");
        } catch (error) {
            if (isUnauthorized(error)) {
                handleExpiredSession();
            } else {
                setMessage("Import failed. The file may be invalid or the master password may be incorrect.");
            }
        } finally {
            if (fileInput.current) fileInput.current.value = "";
        }
    }

    async function copyText(value: string, label: string) {
        try {
            await navigator.clipboard.writeText(value);
            setMessage(`${label} copied to clipboard.`);
        } catch {
            setMessage("Clipboard access is unavailable in this browser context.");
        }
    }

    async function logout() {
        clearAuthenticated();
        try {
            await api.logout();
        } catch {
            // Clear the local session even if the server cannot be reached.
        }
        resetVaultState();
        setUser(null);
        setAuthMode("signin");
        setAuthError("");
        setAuthNotice("");
        setPhase("signedOut");
    }

    function changeAuthMode(next: "signin" | "register") {
        setAuthMode(next);
        setAuthError("");
        setAuthNotice("");
    }

    if (phase === "loading") {
        return (
            <main className="grid min-h-screen place-items-center bg-paper-canvas text-paper-ink-soft">
                <div className="flex flex-col items-center gap-3">
                    <div
                        className="h-7 w-7 animate-spin rounded-full border-2 border-paper-rule border-t-paper-accent"
                        aria-hidden="true"
                    />
                    <p className="text-sm">Loading vault…</p>
                </div>
            </main>
        );
    }

    if (phase !== "unlocked") {
        return (
            <main className="grid min-h-screen place-items-center bg-paper-canvas bg-[radial-gradient(circle_at_50%_0%,rgba(63,91,139,0.07),transparent_55%)] p-4 sm:p-6">
                <AuthScreen
                    mode={authMode}
                    busy={authBusy}
                    error={authError}
                    notice={authNotice}
                    onSubmit={handleAuthSubmit}
                    onModeChange={changeAuthMode}
                />
            </main>
        );
    }

    const renderMenuTrigger = (item: Credential) => (
        <button
            type="button"
            data-action-menu-trigger
            aria-label={`Actions for ${item.title}`}
            aria-haspopup="menu"
            aria-expanded={menuAnchor?.id === item.id}
            onClick={(event) => toggleMenu(item.id, event.currentTarget)}
            className={iconButton}
        >
            <MoreHorizontal size={21} aria-hidden="true" />
        </button>
    );

    const renderPassword = (item: Credential) => {
        const visible = visibleIds.has(item.id);
        return (
            <div className="flex min-w-0 items-center gap-0.5">
                <span className="min-w-0 max-w-[120px] truncate font-mono text-[13px] tracking-[0.04em] text-paper-ink-soft">
                    {visible ? item.password : "••••••••••••"}
                </span>
                <button
                    type="button"
                    aria-label={visible ? "Hide password" : "Show password"}
                    title={visible ? "Hide password" : "Show password"}
                    onClick={() => toggleVisible(item.id)}
                    className={iconButtonSmall}
                >
                    {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
                <button
                    type="button"
                    aria-label="Copy password"
                    title="Copy password"
                    onClick={() => copyText(item.password, "Password")}
                    className={iconButtonSmall}
                >
                    <Copy size={17} aria-hidden="true" />
                </button>
            </div>
        );
    };

    const renderIpAddress = (item: Credential) =>
        item.ipAddress ? (
            <div className="flex min-w-0 items-center gap-0.5">
                <p className="min-w-0 truncate text-sm text-paper-ink-soft" title={item.ipAddress}>
                    {item.ipAddress}
                </p>
                <button
                    type="button"
                    aria-label={`Open ${item.ipAddress} in a new window`}
                    title={`Open ${item.ipAddress} in a new window`}
                    onClick={() => openIpAddress(item.ipAddress)}
                    className="inline-grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-lg text-paper-accent transition hover:bg-paper-accent-soft hover:text-paper-accent-dark focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none"
                >
                    <ArrowRight size={17} aria-hidden="true" />
                </button>
            </div>
        ) : (
            <p className="text-sm text-paper-ink-faint">—</p>
        );

    return (
        <div className="flex min-h-screen flex-col bg-paper-canvas">
            <header className="sticky top-0 z-30 border-b border-paper-rule bg-paper-sheet/95 backdrop-blur">
                <div className="mx-auto flex h-16 w-full max-w-[1160px] items-center justify-between gap-3 px-4 sm:h-[72px] sm:px-7">
                    <div className="flex min-w-0 items-center gap-3">
                        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-paper-accent-soft text-paper-accent">
                            <ShieldCheck size={23} aria-hidden="true" />
                        </div>
                        <span className="text-[17px] font-bold tracking-[0.22em] text-paper-ink uppercase">Vault</span>
                    </div>
                    <div className="flex min-w-0 items-center gap-1 sm:gap-3">
                        <span className="hidden items-center gap-2 rounded-lg border border-paper-rule bg-paper-sheet-muted px-3 py-1.5 text-[13px] font-medium text-paper-ink-soft min-[900px]:inline-flex">
                            <span className="h-2 w-2 rounded-full bg-paper-positive" aria-hidden="true" />
                            Vault unlocked
                        </span>
                        <span className="hidden max-w-[200px] truncate text-sm font-medium text-paper-ink-soft sm:block" title={user?.email}>
                            {user?.email}
                        </span>
                        <button type="button" onClick={logout} className={ghostButton}>
                            <LogOut size={17} aria-hidden="true" />
                            Log out
                        </button>
                    </div>
                </div>
            </header>

            <AppNav current={view} onChange={setView} />

            {view !== "personal" && (
                <section className="mx-auto w-full max-w-[1160px] flex-1 px-4 pt-7 pb-8 sm:px-7 sm:pt-10">
                    {view === "projects" && <ProjectsPanel relation="owned" onUnauthorized={handleExpiredSession} />}
                    {view === "shared" && <ProjectsPanel relation="shared" onUnauthorized={handleExpiredSession} />}
                    {view === "invitations" && (
                        <Placeholder title="Invitations" description="Invitations to join projects will appear here. Sharing is not available yet." />
                    )}
                    {view === "activity" && (
                        <Placeholder title="Activity" description="Security-relevant events for your vaults will appear here in a later release." />
                    )}
                    {view === "settings" && (
                        <Placeholder title="Settings" description="Session management, recovery key and security settings will appear here in a later release." />
                    )}
                </section>
            )}

            {view === "personal" && (
            <section className="mx-auto w-full max-w-[1160px] flex-1 px-4 pt-7 pb-8 sm:px-7 sm:pt-10">
                <div className="mb-6 flex flex-col items-start justify-between gap-4 sm:mb-8 sm:flex-row sm:items-center">
                    <div className="min-w-0">
                        <h1 className="mb-1.5 text-[26px] leading-tight font-bold tracking-tight text-paper-ink sm:text-[30px]">Credentials</h1>
                        <p className="text-[15px] text-paper-ink-soft">Manage your saved login details in one private place.</p>
                    </div>
                    <button type="button" onClick={openAddDialog} className={`${primaryButton} shrink-0`}>
                        <Plus size={19} aria-hidden="true" />
                        Add credential
                    </button>
                </div>

                <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="relative min-w-0 flex-1 sm:max-w-[520px]">
                        <Search
                            size={19}
                            aria-hidden="true"
                            className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-paper-ink-faint"
                        />
                        <input
                            type="text"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder="Search title, username, IP address…"
                            aria-label="Search credentials"
                            className="h-12 w-full rounded-[10px] border border-paper-rule-strong bg-paper-sheet py-2.5 pr-11 pl-10 text-[15px] leading-6 text-paper-ink placeholder:text-paper-ink-faint outline-none transition focus:border-paper-accent focus:ring-[3px] focus:ring-paper-accent/15"
                        />
                        {query && (
                            <button
                                type="button"
                                aria-label="Clear search"
                                onClick={() => setQuery("")}
                                className="absolute top-1/2 right-1.5 inline-grid h-9 w-9 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-paper-ink-soft transition hover:bg-paper-sheet-hover hover:text-paper-ink focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none"
                            >
                                <X size={17} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                    <div className="flex justify-end gap-2 sm:justify-start">
                        <button type="button" onClick={() => fileInput.current?.click()} className={outlineButton}>
                            <FileUp size={18} aria-hidden="true" />
                            Import
                        </button>
                        <button type="button" onClick={exportVault} className={outlineButton}>
                            <FileDown size={18} aria-hidden="true" />
                            Export
                        </button>
                        <input
                            ref={fileInput}
                            type="file"
                            accept="application/json,.json"
                            className="hidden"
                            onChange={(event) => importVault(event.target.files?.[0])}
                        />
                    </div>
                </div>

                {message && (
                    <div role="status" className={`${infoAlert} mb-4`}>
                        <span>{message}</span>
                        <button
                            type="button"
                            aria-label="Dismiss"
                            onClick={() => setMessage("")}
                            className="-my-1 inline-grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-md opacity-70 transition hover:bg-paper-accent/10 hover:opacity-100 focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none"
                        >
                            <X size={16} aria-hidden="true" />
                        </button>
                    </div>
                )}

                <div className="overflow-hidden rounded-xl border border-paper-rule bg-paper-sheet shadow-card">
                    {filtered.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-14 text-center text-paper-ink-faint">
                            <KeyRound size={30} aria-hidden="true" />
                            <p className="text-[15px] font-semibold text-paper-ink">
                                {credentials.length ? "No matching credentials" : "Your vault is empty"}
                            </p>
                            <p className="text-sm text-paper-ink-soft">
                                {credentials.length ? "Try another search term." : "Add your first credential to get started."}
                            </p>
                            {!credentials.length && (
                                <button type="button" onClick={openAddDialog} className={`${primaryButton} mt-1.5`}>
                                    <Plus size={18} aria-hidden="true" />
                                    Add credential
                                </button>
                            )}
                        </div>
                    ) : isCompact ? (
                        <div className="flex flex-col gap-3 p-3">
                            {filtered.map((item) => (
                                <article key={item.id} className="rounded-xl border border-paper-rule bg-paper-sheet p-4">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex min-w-0 flex-1 items-center gap-3">
                                            <div className={serviceIconClass}>
                                                <KeyRound size={18} aria-hidden="true" />
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-[15px] leading-snug font-semibold break-words text-paper-ink">{item.title}</p>
                                                <p className="text-[13px] leading-normal break-words text-paper-ink-soft">
                                                    {item.username || "No username"}
                                                </p>
                                            </div>
                                        </div>
                                        {renderMenuTrigger(item)}
                                    </div>
                                    <div className="mt-4 flex flex-col gap-3.5">
                                        <div>
                                            <span className={fieldLabelClass}>Password</span>
                                            {renderPassword(item)}
                                        </div>
                                        {item.ipAddress && (
                                            <div>
                                                <span className={fieldLabelClass}>IP address</span>
                                                {renderIpAddress(item)}
                                            </div>
                                        )}
                                        {item.notes && (
                                            <div>
                                                <span className={fieldLabelClass}>Notes</span>
                                                <p className="text-sm leading-relaxed break-words whitespace-pre-wrap text-paper-ink-soft">{item.notes}</p>
                                            </div>
                                        )}
                                    </div>
                                </article>
                            ))}
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full table-fixed border-collapse text-left">
                                <thead>
                                    <tr className="border-b border-paper-rule bg-paper-sheet-muted">
                                        <th
                                            scope="col"
                                            className="h-12 w-[25%] px-4 text-xs font-bold tracking-[0.05em] whitespace-nowrap text-paper-ink-soft uppercase"
                                        >
                                            Title / Username
                                        </th>
                                        <th
                                            scope="col"
                                            className="h-12 w-[236px] px-4 text-xs font-bold tracking-[0.05em] whitespace-nowrap text-paper-ink-soft uppercase"
                                        >
                                            Password
                                        </th>
                                        <th
                                            scope="col"
                                            className="h-12 w-[184px] px-4 text-xs font-bold tracking-[0.05em] whitespace-nowrap text-paper-ink-soft uppercase"
                                        >
                                            IP address
                                        </th>
                                        <th
                                            scope="col"
                                            className="h-12 px-4 text-xs font-bold tracking-[0.05em] whitespace-nowrap text-paper-ink-soft uppercase"
                                        >
                                            Notes
                                        </th>
                                        <th
                                            scope="col"
                                            className="h-12 w-[72px] px-4 text-right text-xs font-bold tracking-[0.05em] whitespace-nowrap text-paper-ink-soft uppercase"
                                        >
                                            <span className="sr-only">Actions</span>
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filtered.map((item) => (
                                        <tr
                                            key={item.id}
                                            className="transition-colors hover:bg-paper-sheet-muted/70 [&:last-child>td]:border-b-0"
                                        >
                                            <td className="h-[74px] border-b border-paper-rule px-4 py-3 align-middle">
                                                <div className="flex min-w-0 items-center gap-3">
                                                    <div className={serviceIconClass}>
                                                        <KeyRound size={18} aria-hidden="true" />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <p className="truncate text-sm leading-5 font-semibold text-paper-ink" title={item.title}>
                                                            {item.title}
                                                        </p>
                                                        <p className="truncate text-[13px] leading-normal text-paper-ink-soft" title={item.username}>
                                                            {item.username || "No username"}
                                                        </p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="h-[74px] border-b border-paper-rule px-4 py-3 align-middle">
                                                {renderPassword(item)}
                                            </td>
                                            <td className="h-[74px] border-b border-paper-rule px-4 py-3 align-middle">
                                                {renderIpAddress(item)}
                                            </td>
                                            <td className="h-[74px] border-b border-paper-rule px-4 py-3 align-middle">
                                                <p
                                                    className={`truncate text-sm ${item.notes ? "text-paper-ink-soft" : "text-paper-ink-faint"}`}
                                                    title={item.notes || undefined}
                                                >
                                                    {item.notes || "—"}
                                                </p>
                                            </td>
                                            <td className="h-[74px] border-b border-paper-rule px-4 py-3 text-right align-middle">
                                                {renderMenuTrigger(item)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    <div className="flex items-center justify-between gap-4 border-t border-paper-rule px-4 py-3.5">
                        <p className="text-xs leading-normal text-paper-ink-soft">
                            {filtered.length} {filtered.length === 1 ? "credential" : "credentials"}
                        </p>
                        <p className="hidden text-xs leading-normal text-paper-ink-soft sm:block">
                            Encrypted in your browser · synced to your account
                        </p>
                    </div>
                </div>

                <div className="mt-4 flex items-center justify-center gap-2 text-paper-ink-faint">
                    <LockKeyhole size={15} aria-hidden="true" className="shrink-0" />
                    <p className="text-xs">Your data is encrypted before syncing to your account.</p>
                </div>
            </section>
            )}

            <CredentialDialog
                open={dialogOpen}
                initial={editing}
                onClose={() => {
                    setDialogOpen(false);
                    setEditing(null);
                }}
                onSave={saveCredential}
            />

            {menuCredential && menuAnchor && (
                <ActionMenu
                    anchorEl={menuAnchor.el}
                    title={menuCredential.title}
                    onClose={closeMenu}
                    onEdit={() => {
                        const credential = menuCredential;
                        closeMenu();
                        setEditing(credential);
                        setDialogOpen(true);
                    }}
                    onCopyUsername={() => {
                        const credential = menuCredential;
                        closeMenu();
                        copyText(credential.username, "Username");
                    }}
                    onDelete={() => removeCredential(menuCredential.id)}
                />
            )}
        </div>
    );
}
