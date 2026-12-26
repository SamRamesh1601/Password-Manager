import { useEffect, useState } from "react";
import { Eye, EyeOff, X } from "lucide-react";
import type { Credential } from "../types";

type Props = {
    open: boolean;
    initial?: Credential | null;
    onClose: () => void;
    onSave: (value: Omit<Credential, "id" | "createdAt" | "updatedAt">) => void;
};

export default function CredentialDialog({ open, initial, onClose, onSave }: Props) {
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
    if (!open) return null;
    const update = (key: keyof typeof form, value: string) => setForm((old) => ({ ...old, [key]: value }));
    const submit = (event: React.FormEvent) => {
        event.preventDefault();
        if (!form.title.trim()) return;
        onSave(form);
    };
    return (
        <div
            className="modal-backdrop"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <form className="dialog" onSubmit={submit}>
                <div className="dialog-heading">
                    <div>
                        <h2>{initial ? "Edit credential" : "Add credential"}</h2>
                        <p>Store the login details in your encrypted vault.</p>
                    </div>
                    <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
                        <X size={19} />
                    </button>
                </div>
                <label>
                    <span>
                        Title<span className="required">*</span>
                    </span>{" "}
                    <input
                        autoFocus
                        value={form.title}
                        onChange={(e) => update("title", e.target.value)}
                        placeholder="e.g. Production Server"
                        required
                        maxLength={100}
                    />
                </label>
                <label>
                    Username
                    <input
                        value={form.username}
                        onChange={(e) => update("username", e.target.value)}
                        placeholder="Enter username"
                        autoComplete="off"
                    />
                </label>
                <label>
                    Password
                    <div className="password-input">
                        <input
                            type={visible ? "text" : "password"}
                            value={form.password}
                            onChange={(e) => update("password", e.target.value)}
                            placeholder="Enter password"
                            autoComplete="new-password"
                        />
                        <button
                            type="button"
                            className="icon-button"
                            onClick={() => setVisible(!visible)}
                            aria-label={visible ? "Hide password" : "Show password"}
                        >
                            {visible ? <EyeOff size={17} /> : <Eye size={17} />}
                        </button>
                    </div>
                </label>
                <label>
                    IP address
                    <input value={form.ipAddress} onChange={(e) => update("ipAddress", e.target.value)} placeholder="e.g. 192.168.1.10" />
                </label>
                <label>
                    Notes
                    <textarea value={form.notes} onChange={(e) => update("notes", e.target.value)} placeholder="Additional information..." rows={3} />
                </label>
                <div className="dialog-actions">
                    <button type="button" className="button button-secondary" onClick={onClose}>
                        Cancel
                    </button>
                    <button className="button button-primary" type="submit">
                        {initial ? "Save changes" : "Save credential"}
                    </button>
                </div>
            </form>
        </div>
    );
}
