import { useEffect, useId, useState } from "react";
import { Eye, EyeOff, LockKeyhole, LogIn, ShieldCheck, UserPlus } from "lucide-react";
import { MASTER_PASSWORD_MIN_LENGTH } from "../services/authCrypto";
import { dangerAlert, infoAlert, inputClass, primaryButton } from "../ui";

export type AuthMode = "signin" | "register";

export type AuthSubmit = {
    mode: AuthMode;
    email: string;
    password: string;
    confirmPassword: string;
};

type Props = {
    mode: AuthMode;
    busy: boolean;
    error: string;
    notice: string;
    onSubmit: (values: AuthSubmit) => void;
    onModeChange: (mode: AuthMode) => void;
};

export default function AuthScreen({ mode, busy, error, notice, onSubmit, onModeChange }: Props) {
    const id = useId();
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
        onSubmit({ mode, email, password, confirmPassword });
    };

    const heading = mode === "signin" ? "Sign in to your vault" : "Create your account";
    const description =
        mode === "signin"
            ? "Enter your account email and master password to decrypt your synced vault."
            : "Create an account to sync your encrypted vault across devices. Your master password never leaves this browser.";

    return (
        <form
            onSubmit={submit}
            noValidate={false}
            className="flex w-full max-w-[440px] flex-col gap-5 rounded-2xl border border-paper-rule bg-paper-sheet p-6 shadow-auth sm:p-9"
        >
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-xl bg-paper-accent-soft text-paper-accent">
                <ShieldCheck size={28} aria-hidden="true" />
            </div>
            <div className="text-center">
                <h1 className="mb-2 text-2xl leading-tight font-bold tracking-tight text-paper-ink">{heading}</h1>
                <p className="text-[15px] leading-relaxed text-paper-ink-soft">{description}</p>
            </div>

            {notice && !error && (
                <div role="status" className={infoAlert}>
                    <span>{notice}</span>
                </div>
            )}

            <div>
                <div className="mb-1.5 flex items-center gap-1">
                    <label htmlFor={`${id}-email`} className="block text-[15px] font-medium text-paper-ink">
                        Email
                    </label>
                    <span className="text-paper-danger" aria-hidden="true">*</span>
                </div>
                <input
                    id={`${id}-email`}
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoFocus={mode === "signin"}
                    autoComplete="email"
                    required
                    maxLength={254}
                    placeholder="you@example.com"
                    className={inputClass}
                />
            </div>

            <div>
                <div className="mb-1.5 flex items-center gap-1">
                    <label htmlFor={`${id}-password`} className="block text-[15px] font-medium text-paper-ink">
                        Master password
                    </label>
                    <span className="text-paper-danger" aria-hidden="true">*</span>
                </div>
                <div className="relative">
                    <input
                        id={`${id}-password`}
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        autoComplete={mode === "signin" ? "current-password" : "new-password"}
                        required
                        placeholder={mode === "register" ? `At least ${MASTER_PASSWORD_MIN_LENGTH} characters` : "Enter master password"}
                        className={`${inputClass} pr-12`}
                    />
                    <button
                        type="button"
                        onClick={() => setShowPassword((visible) => !visible)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        className="absolute top-1/2 right-1 inline-grid h-9 w-9 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-paper-ink-soft transition hover:bg-paper-sheet-hover hover:text-paper-ink focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none"
                    >
                        {showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                    </button>
                </div>
            </div>

            {mode === "register" && (
                <>
                    <div>
                        <div className="mb-1.5 flex items-center gap-1">
                            <label htmlFor={`${id}-confirm`} className="block text-[15px] font-medium text-paper-ink">
                                Confirm master password
                            </label>
                            <span className="text-paper-danger" aria-hidden="true">*</span>
                        </div>
                        <input
                            id={`${id}-confirm`}
                            type="password"
                            value={confirmPassword}
                            onChange={(event) => setConfirmPassword(event.target.value)}
                            autoComplete="new-password"
                            required
                            placeholder="Re-enter master password"
                            className={inputClass}
                        />
                    </div>
                    <p className="-mt-2.5 text-[13px] leading-relaxed text-paper-ink-soft">
                        Use at least {MASTER_PASSWORD_MIN_LENGTH} characters. The master password encrypts your vault and cannot be recovered if you forget it.
                    </p>
                </>
            )}

            {error && (
                <div role="alert" className={dangerAlert}>
                    <span>{error}</span>
                </div>
            )}

            <button type="submit" disabled={busy} className={`${primaryButton} min-h-[48px] w-full`}>
                {mode === "signin" ? <LogIn size={18} aria-hidden="true" /> : <UserPlus size={18} aria-hidden="true" />}
                {busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}
            </button>

            <button
                type="button"
                onClick={() => onModeChange(mode === "signin" ? "register" : "signin")}
                className="inline-flex min-h-[40px] cursor-pointer items-center justify-center self-center rounded-lg px-3 py-2 text-sm font-semibold text-paper-accent transition hover:text-paper-accent-dark hover:underline focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none"
            >
                {mode === "signin" ? "New here? Create an account" : "Already have an account? Sign in"}
            </button>

            <div className="flex items-center justify-center gap-2 border-t border-paper-rule pt-4 text-paper-ink-soft">
                <LockKeyhole size={16} aria-hidden="true" className="shrink-0" />
                <p className="text-center text-[13px] leading-normal">Your vault is encrypted in this browser before it is sent to the server.</p>
            </div>
        </form>
    );
}
