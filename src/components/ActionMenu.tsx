import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Pencil, Trash2 } from "lucide-react";

type Props = {
    anchorEl: HTMLElement;
    title: string;
    onEdit: () => void;
    onCopyUsername: () => void;
    onDelete: () => void;
    onClose: () => void;
};

const itemClass =
    "flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[15px] leading-5 text-paper-ink transition hover:bg-paper-sheet-hover focus-visible:bg-paper-sheet-hover focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none";

/**
 * Row action popup rendered in a portal at the document root and positioned
 * against the trigger's viewport rect, so it floats above the table/card and
 * is never clipped by a cell or scroll container.
 */
export default function ActionMenu({ anchorEl, title, onEdit, onCopyUsername, onDelete, onClose }: Props) {
    const menuRef = useRef<HTMLDivElement>(null);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

    useLayoutEffect(() => {
        const updatePosition = () => {
            const trigger = anchorEl.getBoundingClientRect();
            const menu = menuRef.current;
            const menuWidth = menu?.offsetWidth ?? 210;
            const menuHeight = menu?.offsetHeight ?? 150;
            const margin = 8;

            const left = Math.min(
                Math.max(trigger.right - menuWidth, margin),
                Math.max(margin, window.innerWidth - menuWidth - margin)
            );
            let top = trigger.bottom + 8;
            if (top + menuHeight > window.innerHeight - margin) {
                const above = trigger.top - menuHeight - 8;
                top = above >= margin ? above : Math.max(margin, window.innerHeight - menuHeight - margin);
            }
            setPosition((current) => (current && current.top === top && current.left === left ? current : { top, left }));
        };

        updatePosition();
        window.addEventListener("resize", updatePosition);
        window.addEventListener("scroll", updatePosition, true);
        return () => {
            window.removeEventListener("resize", updatePosition);
            window.removeEventListener("scroll", updatePosition, true);
        };
    }, [anchorEl]);

    useEffect(() => {
        const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const getItems = () => Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
        getItems()[0]?.focus();

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                onCloseRef.current();
                return;
            }
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const items = getItems();
            if (!items.length) return;
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            const nextIndex =
                event.key === "ArrowDown"
                    ? (index + 1 + items.length) % items.length
                    : (index - 1 + items.length) % items.length;
            items[nextIndex]?.focus();
        };

        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("keydown", onKeyDown);
            previouslyFocused?.focus();
        };
    }, []);

    return createPortal(
        <>
            <div className="fixed inset-0 z-40" aria-hidden="true" onMouseDown={() => onCloseRef.current()} />
            <div
                ref={menuRef}
                role="menu"
                aria-label={`Actions for ${title}`}
                data-action-menu
                style={{
                    top: position?.top ?? 0,
                    left: position?.left ?? 0,
                    visibility: position ? "visible" : "hidden",
                }}
                className="fixed z-50 min-w-[210px] rounded-xl border border-paper-rule bg-paper-sheet p-2 shadow-menu"
            >
                <button type="button" role="menuitem" className={itemClass} onClick={onEdit}>
                    <Pencil size={17} aria-hidden="true" />
                    <span>Edit</span>
                </button>
                <button type="button" role="menuitem" className={itemClass} onClick={onCopyUsername}>
                    <Copy size={17} aria-hidden="true" />
                    <span>Copy username</span>
                </button>
                <button
                    type="button"
                    role="menuitem"
                    className={`${itemClass} text-paper-danger hover:bg-[#fbeeec] focus-visible:bg-[#fbeeec]`}
                    onClick={onDelete}
                >
                    <Trash2 size={17} aria-hidden="true" />
                    <span>Delete</span>
                </button>
            </div>
        </>,
        document.body
    );
}
