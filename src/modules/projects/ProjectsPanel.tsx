import { FolderKanban, Pencil, Plus, Trash2, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ApiError, api, isUnauthorized } from "../../services/api";
import type { VaultRelation, VaultSummary } from "../../types";
import { dangerAlert, iconButton, outlineButton, primaryButton } from "../../ui";
import { DeleteProjectDialog, ProjectFormDialog } from "./ProjectDialogs";

type Props = {
    /** "owned" = My Projects (create/rename/delete); "shared" = Shared With Me (read-only list). */
    relation: Extract<VaultRelation, "owned" | "shared">;
    onUnauthorized: () => void;
};

const ROLE_LABEL: Record<string, string> = { owner: "Owner", editor: "Editor", viewer: "Viewer" };

function RoleBadge({ role }: { role: string }) {
    return (
        <span className="inline-flex items-center rounded-full border border-paper-rule bg-paper-sheet-muted px-2.5 py-0.5 text-[12px] font-semibold text-paper-ink-soft">
            {ROLE_LABEL[role] ?? role}
        </span>
    );
}

export default function ProjectsPanel({ relation, onUnauthorized }: Props) {
    const owned = relation === "owned";
    const [projects, setProjects] = useState<VaultSummary[] | null>(null);
    const [loadError, setLoadError] = useState("");
    const [formOpen, setFormOpen] = useState(false);
    const [editing, setEditing] = useState<VaultSummary | null>(null);
    const [deleting, setDeleting] = useState<VaultSummary | null>(null);
    const [busy, setBusy] = useState(false);
    const [dialogError, setDialogError] = useState("");

    const handleError = useCallback(
        (error: unknown, fallback: string): string => {
            if (isUnauthorized(error)) {
                onUnauthorized();
                return "";
            }
            return error instanceof ApiError ? error.message : fallback;
        },
        [onUnauthorized]
    );

    const load = useCallback(async () => {
        setLoadError("");
        try {
            const { vaults } = await api.listVaults(relation);
            setProjects(vaults);
        } catch (error) {
            setProjects([]);
            setLoadError(handleError(error, "Unable to load projects."));
        }
    }, [relation, handleError]);

    useEffect(() => {
        setProjects(null);
        void load();
    }, [load]);

    const closeDialogs = () => {
        setFormOpen(false);
        setEditing(null);
        setDeleting(null);
        setDialogError("");
    };

    const save = async (value: { name: string; description: string }) => {
        setBusy(true);
        setDialogError("");
        try {
            if (editing) {
                await api.updateProject(editing.id, { baseRowVersion: editing.rowVersion, name: value.name, description: value.description || null });
            } else {
                await api.createProject({ name: value.name, description: value.description || null });
            }
            closeDialogs();
            await load();
        } catch (error) {
            if (error instanceof ApiError && error.code === "VERSION_CONFLICT") {
                setDialogError(error.message);
                await load();
            } else {
                setDialogError(handleError(error, "Unable to save the project."));
            }
        } finally {
            setBusy(false);
        }
    };

    const remove = async (confirmName: string) => {
        if (!deleting) return;
        setBusy(true);
        setDialogError("");
        try {
            await api.deleteProject(deleting.id, confirmName);
            closeDialogs();
            await load();
        } catch (error) {
            setDialogError(handleError(error, "Unable to delete the project."));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <div className="mb-6 flex flex-col items-start justify-between gap-4 sm:mb-8 sm:flex-row sm:items-center">
                <div className="min-w-0">
                    <h1 className="mb-1.5 text-[26px] leading-tight font-bold tracking-tight text-paper-ink sm:text-[30px]">
                        {owned ? "My Projects" : "Shared With Me"}
                    </h1>
                    <p className="text-[15px] text-paper-ink-soft">
                        {owned ? "Independent credential collections that you own." : "Projects other people have shared with you."}
                    </p>
                </div>
                {owned && (
                    <button type="button" onClick={() => setFormOpen(true)} className={`${primaryButton} shrink-0`}>
                        <Plus size={19} aria-hidden="true" />
                        New project
                    </button>
                )}
            </div>

            {loadError && (
                <p role="alert" className={`${dangerAlert} mb-4`}>
                    {loadError}
                    <button type="button" onClick={() => void load()} className={`${outlineButton} min-h-[36px] py-1`}>
                        Retry
                    </button>
                </p>
            )}

            {projects === null ? (
                <p role="status" className="py-12 text-center text-paper-ink-soft">
                    Loading projects…
                </p>
            ) : projects.length === 0 && !loadError ? (
                <div className="grid place-items-center rounded-2xl border border-dashed border-paper-rule-strong bg-paper-sheet px-6 py-14 text-center">
                    <FolderKanban size={34} aria-hidden="true" className="mb-3 text-paper-ink-faint" />
                    <h2 className="text-lg font-semibold text-paper-ink">{owned ? "No projects yet" : "Nothing shared with you yet"}</h2>
                    <p className="mt-1 max-w-[420px] text-[15px] text-paper-ink-soft">
                        {owned
                            ? "Create a project to keep a set of credentials together. Sharing and storing credentials in projects arrive in the next releases."
                            : "When someone invites you to a project and you accept, it will appear here."}
                    </p>
                </div>
            ) : (
                <ul className="grid gap-3 sm:grid-cols-2">
                    {projects.map((project) => (
                        <li key={project.id} className="flex flex-col gap-3 rounded-2xl border border-paper-rule bg-paper-sheet p-5">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <h2 className="truncate text-[17px] font-semibold text-paper-ink" title={project.name}>
                                        {project.name}
                                    </h2>
                                    {project.description && <p className="mt-1 line-clamp-2 text-[14px] text-paper-ink-soft">{project.description}</p>}
                                </div>
                                <RoleBadge role={project.role} />
                            </div>
                            <div className="mt-auto flex items-center justify-between gap-2">
                                <p className="flex items-center gap-1.5 text-[13px] text-paper-ink-faint">
                                    <Users size={15} aria-hidden="true" />
                                    {project.memberCount} {project.memberCount === 1 ? "member" : "members"} · {project.credentialCount}{" "}
                                    {project.credentialCount === 1 ? "credential" : "credentials"}
                                </p>
                                {owned && (
                                    <div className="flex">
                                        <button type="button" aria-label={`Edit ${project.name}`} title="Edit" onClick={() => setEditing(project)} className={iconButton}>
                                            <Pencil size={18} aria-hidden="true" />
                                        </button>
                                        <button type="button" aria-label={`Delete ${project.name}`} title="Delete" onClick={() => setDeleting(project)} className={iconButton}>
                                            <Trash2 size={18} aria-hidden="true" />
                                        </button>
                                    </div>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            {(formOpen || editing) && (
                <ProjectFormDialog project={editing} busy={busy} error={dialogError} onClose={closeDialogs} onSubmit={(value) => void save(value)} />
            )}
            {deleting && <DeleteProjectDialog project={deleting} busy={busy} error={dialogError} onClose={closeDialogs} onConfirm={(name) => void remove(name)} />}
        </div>
    );
}
