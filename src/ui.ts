/**
 * Shared Tailwind class recipes for the Paper theme. Keeping them in one place
 * makes buttons, inputs, and alerts consistent across screens.
 */
export const primaryButton =
    "inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-2 rounded-[10px] bg-paper-accent px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-white shadow-[0_1px_2px_rgba(36,33,28,0.14)] transition hover:bg-paper-accent-dark hover:shadow-[0_2px_6px_rgba(36,33,28,0.18)] focus-visible:ring-[3px] focus-visible:ring-paper-accent/25 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60";

export const outlineButton =
    "inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-paper-rule-strong bg-paper-sheet px-3.5 py-2 text-sm font-semibold whitespace-nowrap text-paper-ink-soft transition hover:border-paper-ink-faint hover:bg-paper-sheet-muted focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60";

export const ghostButton =
    "inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-2 rounded-[10px] px-2.5 py-2 text-sm font-semibold whitespace-nowrap text-paper-ink-soft transition hover:bg-paper-sheet-hover hover:text-paper-ink focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60";

export const inputClass =
    "w-full rounded-[10px] border border-paper-rule-strong bg-paper-sheet px-3 py-2 text-sm text-paper-ink placeholder:text-paper-ink-faint transition outline-none focus:border-paper-accent focus:ring-[3px] focus:ring-paper-accent/15";

export const labelClass = "mb-1.5 block text-sm font-medium text-paper-ink";

export const iconButton =
    "inline-grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-paper-ink-soft transition hover:bg-paper-sheet-hover hover:text-paper-ink focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none";

export const iconButtonSmall =
    "inline-grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-lg text-paper-ink-soft transition hover:bg-paper-sheet-hover hover:text-paper-ink focus-visible:ring-[3px] focus-visible:ring-paper-accent/20 focus-visible:outline-none";

export const infoAlert =
    "flex items-start justify-between gap-3 rounded-[10px] border border-paper-accent/20 bg-paper-accent-soft px-3 py-2.5 text-xs font-medium text-paper-accent-dark";

export const dangerAlert =
    "flex items-start justify-between gap-3 rounded-[10px] border border-paper-danger/20 bg-[#fbecea] px-3 py-2.5 text-xs font-medium text-paper-danger";
