"use client";

import { useState } from "react";
import { RankAnalysis, RankSectionComparison } from "@/app/lib/types";
import { Medal, RefreshCw, Users } from "lucide-react";

function num(v: unknown): number | null {
    return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Accepts only a usable rankAnalysis object; anything else (null, old backend, bad data) hides the card. */
export function normalizeRankAnalysis(raw: unknown): RankAnalysis | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const rank = num(r.rank);
    const totalAttempted = num(r.totalAttempted);
    if (rank === null || totalAttempted === null || rank < 1 || totalAttempted < 1) return null;
    const sections: RankSectionComparison[] = Array.isArray(r.sections)
        ? (r.sections as unknown[]).flatMap(s => {
            if (!s || typeof s !== "object") return [];
            const o = s as Record<string, unknown>;
            if (typeof o.section !== "string") return [];
            return [{
                section: o.section,
                total: num(o.total) ?? 0,
                yourCorrect: num(o.yourCorrect) ?? 0,
                averageCorrect: num(o.averageCorrect) ?? 0,
                topCorrect: num(o.topCorrect) ?? 0,
            }];
        })
        : [];
    return {
        rank,
        totalAttempted,
        percentile: num(r.percentile) ?? 0,
        yourScore: num(r.yourScore) ?? 0,
        totalMarks: num(r.totalMarks) ?? 0,
        topScore: num(r.topScore) ?? 0,
        averageScore: num(r.averageScore) ?? 0,
        averagePercentage: num(r.averagePercentage) ?? 0,
        sections,
    };
}

/** One decimal at most, no trailing ".0". */
function fmt(n: number): string {
    return String(Math.round(n * 10) / 10);
}

function widthPct(value: number, max: number): number {
    return max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
}

const SERIES = [
    { key: "you", label: "You", bar: "bg-indigo-600", text: "text-indigo-700" },
    { key: "avg", label: "Average", bar: "bg-amber-500", text: "text-amber-700" },
    { key: "top", label: "Topper", bar: "bg-emerald-500", text: "text-emerald-700" },
] as const;

function BarRow({ label, value, max, suffix, bar, text, thick = false }: {
    label: string; value: number; max: number; suffix: string; bar: string; text: string; thick?: boolean;
}) {
    return (
        <li className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3">
            <span className={`text-xs font-black ${text}`}>{label}</span>
            <div className={`${thick ? "h-3" : "h-2.5"} overflow-hidden rounded-full bg-gray-100`} aria-hidden="true">
                <div className={`h-full rounded-full ${bar}`} style={{ width: `${widthPct(value, max)}%` }} />
            </div>
            <span className="text-xs font-bold tabular-nums text-gray-700 whitespace-nowrap">
                {fmt(value)}{suffix}
            </span>
        </li>
    );
}

interface RankAnalysisCardProps {
    initial: RankAnalysis;
    /** Fetches the latest rank (my-result); resolves to null when it couldn't. */
    onRefresh: () => Promise<RankAnalysis | null>;
    cardClass: string;
}

export default function RankAnalysisCard({ initial, onRefresh, cardClass }: RankAnalysisCardProps) {
    const [data, setData] = useState<RankAnalysis>(initial);
    const [refreshing, setRefreshing] = useState(false);
    const [note, setNote] = useState<string | null>(null);

    const refresh = async () => {
        if (refreshing) return;
        setRefreshing(true);
        setNote(null);
        try {
            const next = await onRefresh();
            if (next) {
                setData(next);
                setNote("Rank updated.");
            } else {
                setNote("Couldn't refresh right now.");
            }
        } catch {
            setNote("Couldn't refresh right now.");
        } finally {
            setRefreshing(false);
        }
    };

    const maxMarks = data.totalMarks > 0 ? data.totalMarks : Math.max(data.yourScore, data.topScore, data.averageScore, 1);
    const percentile = Math.max(0, Math.min(100, data.percentile));
    const isTopper = data.rank === 1;

    return (
        <section aria-labelledby="report-rank" className={`${cardClass} print:break-inside-avoid`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                    <div className="w-11 h-11 bg-indigo-50 rounded-2xl flex items-center justify-center">
                        <Medal className="w-5 h-5 text-indigo-600" />
                    </div>
                    <div>
                        <h2 id="report-rank" className="text-xl font-black text-gray-950">Rank analysis</h2>
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-gray-500">
                            <span className="relative flex h-2 w-2" aria-hidden="true">
                                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75 print:hidden" />
                                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                            </span>
                            Live — updates as more students submit
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-2 print:hidden">
                    {note && <span role="status" className="text-xs font-semibold text-gray-500">{note}</span>}
                    <button
                        type="button"
                        onClick={refresh}
                        disabled={refreshing}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-2xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-60 transition-all"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
                        {refreshing ? "Refreshing…" : "Refresh rank"}
                    </button>
                </div>
            </div>

            <div className="mt-6 grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl bg-indigo-600 p-5 text-white">
                    <p className="text-xs font-bold uppercase tracking-widest text-indigo-100">Your rank</p>
                    <p className="mt-1 font-black tabular-nums leading-none">
                        <span className="text-5xl">#{data.rank}</span>
                        <span className="ml-2 text-lg text-indigo-100">of {data.totalAttempted}</span>
                    </p>
                    <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-indigo-100">
                        <Users className="w-3.5 h-3.5" />
                        {data.totalAttempted === 1 ? "1 student has submitted so far" : `${data.totalAttempted} students have submitted so far`}
                    </p>
                </div>
                <div className="rounded-2xl bg-emerald-50 p-5">
                    <p className="text-xs font-bold uppercase tracking-widest text-emerald-700">Percentile</p>
                    <p className="mt-1 text-5xl font-black tabular-nums leading-none text-emerald-700">{fmt(percentile)}</p>
                    <p className="mt-2 text-sm font-bold text-emerald-800">
                        {isTopper && data.totalAttempted > 1
                            ? "Top of the class so far"
                            : `Better than ${fmt(percentile)}% of students`}
                    </p>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-emerald-100" aria-hidden="true">
                        <div className="h-full rounded-full bg-emerald-500" style={{ width: `${percentile}%` }} />
                    </div>
                </div>
            </div>

            {/* Score comparison */}
            <div className="mt-6">
                <h3 className="text-sm font-black text-gray-900">Score comparison</h3>
                <p className="text-xs text-gray-500">
                    Marks out of {fmt(maxMarks)} · class average {fmt(data.averagePercentage)}%
                </p>
                <ul aria-label="Score: you, class average and topper" className="mt-3 space-y-2.5">
                    <BarRow label="You" value={data.yourScore} max={maxMarks} suffix={` / ${fmt(maxMarks)}`} bar={SERIES[0].bar} text={SERIES[0].text} thick />
                    <BarRow label="Average" value={data.averageScore} max={maxMarks} suffix={` / ${fmt(maxMarks)}`} bar={SERIES[1].bar} text={SERIES[1].text} thick />
                    <BarRow label="Topper" value={data.topScore} max={maxMarks} suffix={` / ${fmt(maxMarks)}`} bar={SERIES[2].bar} text={SERIES[2].text} thick />
                </ul>
            </div>

            {/* Section-wise comparison */}
            {data.sections.length > 0 && (
                <div className="mt-6">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-sm font-black text-gray-900">Section-wise correct answers</h3>
                        <ul aria-hidden="true" className="flex flex-wrap gap-3">
                            {SERIES.map(s => (
                                <li key={s.key} className="flex items-center gap-1.5 text-xs font-bold text-gray-600">
                                    <span className={`h-2.5 w-2.5 rounded-full ${s.bar}`} /> {s.label}
                                </li>
                            ))}
                        </ul>
                    </div>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {data.sections.map(sec => {
                            const max = sec.total > 0 ? sec.total : Math.max(sec.yourCorrect, sec.averageCorrect, sec.topCorrect, 1);
                            const suffix = sec.total > 0 ? ` / ${sec.total}` : "";
                            const ahead = sec.yourCorrect >= sec.averageCorrect;
                            return (
                                <div key={sec.section} className="rounded-2xl border border-gray-100 bg-gray-50/60 p-4 print:break-inside-avoid">
                                    <div className="mb-2.5 flex items-start justify-between gap-2">
                                        <p className="min-w-0 break-words text-sm font-black text-gray-900">{sec.section}</p>
                                        <span className={`flex-shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${ahead ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
                                            {ahead ? "Above average" : "Below average"}
                                        </span>
                                    </div>
                                    <ul aria-label={`${sec.section}: correct answers for you, class average and topper`} className="space-y-2">
                                        <BarRow label="You" value={sec.yourCorrect} max={max} suffix={suffix} bar={SERIES[0].bar} text={SERIES[0].text} />
                                        <BarRow label="Average" value={sec.averageCorrect} max={max} suffix={suffix} bar={SERIES[1].bar} text={SERIES[1].text} />
                                        <BarRow label="Topper" value={sec.topCorrect} max={max} suffix={suffix} bar={SERIES[2].bar} text={SERIES[2].text} />
                                    </ul>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </section>
    );
}
