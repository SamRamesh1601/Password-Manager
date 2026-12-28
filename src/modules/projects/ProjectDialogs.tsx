import { useEffect, useId, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { VaultSummary } from "../../types";
import { dangerAlert, iconButton, inputClass, labelClass, outlineButton, primaryButton } from "../../ui";

function Modal({ titleId, onClose, children }: { titleId: string; onClose: () => void; children: React.ReactNode }) {
    useEffect(() => {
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
    }, [onClose]);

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
                aria-labelledby={titleId}
                className="max-h-[calc(100vh-40px)] w-full max-w-[480px] overflow-auto rounded-2xl border border-paper-rule bg-paper-sheet p-5 shadow-dialog sm:p-7"
            >
                {children}
            </div>
        </div>,
        document.body
    );
}

function Header({ id, title, subtitle, onClose }: { id: string; title: string; subtitle: string; onClose: () => void }) {
    return (
        <div className="flex items-start justify-between gap-4">
            <div>
                <h2 id={id} className="text-2xl leading-snug font-bold tracking-tight text-paper-ink">
                    {title}
                </h2>
                <p className="mt-1 text-[15px] leading-normal text-paper-ink-soft">{subtitle}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className={`${iconButton} -mt-1.5 -mr-1.5`}>
                <X size={21} aria-hidden="true" />
            </button>
        </div>
    );
}

type FormProps = {
    /** null = create; a project = rename/describe. */
    project: VaultSummary | null;
    busy: boolean;
    error: string;
    onClose: () => void;
    onSubmit: (value: { name: string; description: string }) => void;
};

export function ProjectFormDialog({ project, busy, error, onClose, onSubmit }: FormProps) {
    const id = useId();
    const [name, setName] = useState(project?.name ?? "");
    const [description, setDescription] = useState(project?.description ?? "");

    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (!name.trim() || busy) return;
        onSubmit({ name: name.trim(), description: description.trim() });
    };

    return (
        <Modal titleId={`${id}-h`} onClose={onClose}>
            <form onSubmit={submit}>
                <Header
                    id={`${id}-h`}
                    title={project ? "Project settings" : "New project"}
                    subtitle="Names and descriptions are visible to project members and the server. Do not put secrets in them."
                    onClose={onClose}
                />
                <div className="mt-6 flex flex-col gap-4">
                    <div>
                        <label htmlFor={`${id}-name`} className={labelClass}>
                            Project name <span className="text-paper-danger" aria-hidden="true">*</span>
                        </label>
                        <input
                            id={`${id}-name`}
                            value={name}
                            maxLength={100}
                            required
                            autoFocus
                            onChange={(event) => setName(event.target.value)}
                            className={inputClass}
                        />
                    </div>
                    <div>
                        <label htmlFor={`${id}-desc`} className={labelClass}>
                            Description <span className="font-normal text-paper-ink-faint">(optional)</span>
                        </label>
                        <textarea
                            id={`${id}-desc`}
                            value={description}
                            maxLength={500}
                            rows={3}
                            onChange={(event) => setDescription(event.target.value)}
                            className={`${inputClass} resize-y`}
                        />
                    </div>
                    {error && (
                        <p role="alert" className={dangerAlert}>
                            {error}
                        </p>
                    )}
                </div>
                <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                    <button type="button" onClick={onClose} className={outlineButton}>
                        Cancel
                    </button>
                    <button type="submit" disabled={busy || !name.trim()} className={primaryButton}>
                        {busy ? "Saving…" : project ? "Save changes" : "Create project"}
                    </button>
                </div>
            </form>
        </Modal>
    );
}

type DeleteProps = { project: VaultSummary; busy: boolean; error: string; onClose: () => void; onConfirm: (name: string) => void };

export function DeleteProjectDialog({ project, busy, error, onClose, onConfirm }: DeleteProps) {
    const id = useId();
    const [typed, setTyped] = useState("");
    const matches = typed === project.name;

    const submit = (event: FormEvent) => {
        event.preventDefault();
        if (matches && !busy) onConfirm(typed);
    };

    return (
        <Modal titleId={`${id}-h`} onClose={onClose}>
            <form onSubmit={submit}>
                <Header
                    id={`${id}-h`}
                    title="Delete project"
                    subtitle={`This removes "${project.name}" for you and every member. Members lose access immediately.`}
                    onClose={onClose}
                />
                <div className="mt-6">
                    <label htmlFor={`${id}-confirm`} className={labelClass}>
                        Type the project name to confirm
                    </label>
                    <input id={`${id}-confirm`} value={typed} autoFocus autoComplete="off" onChange={(event) => setTyped(event.target.value)} className={inputClass} />
                    {error && (
                        <p role="alert" className={`${dangerAlert} mt-4`}>
                            {error}
                        </p>
                    )}
                </div>
                <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                    <button type="button" onClick={onClose} className={outlineButton}>
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={!matches || busy}
                        className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[10px] bg-paper-danger px-4 py-2.5 text-[15px] font-semibold text-white transition hover:opacity-90 focus-visible:ring-[3px] focus-visible:ring-paper-danger/25 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {busy ? "Deleting…" : "Delete project"}
                    </button>
                </div>
            </form>
        </Modal>
    );
}
