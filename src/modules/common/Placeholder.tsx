import type { ReactNode } from "react";

type Props = { title: string; description: string; children?: ReactNode };

/** Honest empty state for sections whose feature is not built yet. */
export default function Placeholder({ title, description, children }: Props) {
    return (
        <div>
            <h1 className="mb-1.5 text-[26px] leading-tight font-bold tracking-tight text-paper-ink sm:text-[30px]">{title}</h1>
            <p className="text-[15px] text-paper-ink-soft">{description}</p>
            {children}
        </div>
    );
}
