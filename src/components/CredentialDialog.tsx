import { useEffect, useId, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff, X } from "lucide-react";
import type { Credential } from "../types";
import { iconButton, inputClass, labelClass, outlineButton, primaryButton } from "../ui";

type Props = {
    open: boolean;
    initial?: Credential | null;
    onClose: () => void;
    onSave: (value: Omit<Credential, "id" | "createdAt" | "updatedAt">) => void;
};

export default function CredentialDialog({ open, initial, onClose, onSave }: Props) {
    const id = useId();
    const [form, setForm] = useState({
        title: "",
        username: "",
        password: "",
        ipAddress: "",
        notes: "",
    });
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        if (open)
            setForm(
                initial
                    ? {
                          title: initial.title,
                          username: initial.username,
                          password: initial.password,
                          ipAddress: initial.ipAddress,
                          notes: initial.notes,
                      }
                    : { title: "", username: "", password: "", ipAddress: "", notes: "" }
            );
        setVisible(false);
    }, [open, initial]);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") onClose();
        };
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.body.style.overflow = previousOverflow;
            document.removeEventListener("keydown", onKeyDown);
        };
    }, [open, onClose]);

    if (!open) return null;

    const update = (key: keyof typeof form, value: string) => setForm((old) => ({ ...old, [key]: value }));
    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (!form.title.trim()) return;
        onSave(form);
    };

    return createPortal(
        <div
            className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-paper-ink/40 p-4 backdrop-blur-[3px] sm:p-5"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby={`${id}-heading`}
                className="max-h-[calc(100vh-40px)] w-full max-w-[540px] overflow-auto rounded-2xl border border-paper-rule bg-paper-sheet p-5 shadow-dialog sm:p-7"
            >
                <form onSubmit={submit}>
                    <div className="flex items-start justify-between gap-4">
                        <div>
                            <h2 id={`${id}-heading`} className="text-2xl leading-snug font-bold tracking-tight text-paper-ink">
                                {initial ? "Edit credential" : "Add credential"}
                            </h2>
                            <p className="mt-1 text-[15px] leading-normal text-paper-ink-soft">Store the login details in your encrypted vault.</p>
                        </div>
                        <button type="button" onClick={onClose} aria-label="Close" className={`${iconButton} -mt-1.5 -mr-1.5`}>
                            <X size={21} aria-hidden="true" />
                        </button>
                    </div>

                    <div className="mt-6 flex flex-col gap-4">
                        <div>
                            <div className="mb-1.5 flex items-center gap-1">
                                <label htmlFor={`${id}-title`} className="block text-[15px] font-medium text-paper-ink">
                                    Title
                                </label>
                                <span className="text-paper-danger" aria-hidden="true">*</span>
                            </div>
                            <input
                                id={`${id}-title`}
                                value={form.title}
                                onChange={(event) => update("title", event.target.value)}
                                placeholder="e.g. Production Server"
                                required
                                autoFocus
                                maxLength={100}
                                className={inputClass}
                            />
                        </div>

                        <div>
                            <label htmlFor={`${id}-username`} className={labelClass}>
                                Username
                            </label>
                            <input
                                id={`${id}-username`}
                                value={form.username}
                                onChange={(event) => update("username", event.target.value)}
                                placeholder="Enter username"
                                autoComplete="off"
                                className={inputClass}
                            />
                        </div>

                        <div>
                            <label htmlFor={`${id}-password`} className={labelClass}>
                                Password
                            </label>
                            <div className="relative">
                                <input
                                    id={`${id}-password`}
                                    type={visible ? "text" : "password"}
                                    value={form.password}
                                    onChange={(event) => update("password", event.target.value)}
                                    placeholder="Enter password"
                                    autoComplete="new-password"
                                    className={`${inputClass} pr-12`}
                                />
                                <button
                                    type="button"
                                    onClick={() => setVisible((current) => !current)}
                                    aria-label={visible ? "Hide password" : "Show password"}
                                    className="absolute top-1/2 right-1 inline-grid h-9 w-9 -translate-y-1/2 cursor-pointer place-items-center rounded-lg text-paper-ink-soft transition hover:bg-paper-sheet-hover hover:text-paper-ink focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none"
                                >
                                    {visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                                </button>
                            </div>
                        </div>

                        <div>
                            <label htmlFor={`${id}-ip`} className={labelClass}>
                                IP address
                            </label>
                            <input
                                id={`${id}-ip`}
                                value={form.ipAddress}
                                onChange={(event) => update("ipAddress", event.target.value)}
                                placeholder="e.g. 192.168.1.10"
                                className={inputClass}
                            />
                        </div>

                        <div>
                            <label htmlFor={`${id}-notes`} className={labelClass}>
                                Notes
                            </label>
                            <textarea
                                id={`${id}-notes`}
                                value={form.notes}
                                onChange={(event) => update("notes", event.target.value)}
                                placeholder="Additional information..."
                                rows={3}
                                className={`${inputClass} resize-y`}
                            />
                        </div>
                    </div>

                    <div className="mt-6 flex justify-end gap-2.5">
                        <button type="button" onClick={onClose} className={outlineButton}>
                            Cancel
                        </button>
                        <button type="submit" className={primaryButton}>
                            {initial ? "Save changes" : "Save credential"}
                        </button>
                    </div>
                </form>
            </div>
        </div>,
        document.body
    );
}
