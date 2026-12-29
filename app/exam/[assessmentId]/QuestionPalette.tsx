"use client";

import { useEffect, useRef } from "react";
import { ExamQuestion } from "@/app/lib/types";
import { LayoutGrid, Send, X } from "lucide-react";

export type QuestionStatus = "not-visited" | "not-answered" | "answered" | "marked" | "answered-marked";

/** Palette tile colours, one per status (the legend and status strip use the same colours). */
export const STATUS_TILE: Record<QuestionStatus, string> = {
    "not-visited": "bg-gray-100 text-gray-500 border border-gray-200",
    "not-answered": "bg-red-100 text-red-600 border border-red-200",
    "answered": "bg-emerald-500 text-white border border-emerald-500",
    "marked": "bg-amber-500 text-white border border-amber-500",
    "answered-marked": "bg-emerald-500 text-white border-4 border-amber-400",
};

/** Legend order and labels, like a standard exam portal. Swatches are the tile colours at swatch size. */
export const STATUS_META: { key: QuestionStatus; label: string; swatch: string }[] = [
    { key: "answered", label: "Answered", swatch: "bg-emerald-500 text-white border border-emerald-500" },
    { key: "not-answered", label: "Not answered", swatch: "bg-red-100 text-red-600 border border-red-200" },
    { key: "not-visited", label: "Not visited", swatch: "bg-gray-100 text-gray-600 border border-gray-200" },
    { key: "marked", label: "Marked for review", swatch: "bg-amber-500 text-white border border-amber-500" },
    { key: "answered-marked", label: "Answered & marked", swatch: "bg-emerald-500 text-white border-2 border-amber-400" },
];

export type StatusCounts = Record<QuestionStatus, number>;

/** A question with no status yet is not visited, except the one on screen, which counts as visited. */
export function effectiveStatus(
    statuses: Record<number, QuestionStatus>,
    questionId: number,
    isCurrent: boolean
): QuestionStatus {
    const s = statuses[questionId];
    if (s && s !== "not-visited") return s;
    return isCurrent ? "not-answered" : "not-visited";
}

export function countStatuses(
    questions: ExamQuestion[],
    statuses: Record<number, QuestionStatus>,
    currentIdx: number
): StatusCounts {
    const counts: StatusCounts = { "not-visited": 0, "not-answered": 0, "answered": 0, "marked": 0, "answered-marked": 0 };
    questions.forEach((q, idx) => { counts[effectiveStatus(statuses, q.id, idx === currentIdx)] += 1; });
    return counts;
}

/** Compact always-visible strip: a swatch holding the count, plus the label. Wraps on narrow phones. */
export function StatusStrip({ counts }: { counts: StatusCounts }) {
    return (
        <ul aria-label="Question status summary" className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {STATUS_META.map(m => (
                <li key={m.key} className="flex items-center gap-1.5">
                    <span
                        aria-hidden="true"
                        className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-xs font-black tabular-nums ${m.swatch}`}
                    >
                        {counts[m.key]}
                    </span>
                    <span className="text-xs font-bold text-gray-600 whitespace-nowrap">
                        <span className="sr-only">{counts[m.key]} </span>{m.label}
                    </span>
                </li>
            ))}
        </ul>
    );
}

/** Legend with counts; `showCurrent` adds the "Current question" swatch used by the palette. */
export function PaletteLegend({ counts, showCurrent = true, columns = 1 }: { counts: StatusCounts; showCurrent?: boolean; columns?: 1 | 2 }) {
    return (
        <ul aria-label="Legend" className={`grid gap-2 ${columns === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
            {STATUS_META.map(m => (
                <li key={m.key} className="flex items-center gap-2 min-w-0">
                    <span
                        aria-hidden="true"
                        className={`inline-flex h-7 min-w-7 flex-shrink-0 items-center justify-center rounded-lg px-1 text-xs font-black tabular-nums ${m.swatch}`}
                    >
                        {counts[m.key]}
                    </span>
                    <span className="text-xs font-semibold text-gray-700">
                        <span className="sr-only">{counts[m.key]} </span>{m.label}
                    </span>
                </li>
            ))}
            {showCurrent && (
                <li className="flex items-center gap-2 min-w-0">
                    <span aria-hidden="true" className="h-7 w-7 flex-shrink-0 rounded-lg bg-indigo-600 ring-2 ring-offset-1 ring-indigo-600" />
                    <span className="text-xs font-semibold text-gray-700">Current question</span>
                </li>
            )}
        </ul>
    );
}

interface PaletteGridProps {
    questions: ExamQuestion[];
    statuses: Record<number, QuestionStatus>;
    currentIdx: number;
    onJump: (idx: number) => void;
    /** "lg" = 44px touch targets (mobile sheet); "sm" = compact desktop sidebar. */
    size?: "sm" | "lg";
}

/** The question grid, grouped by section. Tapping a number calls onJump with the question's index. */
export function PaletteGrid({ questions, statuses, currentIdx, onJump, size = "sm" }: PaletteGridProps) {
    const sections = [...new Set(questions.map(q => q.section))];
    const indexById = new Map(questions.map((q, i) => [q.id, i]));
    const tileSize = size === "lg" ? "h-11 w-full" : "h-9 w-9";

    return (
        <div className="space-y-4">
            {sections.map(sec => {
                const list = questions.filter(q => q.section === sec);
                const answered = list.filter(q => {
                    const s = statuses[q.id];
                    return s === "answered" || s === "answered-marked";
                }).length;
                return (
                    <section key={sec} aria-label={`${sec} questions`}>
                        {sections.length > 1 && (
                            <div className="mb-2 flex items-baseline justify-between gap-2">
                                <p className="text-xs font-black uppercase tracking-wider text-gray-500 truncate">{sec}</p>
                                <p className="flex-shrink-0 text-xs font-bold text-gray-400 tabular-nums">{answered}/{list.length} answered</p>
                            </div>
                        )}
                        <div className={size === "lg" ? "grid grid-cols-6 sm:grid-cols-8 gap-2" : "flex flex-wrap gap-2"}>
                            {list.map(q => {
                                const idx = indexById.get(q.id)!;
                                const isCurrent = idx === currentIdx;
                                const st = effectiveStatus(statuses, q.id, isCurrent);
                                const label = STATUS_META.find(m => m.key === st)?.label ?? "";
                                return (
                                    <button
                                        key={q.id}
                                        type="button"
                                        onClick={() => onJump(idx)}
                                        aria-label={`Question ${idx + 1}, ${label}${isCurrent ? ", current question" : ""}`}
                                        aria-current={isCurrent ? "true" : undefined}
                                        data-current={isCurrent ? "true" : undefined}
                                        className={`${tileSize} rounded-xl text-xs font-black tabular-nums transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500
                                            ${isCurrent ? "ring-2 ring-offset-1 ring-indigo-600 bg-indigo-600 text-white" : STATUS_TILE[st]}`}
                                    >
                                        {idx + 1}
                                    </button>
                                );
                            })}
                        </div>
                    </section>
                );
            })}
        </div>
    );
}

interface QuestionPaletteSheetProps extends Omit<PaletteGridProps, "onJump" | "size"> {
    counts: StatusCounts;
    /** Returns true when the jump happened (it can be refused by the navigation cooldown). */
    onJump: (idx: number) => boolean;
    onSubmit: () => void;
    onClose: () => void;
}

/** Bottom sheet palette for phones/tablets, where the desktop sidebar is hidden. */
export function QuestionPaletteSheet({ counts, onJump, onSubmit, onClose, ...grid }: QuestionPaletteSheetProps) {
    const panelRef = useRef<HTMLDivElement | null>(null);
    const closeRef = useRef<HTMLButtonElement | null>(null);
    // The exam re-renders every second (timer), so the listener reads onClose through a ref and the
    // effect below runs only on open/close: it must not steal focus back on every tick.
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    // Focus management: focus the current question (or close) on open, trap Tab inside, Escape closes,
    // and give focus back to whatever opened the sheet when it closes.
    useEffect(() => {
        const opener = document.activeElement as HTMLElement | null;
        const current = panelRef.current?.querySelector<HTMLElement>('[data-current="true"]');
        (current ?? closeRef.current)?.focus();

        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                e.preventDefault();
                onCloseRef.current();
                return;
            }
            if (e.key !== "Tab" || !panelRef.current) return;
            const focusables = Array.from(
                panelRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')
            );
            if (focusables.length === 0) return;
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        };
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("keydown", onKey);
            if (opener && document.contains(opener)) opener.focus();
        };
    }, []);

    return (
        <div className="fixed inset-0 z-[45] flex items-end justify-center lg:hidden">
            <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="palette-sheet-title"
                className="relative flex max-h-[85vh] w-full max-w-2xl flex-col rounded-t-3xl bg-white shadow-2xl"
            >
                <div className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 pt-3 pb-2">
                    <div className="flex items-center gap-2">
                        <div className="w-9 h-9 rounded-xl bg-indigo-50 flex items-center justify-center">
                            <LayoutGrid className="w-4 h-4 text-indigo-600" />
                        </div>
                        <h2 id="palette-sheet-title" className="text-base font-black text-gray-900">Question palette</h2>
                    </div>
                    <button
                        ref={closeRef}
                        type="button"
                        onClick={onClose}
                        aria-label="Close question palette"
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 transition-all"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-5">
                    <PaletteLegend counts={counts} columns={2} />
                    <PaletteGrid
                        {...grid}
                        size="lg"
                        onJump={idx => { if (onJump(idx)) onClose(); }}
                    />
                </div>

                <div className="border-t border-gray-100 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex gap-3">
                    <button
                        type="button"
                        onClick={onClose}
                        className="flex-1 min-h-[44px] rounded-xl border border-gray-200 font-bold text-gray-600 hover:bg-gray-50 transition-all"
                    >
                        Back to question
                    </button>
                    <button
                        type="button"
                        onClick={onSubmit}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 font-black text-white hover:bg-indigo-700 transition-all shadow-sm"
                    >
                        <Send className="w-4 h-4" /> Submit
                    </button>
                </div>
            </div>
        </div>
    );
}
