import { useEffect, useMemo, useRef, useState } from "react";
import {
    Copy,
    Eye,
    EyeOff,
    FileDown,
    FileUp,
    KeyRound,
    LockKeyhole,
    MoreHorizontal,
    Pencil,
    Plus,
    Search,
    ShieldCheck,
    Trash2,
    X,
} from "lucide-react";
import CredentialDialog from "./components/CredentialDialog";
import { decryptVault, encryptVault } from "./services/crypto";
import { downloadVault, readBackup } from "./services/backup";
import { readVault, writeVault } from "./services/storage";
import type { Credential, EncryptedVault } from "./types";
import Store from "./services/store";

const sessionStore = new Store();

export default function App() {
    const [vaultExists, setVaultExists] = useState<boolean | null>(null);
    const [unlocked, setUnlocked] = useState(false);
    const [masterPassword, setMasterPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [credentials, setCredentials] = useState<Credential[]>([]);
    const [query, setQuery] = useState("");
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editing, setEditing] = useState<Credential | null>(null);
    const [visibleIds, setVisibleIds] = useState<Set<string>>(new Set());
    const [menuId, setMenuId] = useState<string | null>(null);
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState(false);
    const [mode, setMode] = useState<"create" | "unlock">("unlock");
    const [encryptedVault, setEncryptedVault] = useState<EncryptedVault | null>(null);
    const fileInput = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const initializeVault = async () => {
            try {
                const storedVault = await readVault();

                setEncryptedVault(storedVault);
                setVaultExists(!!storedVault);

                if (!storedVault) {
                    setMode("create");
                    return;
                }

                const storedPassword = sessionStore.get();

                if (storedPassword) {
                    try {
                        const data = await decryptVault(storedVault, storedPassword);

                        setMasterPassword(storedPassword);
                        setCredentials(data.credentials);
                        setUnlocked(true);
                        setMode("unlock");
                        return;
                    } catch {
                        // Invalid or outdated session
                        sessionStore.remove();
                    }
                }

                setMode("unlock");
            } catch {
                setMessage("Unable to access local browser storage.");
            }
        };

        initializeVault();
    }, []);

    const filtered = useMemo(
        () =>
            credentials.filter((item) =>
                [item.title, item.username, item.ipAddress, item.notes].some((value) => value.toLowerCase().includes(query.toLowerCase()))
            ),
        [credentials, query]
    );

    async function persist(next: Credential[], password = masterPassword) {
        const encrypted = await encryptVault({ version: 1, credentials: next }, password);
        await writeVault(encrypted);
        setEncryptedVault(encrypted);
        setCredentials(next);
    }

    async function unlockOrCreate(event: React.FormEvent) {
        event.preventDefault();
        setBusy(true);
        setMessage("");
        try {
            if (mode === "create") {
                if (masterPassword.length < 8) throw new Error("Use a master password with at least 12 characters.");
                if (masterPassword !== confirmPassword) throw new Error("The master passwords do not match.");
                await persist([], masterPassword);
                setUnlocked(true);
                sessionStore.store(masterPassword);
            } else {
                if (!encryptedVault) throw new Error("No vault backup was found in this browser.");
                const data = await decryptVault(encryptedVault, masterPassword);
                setCredentials(data.credentials);
                setUnlocked(true);
                sessionStore.store(masterPassword);
            }
        } catch (error: any) {
            setMessage(
                mode === "unlock"
                    ? "Unable to unlock. Check your master password or import the correct backup."
                    : error.message
                      ? error.message
                      : "Unable to create the vault. Please check your entries."
            );
        } finally {
            setBusy(false);
        }
    }

    function saveCredential(value: Omit<Credential, "id" | "createdAt" | "updatedAt">) {
        const now = new Date().toISOString();
        const next = editing
            ? credentials.map((item) => (item.id === editing.id ? { ...item, ...value, updatedAt: now } : item))
            : [{ ...value, id: crypto.randomUUID(), createdAt: now, updatedAt: now }, ...credentials];
        persist(next)
            .then(() => {
                setDialogOpen(false);
                setEditing(null);
                setMessage("Credential saved.");
            })
            .catch(() => setMessage("Could not save the credential."));
    }

    async function removeCredential(id: string) {
        if (!window.confirm("Delete this credential permanently from the current vault?")) return;
        try {
            await persist(credentials.filter((item) => item.id !== id));
            setMenuId(null);
            setMessage("Credential deleted.");
        } catch {
            setMessage("Could not delete the credential.");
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
            if (!unlocked) {
                await writeVault(backup);
                setEncryptedVault(backup);
                setVaultExists(true);
                setMasterPassword(password);
                setCredentials(data.credentials);
                setUnlocked(true);
            } else {
                await persist(data.credentials);
            }
            setMessage("Encrypted backup imported.");
        } catch {
            setMessage("Import failed. The file may be invalid or the master password may be incorrect.");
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

    function lock() {
        setUnlocked(false);
        setMasterPassword("");
        setConfirmPassword("");
        setCredentials([]);
        setVisibleIds(new Set());
        setMode("unlock");
        sessionStore.remove();
    }

    if (vaultExists === null)
        return (
            <main className="page-shell">
                <div className="loading">Loading vault…</div>
            </main>
        );

    if (!unlocked)
        return (
            <main className="auth-shell">
                <form className="auth-card" onSubmit={unlockOrCreate}>
                    <div className="brand-mark">
                        <ShieldCheck size={25} />
                    </div>
                    <h1>{mode === "create" ? "Create your vault" : "Unlock your vault"}</h1>
                    <p>
                        {mode === "create"
                            ? "Set a strong master password. It cannot be recovered if you forget it."
                            : "Enter your master password to access your encrypted credentials."}
                    </p>
                    <label>
                        Master password
                        <input
                            type="password"
                            value={masterPassword}
                            onChange={(e) => setMasterPassword(e.target.value)}
                            autoFocus
                            autoComplete="current-password"
                            required
                            placeholder="At least 12 characters"
                        />
                    </label>
                    {mode === "create" && (
                        <label>
                            Confirm master password
                            <input
                                type="password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                autoComplete="new-password"
                                required
                                placeholder="Re-enter master password"
                            />
                        </label>
                    )}
                    {message && <div className="notice notice-error">{message}</div>}
                    <button className="button button-primary full-width" disabled={busy}>
                        {busy ? "Please wait…" : mode === "create" ? "Create encrypted vault" : "Unlock vault"}
                    </button>
                    {mode === "unlock" && (
                        <button type="button" className="text-button" onClick={() => fileInput.current?.click()}>
                            Import an encrypted backup
                        </button>
                    )}
                    <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => importVault(e.target.files?.[0])} />
                    <div className="security-note">
                        <LockKeyhole size={15} /> Your vault is encrypted locally. No account or server is used.
                    </div>
                </form>
            </main>
        );

    return (
        <main className="page-shell">
            <header className="topbar">
                <div className="brand">
                    <div className="brand-mark small">
                        <ShieldCheck size={21} />
                    </div>
                    <span
                        style={{
                            textTransform: "uppercase",
                            letterSpacing: "0.25rem",
                        }}
                    >
                        Vault
                    </span>
                </div>
                <div className="topbar-right">
                    <span className="secure-label">
                        <span className="status-dot" /> Vault unlocked
                    </span>
                    <button className="button button-quiet" onClick={lock}>
                        <LockKeyhole size={15} /> Lock
                    </button>
                </div>
            </header>
            <section className="content">
                <div className="page-heading">
                    <div>
                        <h1>Credentials</h1>
                        <p>Manage your saved login details in one private place.</p>
                    </div>
                    <button
                        className="button button-primary"
                        onClick={() => {
                            setEditing(null);
                            setDialogOpen(true);
                        }}
                    >
                        <Plus size={17} /> Add credential
                    </button>
                </div>
                <div className="toolbar">
                    <div className="search-box">
                        <Search size={17} />
                        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search title, username, IP address…" />
                        {query && (
                            <button className="icon-button" onClick={() => setQuery("")} aria-label="Clear search">
                                <X size={15} />
                            </button>
                        )}
                    </div>
                    <div className="toolbar-actions">
                        <button className="button button-secondary" onClick={() => fileInput.current?.click()}>
                            <FileUp size={16} /> Import
                        </button>
                        <button className="button button-secondary" onClick={exportVault}>
                            <FileDown size={16} /> Export
                        </button>
                        <input
                            ref={fileInput}
                            type="file"
                            accept="application/json,.json"
                            hidden
                            onChange={(e) => importVault(e.target.files?.[0])}
                        />
                    </div>
                </div>
                {message && (
                    <div className="notice notice-info" role="status">
                        {message}
                        <button className="icon-button" onClick={() => setMessage("")} aria-label="Dismiss">
                            <X size={15} />
                        </button>
                    </div>
                )}
                <div className="table-card">
                    <div className="table-scroll">
                        <table>
                            <thead>
                                <tr>
                                    <th>Title / Username</th>
                                    <th>Password</th>
                                    <th>IP address</th>
                                    <th>Notes</th>
                                    <th>
                                        <span className="sr-only">Actions</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.map((item) => (
                                    <tr key={item.id}>
                                        <td>
                                            <div className="credential-title">
                                                <div className="service-icon">
                                                    <KeyRound size={16} />
                                                </div>
                                                <div>
                                                    <strong>{item.title}</strong>
                                                    <span>{item.username || "No username"}</span>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="password-cell">
                                                <span className="masked">{visibleIds.has(item.id) ? item.password : "••••••••••••"}</span>
                                                <button
                                                    className="icon-button"
                                                    title={visibleIds.has(item.id) ? "Hide password" : "Show password"}
                                                    onClick={() =>
                                                        setVisibleIds((old) => {
                                                            const next = new Set(old);
                                                            next.has(item.id) ? next.delete(item.id) : next.add(item.id);
                                                            return next;
                                                        })
                                                    }
                                                >
                                                    {visibleIds.has(item.id) ? <EyeOff size={16} /> : <Eye size={16} />}
                                                </button>
                                                <button
                                                    className="icon-button"
                                                    title="Copy password"
                                                    onClick={() => copyText(item.password, "Password")}
                                                >
                                                    <Copy size={15} />
                                                </button>
                                            </div>
                                        </td>
                                        <td className="muted-cell">{item.ipAddress || "—"}</td>
                                        <td className="notes-cell" title={item.notes}>
                                            {item.notes || "—"}
                                        </td>
                                        <td className="actions-cell">
                                            <div className="action-wrap">
                                                <button
                                                    className="icon-button"
                                                    aria-label={`Actions for ${item.title}`}
                                                    onClick={() => setMenuId(menuId === item.id ? null : item.id)}
                                                >
                                                    <MoreHorizontal size={19} />
                                                </button>
                                                {menuId === item.id && (
                                                    <div className="action-menu">
                                                        <button
                                                            onClick={() => {
                                                                setEditing(item);
                                                                setDialogOpen(true);
                                                                setMenuId(null);
                                                            }}
                                                        >
                                                            <Pencil size={14} /> Edit
                                                        </button>
                                                        <button onClick={() => copyText(item.username, "Username")}>
                                                            <Copy size={14} /> Copy username
                                                        </button>
                                                        <button className="danger-text" onClick={() => removeCredential(item.id)}>
                                                            <Trash2 size={14} /> Delete
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {filtered.length === 0 && (
                            <div className="empty-state">
                                <KeyRound size={25} />
                                <strong>{credentials.length ? "No matching credentials" : "Your vault is empty"}</strong>
                                <span>{credentials.length ? "Try another search term." : "Add your first credential to get started."}</span>
                                {!credentials.length && (
                                    <button className="button button-primary" onClick={() => setDialogOpen(true)}>
                                        <Plus size={16} /> Add credential
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                    <div className="table-footer">
                        <span>
                            {filtered.length} {filtered.length === 1 ? "credential" : "credentials"}
                        </span>
                        <span>Stored encrypted on this browser</span>
                    </div>
                </div>
                <p className="footer-note">
                    <LockKeyhole size={13} /> Your data stays in this browser unless you export a backup.
                </p>
            </section>
            <CredentialDialog
                open={dialogOpen}
                initial={editing}
                onClose={() => {
                    setDialogOpen(false);
                    setEditing(null);
                }}
                onSave={saveCredential}
            />
        </main>
    );
}
