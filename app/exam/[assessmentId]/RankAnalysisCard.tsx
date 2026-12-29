"use client";

import { useState } from "react";
import { RankAnalysis, RankSectionComparison, TopStudent } from "@/app/lib/types";
import { formatMarks } from "@/app/lib/exam-format";
import { Crown, Medal, RefreshCw, Users } from "lucide-react";

function num(v: unknown): number | null {
    return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const MAX_TOP_STUDENTS = 10;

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
    // v4: live top-10 leaderboard; older backends send none (the list is hidden).
    const topStudents: TopStudent[] = Array.isArray(r.topStudents)
        ? (r.topStudents as unknown[]).flatMap(t => {
            if (!t || typeof t !== "object") return [];
            const o = t as Record<string, unknown>;
            const place = num(o.rank);
            const score = num(o.score);
            if (place === null || place < 1 || score === null) return [];
            const name = typeof o.name === "string" && o.name.trim() ? o.name.trim() : "Student";
            return [{ rank: place, name, score, you: o.you === true }];
        }).slice(0, MAX_TOP_STUDENTS)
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
        topStudents,
    };
}

/** One decimal at most, no trailing ".0" (percentiles, averages of counts). */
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

function BarRow({ label, value, max, display, bar, text, thick = false }: {
    label: string; value: number; max: number; display: string; bar: string; text: string; thick?: boolean;
}) {
    return (
        <li className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-3">
            <span className={`text-xs font-black ${text}`}>{label}</span>
            <div className={`${thick ? "h-3" : "h-2.5"} overflow-hidden rounded-full bg-gray-100`} aria-hidden="true">
                <div className={`h-full rounded-full ${bar}`} style={{ width: `${widthPct(value, max)}%` }} />
            </div>
            <span className="text-xs font-bold tabular-nums text-gray-700 whitespace-nowrap">{display}</span>
        </li>
    );
}

/** Rank circle: gold / silver / bronze for the first three places. */
function RankBadge({ rank }: { rank: number }) {
    const tone = rank === 1
        ? "bg-amber-400 text-white"
        : rank === 2
            ? "bg-slate-300 text-slate-800"
            : rank === 3
                ? "bg-orange-300 text-orange-900"
                : "bg-gray-100 text-gray-600";
    return (
        <span className={`inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-xs font-black tabular-nums ${tone}`}>
            {rank === 1 ? <Crown className="w-4 h-4" aria-hidden="true" /> : rank}
            {rank === 1 && <span className="sr-only">1</span>}
        </span>
    );
}

function YouBadge() {
    return (
        <span className="flex-shrink-0 rounded-full bg-indigo-600 px-2 py-0.5 text-[11px] font-black uppercase tracking-wider text-white">
            You
        </span>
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
    const outOf = ` / ${formatMarks(maxMarks)}`;
    const percentile = Math.max(0, Math.min(100, data.percentile));
    const isTopper = data.rank === 1;
    const youListed = data.topStudents.some(s => s.you);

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

            {/* Top 10 (live leaderboard) */}
            {data.topStudents.length > 0 && (
                <div className="mt-6 print:break-inside-avoid">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-sm font-black text-gray-900">
                            Top {Math.min(MAX_TOP_STUDENTS, data.topStudents.length)} students
                        </h3>
                        <p className="text-xs text-gray-500">Live · equal scores share a rank</p>
                    </div>
                    <div className="mt-3 overflow-hidden rounded-2xl border border-gray-100">
                        <table className="w-full table-fixed text-sm">
                            <caption className="sr-only">Top students and their scores out of {formatMarks(maxMarks)}</caption>
                            <thead className="bg-gray-50 text-left text-[11px] font-black uppercase tracking-wider text-gray-500">
                                <tr>
                                    <th scope="col" className="w-14 py-2 pl-3 sm:w-16 sm:pl-4">Rank</th>
                                    <th scope="col" className="py-2 px-2">Name</th>
                                    <th scope="col" className="w-24 py-2 pr-3 text-right sm:w-28 sm:pr-4">
                                        Score <span className="normal-case tracking-normal font-semibold text-gray-400">/ {formatMarks(maxMarks)}</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.topStudents.map((s, i) => (
                                    <tr
                                        key={`${s.rank}-${i}`}
                                        aria-current={s.you ? "true" : undefined}
                                        className={`border-t border-gray-100 ${
                                            s.you ? "bg-indigo-50" : i % 2 === 1 ? "bg-gray-50/60" : "bg-white"
                                        }`}
                                    >
                                        <td className={`py-2 pl-3 sm:pl-4 ${s.you ? "border-l-4 border-indigo-500" : ""}`}>
                                            <RankBadge rank={s.rank} />
                                        </td>
                                        <td className="py-2 px-2">
                                            <div className="flex min-w-0 items-center gap-2">
                                                <span
                                                    className={`min-w-0 truncate ${s.you ? "font-black text-indigo-900" : "font-bold text-gray-900"}`}
                                                    title={s.name}
                                                >
                                                    {s.name}
                                                </span>
                                                {s.you && <YouBadge />}
                                            </div>
                                        </td>
                                        <td className="py-2 pr-3 text-right font-black tabular-nums text-gray-900 sm:pr-4">
                                            {formatMarks(s.score)}
                                        </td>
                                    </tr>
                                ))}
                                {!youListed && (
                                    <tr aria-current="true" className="border-t-2 border-dashed border-indigo-200 bg-indigo-50">
                                        <td className="py-2 pl-3 sm:pl-4 border-l-4 border-indigo-500">
                                            <RankBadge rank={data.rank} />
                                        </td>
                                        <td className="py-2 px-2">
                                            <div className="flex min-w-0 items-center gap-2">
                                                <span className="min-w-0 truncate font-black text-indigo-900">Your position</span>
                                                <YouBadge />
                                            </div>
                                        </td>
                                        <td className="py-2 pr-3 text-right font-black tabular-nums text-gray-900 sm:pr-4">
                                            {formatMarks(data.yourScore)}
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Score comparison */}
            <div className="mt-6">
                <h3 className="text-sm font-black text-gray-900">Score comparison</h3>
                <p className="text-xs text-gray-500">
                    Marks out of {formatMarks(maxMarks)} · class average {fmt(data.averagePercentage)}%
                </p>
                <ul aria-label="Score: you, class average and topper" className="mt-3 space-y-2.5">
                    <BarRow label="You" value={data.yourScore} max={maxMarks} display={`${formatMarks(data.yourScore)}${outOf}`} bar={SERIES[0].bar} text={SERIES[0].text} thick />
                    <BarRow label="Average" value={data.averageScore} max={maxMarks} display={`${formatMarks(data.averageScore)}${outOf}`} bar={SERIES[1].bar} text={SERIES[1].text} thick />
                    <BarRow label="Topper" value={data.topScore} max={maxMarks} display={`${formatMarks(data.topScore)}${outOf}`} bar={SERIES[2].bar} text={SERIES[2].text} thick />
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
                                        <BarRow label="You" value={sec.yourCorrect} max={max} display={`${fmt(sec.yourCorrect)}${suffix}`} bar={SERIES[0].bar} text={SERIES[0].text} />
                                        <BarRow label="Average" value={sec.averageCorrect} max={max} display={`${fmt(sec.averageCorrect)}${suffix}`} bar={SERIES[1].bar} text={SERIES[1].text} />
                                        <BarRow label="Topper" value={sec.topCorrect} max={max} display={`${fmt(sec.topCorrect)}${suffix}`} bar={SERIES[2].bar} text={SERIES[2].text} />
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
