import { useEffect, useState } from "react";
import { Alert, Box, Button, IconButton, InputAdornment, Paper, Stack, TextField, Typography } from "@mui/material";
import { Eye, EyeOff, LockKeyhole, LogIn, ShieldCheck, UserPlus } from "lucide-react";
import { MASTER_PASSWORD_MIN_LENGTH } from "../services/authCrypto";
import { paperTokens } from "../theme";

export type AuthMode = "signin" | "register" | "unlock";

export type AuthSubmit =
    | { mode: "signin" | "register"; email: string; password: string; confirmPassword: string }
    | { mode: "unlock"; password: string };

type Props = {
    mode: AuthMode;
    userEmail?: string;
    busy: boolean;
    error: string;
    notice: string;
    onSubmit: (values: AuthSubmit) => void;
    onModeChange: (mode: "signin" | "register") => void;
    onSignOut: () => void;
};

export default function AuthScreen({ mode, userEmail, busy, error, notice, onSubmit, onModeChange, onSignOut }: Props) {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);

    useEffect(() => {
        setPassword("");
        setConfirmPassword("");
        setShowPassword(false);
    }, [mode]);

    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        if (busy) return;
        if (mode === "unlock") {
            onSubmit({ mode, password });
            return;
        }
        onSubmit({ mode, email, password, confirmPassword });
    };

    const heading = mode === "signin" ? "Sign in to your vault" : mode === "register" ? "Create your account" : "Unlock your vault";
    const description =
        mode === "signin"
            ? "Enter your account email and master password to decrypt your synced vault."
            : mode === "register"
              ? "Create an account to sync your encrypted vault across devices. Your master password never leaves this browser."
              : "Enter your master password to decrypt your vault on this device.";

    return (
        <Paper
            component="form"
            onSubmit={submit}
            variant="outlined"
            sx={{
                width: "100%",
                maxWidth: 408,
                p: { xs: 2.5, sm: 4 },
                borderRadius: 4,
                bgcolor: "background.paper",
                borderColor: paperTokens.rule,
                boxShadow: "0 16px 40px rgba(60, 48, 30, 0.08)",
                display: "flex",
                flexDirection: "column",
                gap: 2,
            }}
        >
            <Box
                sx={{
                    width: 52,
                    height: 52,
                    mx: "auto",
                    borderRadius: 3,
                    display: "grid",
                    placeItems: "center",
                    bgcolor: "primary.light",
                    color: "primary.main",
                }}
            >
                <ShieldCheck size={26} />
            </Box>
            <Box sx={{ textAlign: "center" }}>
                <Typography variant="h2" component="h1" sx={{ mb: 0.75, fontSize: "1.4rem" }}>
                    {heading}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.6 }}>
                    {description}
                </Typography>
            </Box>
            {mode === "unlock" && userEmail && (
                <Box
                    title={userEmail}
                    sx={{
                        px: 1.5,
                        py: 1.25,
                        borderRadius: 2,
                        bgcolor: paperTokens.sheetMuted,
                        border: `1px solid ${paperTokens.rule}`,
                        typography: "body2",
                        fontWeight: 600,
                        textAlign: "center",
                        overflowWrap: "anywhere",
                    }}
                >
                    {userEmail}
                </Box>
            )}
            {notice && !error && (
                <Alert severity="info" role="status" sx={{ py: 0.25 }}>
                    {notice}
                </Alert>
            )}
            {mode !== "unlock" && (
                <TextField
                    label="Email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoFocus={mode === "signin"}
                    autoComplete="email"
                    required
                    placeholder="you@example.com"
                    slotProps={{ htmlInput: { maxLength: 254 } }}
                />
            )}
            <TextField
                label="Master password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoFocus={mode === "unlock"}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                required
                placeholder={mode === "register" ? `At least ${MASTER_PASSWORD_MIN_LENGTH} characters` : "Enter master password"}
                slotProps={{
                    input: {
                        endAdornment: (
                            <InputAdornment position="end">
                                <IconButton
                                    size="small"
                                    edge="end"
                                    onClick={() => setShowPassword((visible) => !visible)}
                                    aria-label={showPassword ? "Hide password" : "Show password"}
                                >
                                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                                </IconButton>
                            </InputAdornment>
                        ),
                    },
                }}
            />
            {mode === "register" && (
                <>
                    <TextField
                        label="Confirm master password"
                        type="password"
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        autoComplete="new-password"
                        required
                        placeholder="Re-enter master password"
                    />
                    <Typography variant="caption" color="text.secondary" sx={{ mt: -1 }}>
                        Use at least {MASTER_PASSWORD_MIN_LENGTH} characters. The master password encrypts your vault and cannot be recovered if you forget it.
                    </Typography>
                </>
            )}
            {error && (
                <Alert severity="error" role="alert">
                    {error}
                </Alert>
            )}
            <Button
                type="submit"
                variant="contained"
                size="large"
                fullWidth
                disabled={busy}
                startIcon={mode === "signin" ? <LogIn size={16} /> : mode === "register" ? <UserPlus size={16} /> : <LockKeyhole size={16} />}
                sx={{ minHeight: 44 }}
            >
                {busy ? "Please wait…" : mode === "signin" ? "Sign in" : mode === "register" ? "Create account" : "Unlock vault"}
            </Button>
            {mode === "unlock" ? (
                <Button type="button" variant="text" size="small" onClick={onSignOut} sx={{ alignSelf: "center" }}>
                    Use a different account
                </Button>
            ) : (
                <Button
                    type="button"
                    variant="text"
                    size="small"
                    onClick={() => onModeChange(mode === "signin" ? "register" : "signin")}
                    sx={{ alignSelf: "center" }}
                >
                    {mode === "signin" ? "New here? Create an account" : "Already have an account? Sign in"}
                </Button>
            )}
            <Stack
                direction="row"
                spacing={1}
                sx={{
                    pt: 1.75,
                    borderTop: `1px solid ${paperTokens.rule}`,
                    color: "text.secondary",
                    alignItems: "center",
                    justifyContent: "center",
                }}
            >
                <LockKeyhole size={14} />
                <Typography variant="caption" color="text.secondary" sx={{ textAlign: "center" }}>
                    Your vault is encrypted in this browser before it is sent to the server.
                </Typography>
            </Stack>
        </Paper>
    );
}
