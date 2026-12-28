import { Activity, FolderKanban, KeyRound, Mail, Settings, Users, type LucideIcon } from "lucide-react";

export type AppView = "personal" | "projects" | "shared" | "invitations" | "activity" | "settings";

const ITEMS: Array<{ view: AppView; label: string; icon: LucideIcon }> = [
    { view: "personal", label: "Personal Vault", icon: KeyRound },
    { view: "projects", label: "My Projects", icon: FolderKanban },
    { view: "shared", label: "Shared With Me", icon: Users },
    { view: "invitations", label: "Invitations", icon: Mail },
    { view: "activity", label: "Activity", icon: Activity },
    { view: "settings", label: "Settings", icon: Settings },
];

type Props = {
    current: AppView;
    onChange: (view: AppView) => void;
};

/** Primary navigation. A real <nav> with links-as-buttons: tab-focusable, aria-current marks the active view, scrolls on small screens. */
export default function AppNav({ current, onChange }: Props) {
    return (
        <nav aria-label="Main" className="border-b border-paper-rule bg-paper-sheet">
            <ul className="mx-auto flex w-full max-w-[1160px] gap-1 overflow-x-auto px-2 sm:px-6">
                {ITEMS.map(({ view, label, icon: Icon }) => {
                    const active = view === current;
                    return (
                        <li key={view} className="shrink-0">
                            <button
                                type="button"
                                aria-current={active ? "page" : undefined}
                                onClick={() => onChange(view)}
                                className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 border-b-2 px-3 text-[14px] font-semibold whitespace-nowrap transition focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none ${
                                    active
                                        ? "border-paper-accent text-paper-accent-dark"
                                        : "border-transparent text-paper-ink-soft hover:text-paper-ink"
                                }`}
                            >
                                <Icon size={17} aria-hidden="true" />
                                {label}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}
