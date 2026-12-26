import { useEffect, useMemo, useRef, useState } from "react";
import {
    Alert,
    AppBar,
    Box,
    Button,
    Chip,
    CircularProgress,
    IconButton,
    InputAdornment,
    Menu,
    MenuItem,
    Paper,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    TextField,
    Toolbar,
    Tooltip,
    Typography,
    useMediaQuery,
    useTheme,
} from "@mui/material";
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
    Pencil,
    Plus,
    Search,
    ShieldCheck,
    Trash2,
    X,
} from "lucide-react";
import AuthScreen, { type AuthSubmit } from "./components/AuthScreen";
import CredentialDialog from "./components/CredentialDialog";
import { toWebUrl } from "./services/address";
import { ApiError, api, isUnauthorized } from "./services/api";
import { MASTER_PASSWORD_MIN_LENGTH, deriveAuthKey, isValidEmail, normalizeEmail } from "./services/authCrypto";
import { downloadVault, readBackup } from "./services/backup";
import { decryptVault, encryptVault } from "./services/crypto";
import { clearAuthenticated, markAuthenticated, readAuthenticatedPassword } from "./services/session";
import { clearLegacyVault, readLegacyVault } from "./services/storage";
import { paperTokens } from "./theme";
import type { AuthUser, Credential, EncryptedVault } from "./types";

type Phase = "loading" | "signedOut" | "unlocked";

const serviceIconSx = {
    width: 34,
    height: 34,
    flexShrink: 0,
    display: "grid",
    placeItems: "center",
    borderRadius: 2,
    border: `1px solid ${paperTokens.rule}`,
    bgcolor: paperTokens.sheetMuted,
    color: "text.secondary",
} as const;

const maskedTextSx = {
    flex: "0 1 auto",
    minWidth: 0,
    maxWidth: 124,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: "0.75rem",
    letterSpacing: "0.04em",
    color: "text.secondary",
} as const;

const fieldLabelSx = {
    display: "block",
    mb: 0.5,
    color: "text.disabled",
    fontSize: "0.625rem",
    fontWeight: 700,
    letterSpacing: "0.05em",
    textTransform: "uppercase",
} as const;

export default function App() {
    const theme = useTheme();
    const isCompact = useMediaQuery(theme.breakpoints.down("md"));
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

    if (phase !== "unlocked") {
        if (phase === "loading") {
            return (
                <Box
                    component="main"
                    sx={{
                        minHeight: "100vh",
                        display: "grid",
                        placeItems: "center",
                        bgcolor: "background.default",
                        color: "text.secondary",
                    }}
                >
                    <Stack spacing={1.5} sx={{ alignItems: "center" }}>
                        <CircularProgress size={26} thickness={4} aria-hidden="true" />
                        <Typography variant="body2">Loading vault…</Typography>
                    </Stack>
                </Box>
            );
        }

        return (
            <Box
                component="main"
                sx={{
                    minHeight: "100vh",
                    display: "grid",
                    placeItems: "center",
                    p: { xs: 2, sm: 3 },
                    bgcolor: "background.default",
                    backgroundImage: "radial-gradient(circle at 50% 0%, rgba(63, 91, 139, 0.07), transparent 55%)",
                }}
            >
                <AuthScreen
                    mode={authMode}
                    busy={authBusy}
                    error={authError}
                    notice={authNotice}
                    onSubmit={handleAuthSubmit}
                    onModeChange={changeAuthMode}
                />
            </Box>
        );
    }

    const renderMenuTrigger = (item: Credential) => (
        <IconButton
            type="button"
            size="small"
            data-action-menu-trigger
            aria-label={`Actions for ${item.title}`}
            aria-haspopup="menu"
            aria-expanded={menuAnchor?.id === item.id}
            onClick={(event) => toggleMenu(item.id, event.currentTarget)}
        >
            <MoreHorizontal size={19} />
        </IconButton>
    );

    const renderPassword = (item: Credential) => {
        const visible = visibleIds.has(item.id);
        return (
            <Stack direction="row" spacing={0.25} sx={{ minWidth: 0, alignItems: "center" }}>
                <Box component="span" sx={maskedTextSx}>
                    {visible ? item.password : "••••••••••••"}
                </Box>
                <Tooltip title={visible ? "Hide password" : "Show password"}>
                    <IconButton
                        type="button"
                        size="small"
                        aria-label={visible ? "Hide password" : "Show password"}
                        onClick={() => toggleVisible(item.id)}
                    >
                        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
                    </IconButton>
                </Tooltip>
                <Tooltip title="Copy password">
                    <IconButton type="button" size="small" aria-label="Copy password" onClick={() => copyText(item.password, "Password")}>
                        <Copy size={15} />
                    </IconButton>
                </Tooltip>
            </Stack>
        );
    };

    const renderIpAddress = (item: Credential) =>
        item.ipAddress ? (
            <Stack direction="row" spacing={0.25} sx={{ minWidth: 0, alignItems: "center" }}>
                <Typography
                    variant="body2"
                    color="text.secondary"
                    title={item.ipAddress}
                    sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                >
                    {item.ipAddress}
                </Typography>
                <Tooltip title={`Open ${item.ipAddress} in a new window`}>
                    <IconButton
                        type="button"
                        size="small"
                        aria-label={`Open ${item.ipAddress} in a new window`}
                        onClick={() => openIpAddress(item.ipAddress)}
                        sx={{
                            flexShrink: 0,
                            width: 28,
                            height: 28,
                            color: "primary.main",
                            "&:hover": { bgcolor: "primary.light", color: "primary.dark" },
                        }}
                    >
                        <ArrowRight size={15} />
                    </IconButton>
                </Tooltip>
            </Stack>
        ) : (
            <Typography variant="body2" color="text.disabled">
                —
            </Typography>
        );

    return (
        <Box sx={{ minHeight: "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
            <AppBar position="sticky">
                <Toolbar
                    disableGutters
                    sx={{
                        width: "100%",
                        maxWidth: 1160,
                        mx: "auto",
                        px: { xs: 2, sm: 3.5 },
                        minHeight: { xs: "60px !important", sm: "68px !important" },
                        gap: 1.5,
                        justifyContent: "space-between",
                    }}
                >
                    <Stack direction="row" spacing={1.25} sx={{ minWidth: 0, alignItems: "center" }}>
                        <Box
                            sx={{
                                width: 36,
                                height: 36,
                                borderRadius: 2.5,
                                flexShrink: 0,
                                display: "grid",
                                placeItems: "center",
                                bgcolor: "primary.light",
                                color: "primary.main",
                            }}
                        >
                            <ShieldCheck size={21} />
                        </Box>
                        <Typography
                            component="span"
                            sx={{ fontWeight: 700, letterSpacing: "0.22em", textTransform: "uppercase", fontSize: 16 }}
                        >
                            Vault
                        </Typography>
                    </Stack>
                    <Stack direction="row" spacing={{ xs: 0.5, sm: 1.25 }} sx={{ minWidth: 0, alignItems: "center" }}>
                        <Chip
                            size="small"
                            label="Vault unlocked"
                            icon={<Box component="span" sx={{ width: 7, height: 7, borderRadius: "50%", bgcolor: "success.main" }} />}
                            sx={{
                                display: { xs: "none", md: "inline-flex" },
                                bgcolor: paperTokens.sheetMuted,
                                border: `1px solid ${paperTokens.rule}`,
                                color: "text.secondary",
                                "& .MuiChip-icon": { ml: 1.25 },
                            }}
                        />
                        <Typography
                            variant="body2"
                            color="text.secondary"
                            title={user?.email}
                            sx={{
                                display: { xs: "none", sm: "block" },
                                maxWidth: 180,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                fontWeight: 500,
                            }}
                        >
                            {user?.email}
                        </Typography>
                        <Button color="inherit" size="small" startIcon={<LogOut size={15} />} onClick={logout} sx={{ whiteSpace: "nowrap" }}>
                            Log out
                        </Button>
                    </Stack>
                </Toolbar>
            </AppBar>

            <Box component="section" sx={{ width: "100%", maxWidth: 1160, mx: "auto", px: { xs: 2, sm: 3.5 }, pt: { xs: 3.5, sm: 5 }, pb: 4, flex: 1 }}>
                <Stack
                    direction="row"
                    spacing={2}
                    sx={{
                        mb: { xs: 2.5, sm: 3.5 },
                        justifyContent: "space-between",
                        alignItems: { xs: "flex-start", sm: "center" },
                    }}
                >
                    <Box sx={{ minWidth: 0 }}>
                        <Typography variant="h1" sx={{ mb: 0.5 }}>
                            Credentials
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                            Manage your saved login details in one private place.
                        </Typography>
                    </Box>
                    <Button variant="contained" startIcon={<Plus size={17} />} onClick={openAddDialog} sx={{ flexShrink: 0 }}>
                        Add credential
                    </Button>
                </Stack>

                <Stack
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1.25}
                    sx={{ mb: 2, alignItems: { xs: "stretch", sm: "center" } }}
                >
                    <TextField
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Search title, username, IP address…"
                        sx={{ flex: 1, maxWidth: { sm: 520 } }}
                        slotProps={{
                            htmlInput: { "aria-label": "Search credentials" },
                            input: {
                                startAdornment: (
                                    <InputAdornment position="start">
                                        <Search size={17} />
                                    </InputAdornment>
                                ),
                                endAdornment: query ? (
                                    <InputAdornment position="end">
                                        <IconButton type="button" size="small" edge="end" aria-label="Clear search" onClick={() => setQuery("")}>
                                            <X size={15} />
                                        </IconButton>
                                    </InputAdornment>
                                ) : undefined,
                            },
                        }}
                    />
                    <Stack direction="row" spacing={1} sx={{ justifyContent: { xs: "flex-end", sm: "flex-start" } }}>
                        <Button
                            variant="outlined"
                            color="inherit"
                            startIcon={<FileUp size={16} />}
                            onClick={() => fileInput.current?.click()}
                        >
                            Import
                        </Button>
                        <Button variant="outlined" color="inherit" startIcon={<FileDown size={16} />} onClick={exportVault}>
                            Export
                        </Button>
                        <input
                            ref={fileInput}
                            type="file"
                            accept="application/json,.json"
                            hidden
                            onChange={(event) => importVault(event.target.files?.[0])}
                        />
                    </Stack>
                </Stack>

                {message && (
                    <Alert severity="info" role="status" onClose={() => setMessage("")} closeText="Dismiss" sx={{ mb: 2 }}>
                        {message}
                    </Alert>
                )}

                <Paper variant="outlined" sx={{ overflow: "hidden", borderRadius: 3, borderColor: paperTokens.rule }}>
                    {filtered.length === 0 ? (
                        <Stack spacing={1} sx={{ py: 7, px: 2, color: "text.disabled", textAlign: "center", alignItems: "center", justifyContent: "center" }}>
                            <KeyRound size={26} />
                            <Typography variant="subtitle2" color="text.primary" sx={{ fontWeight: 600 }}>
                                {credentials.length ? "No matching credentials" : "Your vault is empty"}
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                                {credentials.length ? "Try another search term." : "Add your first credential to get started."}
                            </Typography>
                            {!credentials.length && (
                                <Button variant="contained" size="small" startIcon={<Plus size={16} />} onClick={openAddDialog} sx={{ mt: 1 }}>
                                    Add credential
                                </Button>
                            )}
                        </Stack>
                    ) : isCompact ? (
                        <Stack spacing={1.5} sx={{ p: 1.5 }}>
                            {filtered.map((item) => (
                                <Paper
                                    key={item.id}
                                    variant="outlined"
                                    sx={{ p: 2, borderRadius: 2.5, borderColor: paperTokens.rule, bgcolor: paperTokens.sheet }}
                                >
                                    <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start", justifyContent: "space-between" }}>
                                        <Stack direction="row" spacing={1.25} sx={{ minWidth: 0, flex: 1, alignItems: "center" }}>
                                            <Box sx={serviceIconSx}>
                                                <KeyRound size={16} />
                                            </Box>
                                            <Box sx={{ minWidth: 0 }}>
                                                <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
                                                    {item.title}
                                                </Typography>
                                                <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
                                                    {item.username || "No username"}
                                                </Typography>
                                            </Box>
                                        </Stack>
                                        {renderMenuTrigger(item)}
                                    </Stack>
                                    <Stack spacing={1.25} sx={{ mt: 1.75 }}>
                                        <Box>
                                            <Box component="span" sx={fieldLabelSx}>
                                                Password
                                            </Box>
                                            {renderPassword(item)}
                                        </Box>
                                        {item.ipAddress && (
                                            <Box>
                                                <Box component="span" sx={fieldLabelSx}>
                                                    IP address
                                                </Box>
                                                {renderIpAddress(item)}
                                            </Box>
                                        )}
                                        {item.notes && (
                                            <Box>
                                                <Box component="span" sx={fieldLabelSx}>
                                                    Notes
                                                </Box>
                                                <Typography
                                                    variant="body2"
                                                    color="text.secondary"
                                                    sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
                                                >
                                                    {item.notes}
                                                </Typography>
                                            </Box>
                                        )}
                                    </Stack>
                                </Paper>
                            ))}
                        </Stack>
                    ) : (
                        <TableContainer>
                            <Table sx={{ tableLayout: "fixed" }}>
                                <TableHead>
                                    <TableRow>
                                        <TableCell sx={{ width: "25%" }}>Title / Username</TableCell>
                                        <TableCell sx={{ width: 216 }}>Password</TableCell>
                                        <TableCell sx={{ width: 176 }}>IP address</TableCell>
                                        <TableCell>Notes</TableCell>
                                        <TableCell align="right" sx={{ width: 60, pr: 2 }}>
                                            <Box component="span" className="sr-only">
                                                Actions
                                            </Box>
                                        </TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {filtered.map((item) => (
                                        <TableRow key={item.id} hover>
                                            <TableCell>
                                                <Stack direction="row" spacing={1.25} sx={{ minWidth: 0, alignItems: "center" }}>
                                                    <Box sx={serviceIconSx}>
                                                        <KeyRound size={16} />
                                                    </Box>
                                                    <Box sx={{ minWidth: 0 }}>
                                                        <Typography
                                                            variant="body2"
                                                            title={item.title}
                                                            sx={{
                                                                fontWeight: 600,
                                                                overflow: "hidden",
                                                                textOverflow: "ellipsis",
                                                                whiteSpace: "nowrap",
                                                            }}
                                                        >
                                                            {item.title}
                                                        </Typography>
                                                        <Typography
                                                            variant="caption"
                                                            color="text.secondary"
                                                            title={item.username}
                                                            sx={{
                                                                display: "block",
                                                                overflow: "hidden",
                                                                textOverflow: "ellipsis",
                                                                whiteSpace: "nowrap",
                                                            }}
                                                        >
                                                            {item.username || "No username"}
                                                        </Typography>
                                                    </Box>
                                                </Stack>
                                            </TableCell>
                                            <TableCell>{renderPassword(item)}</TableCell>
                                            <TableCell>{renderIpAddress(item)}</TableCell>
                                            <TableCell>
                                                <Typography
                                                    variant="body2"
                                                    color={item.notes ? "text.secondary" : "text.disabled"}
                                                    title={item.notes || undefined}
                                                    sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                                                >
                                                    {item.notes || "—"}
                                                </Typography>
                                            </TableCell>
                                            <TableCell align="right" sx={{ pr: 2 }}>
                                                {renderMenuTrigger(item)}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </TableContainer>
                    )}
                    <Stack
                        direction="row"
                        spacing={2}
                        sx={{
                            px: 2,
                            py: 1.5,
                            borderTop: `1px solid ${paperTokens.rule}`,
                            justifyContent: "space-between",
                            alignItems: "center",
                        }}
                    >
                        <Typography variant="caption" color="text.secondary">
                            {filtered.length} {filtered.length === 1 ? "credential" : "credentials"}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: { xs: "none", sm: "block" } }}>
                            Encrypted in your browser · synced to your account
                        </Typography>
                    </Stack>
                </Paper>

                <Stack direction="row" spacing={0.75} sx={{ mt: 2, color: "text.disabled", alignItems: "center", justifyContent: "center" }}>
                    <LockKeyhole size={13} />
                    <Typography variant="caption" color="text.disabled">
                        Your data is encrypted before syncing to your account.
                    </Typography>
                </Stack>
            </Box>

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
                <Menu
                    anchorEl={menuAnchor.el}
                    open
                    onClose={closeMenu}
                    anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
                    transformOrigin={{ vertical: "top", horizontal: "right" }}
                    slotProps={{
                        paper: { sx: { minWidth: 180, mt: 0.75 } },
                        list: { "aria-label": `Actions for ${menuCredential.title}` },
                    }}
                >
                    <MenuItem
                        onClick={() => {
                            const credential = menuCredential;
                            closeMenu();
                            setEditing(credential);
                            setDialogOpen(true);
                        }}
                    >
                        <Pencil size={15} />
                        <Box component="span">Edit</Box>
                    </MenuItem>
                    <MenuItem
                        onClick={() => {
                            const credential = menuCredential;
                            closeMenu();
                            copyText(credential.username, "Username");
                        }}
                    >
                        <Copy size={15} />
                        <Box component="span">Copy username</Box>
                    </MenuItem>
                    <MenuItem onClick={() => removeCredential(menuCredential.id)} sx={{ color: "error.main", "&:hover": { bgcolor: "#fbeeec" } }}>
                        <Trash2 size={15} />
                        <Box component="span">Delete</Box>
                    </MenuItem>
                </Menu>
            )}
        </Box>
    );
}
