"use client";

import { Fragment, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import PortalShell from "@/app/components/PortalShell";
import {
    AlertCircle,
    ArrowDown,
    ArrowLeft,
    ArrowUp,
    ArrowUpDown,
    Award,
    BadgeCheck,
    BarChart2,
    CircleCheck,
    ClipboardList,
    Download,
    FileSpreadsheet,
    Layers,
    ListChecks,
    Loader2,
    RefreshCw,
    Search,
    TrendingDown,
    UserCheck,
    UserX,
    Users,
} from "lucide-react";
import type {
    ProgramAdmin,
    ProgramExam,
    ProgramQuestionStat,
    ProgramResultRow,
    ProgramResults,
} from "@/app/lib/programs";
import { formatMarks } from "@/app/lib/exam-format";

type Filter = "all" | "attempted" | "not-attempted" | "not-registered";
/** "sec:<name>" sorts by marks in that section. */
type SortKey = "roll" | "name" | "score" | `sec:${string}`;
type SortDir = "asc" | "desc";

const PASS_PERCENT = 40;

/**
 * Marks the exam is out of, for the "out of N marks" hints. Scoring is per exam (e.g. +1 / −0.25), so: the
 * backend's maxScore when sent; else solved exactly from attempted rows (score = right × m − wrong × n) and
 * checked against every row; null (hint hidden) when the rows don't pin it down — never a wrong total.
 */
function examMaxMarks(results: ProgramResults | null | undefined, questionCount: number): number | null {
    const sent = results?.assessment?.maxScore;
    if (typeof sent === "number" && Number.isFinite(sent) && sent > 0) return sent;
    if (questionCount <= 0) return null;
    const rows = (results?.rows ?? []).flatMap(r =>
        r.attempted && typeof r.score === "number" && typeof r.rightAnswers === "number" && typeof r.wrongAnswers === "number"
            ? [{ s: r.score, c: r.rightAnswers, w: r.wrongAnswers }]
            : []);
    let m: number | null = null;
    let n = 0;
    const clean = rows.find(r => r.w === 0 && r.c > 0);
    if (clean) {
        m = clean.s / clean.c;
        const withWrong = rows.find(r => r.w > 0);
        if (withWrong) n = (withWrong.c * m - withWrong.s) / withWrong.w;
    } else {
        search: for (let i = 0; i < rows.length; i++) {
            for (let j = i + 1; j < rows.length; j++) {
                const a = rows[i], b = rows[j];
                const det = b.c * a.w - a.c * b.w;
                if (det === 0) continue;
                m = (b.s * a.w - a.s * b.w) / det;
                n = (a.c * m - a.s) / a.w;
                break search;
            }
        }
    }
    if (m === null || !Number.isFinite(m) || m <= 0 || !Number.isFinite(n) || n < -0.005) return null;
    const mm = m, nn = Math.max(0, n);
    if (!rows.every(r => Math.abs(r.c * mm - r.w * nn - r.s) <= 0.011)) return null;
    return Math.round(questionCount * Math.round(mm * 100)) / 100;
}

const inputClass =
    "w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all bg-white disabled:bg-gray-50 disabled:text-gray-500";

const FILTERS: { key: Filter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "attempted", label: "Attempted" },
    { key: "not-attempted", label: "Not attempted" },
    { key: "not-registered", label: "Not registered" },
];

function formatDate(value: string | null, withTime = false): string {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return withTime
        ? date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
        : date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

async function readError(res: Response, fallback: string): Promise<string> {
    try {
        const data = await res.json();
        if (typeof data?.error === "string" && data.error) return data.error;
    } catch {
        // non-JSON body
    }
    return fallback;
}

/** Filename from a Content-Disposition header (RFC 6266 filename* first), stripped of path characters. */
function filenameFromDisposition(header: string | null): string | null {
    if (!header) return null;
    let name: string | null = null;
    const star = /filename\*\s*=\s*(?:UTF-8|utf-8)?'[^']*'([^;]+)/i.exec(header);
    if (star) {
        try {
            name = decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
        } catch {
            name = null;
        }
    }
    if (!name) {
        const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header);
        if (plain) name = (plain[2] ?? plain[1]).trim();
    }
    if (!name) return null;
    const safe = Array.from(name)
        .filter(ch => ch.charCodeAt(0) >= 32)
        .join("")
        .replace(/[\\/:*?"<>|]+/g, "_")
        .trim();
    return safe || null;
}

async function downloadFile(url: string, fallbackName: string): Promise<void> {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(await readError(res, "The download failed. Please try again."));
    const blob = await res.blob();
    const name = filenameFromDisposition(res.headers.get("content-disposition")) || fallbackName;
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

function rowStatus(r: ProgramResultRow): "attempted" | "registered" | "not-registered" {
    if (r.attempted) return "attempted";
    return r.registered ? "registered" : "not-registered";
}

function StatusBadge({ row }: { row: ProgramResultRow }) {
    const status = rowStatus(row);
    if (status === "attempted") {
        return (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700 whitespace-nowrap">
                <CircleCheck className="w-3 h-3" aria-hidden="true" />
                Attempted
            </span>
        );
    }
    if (status === "registered") {
        return (
            <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-700 whitespace-nowrap">
                Registered · not attempted
            </span>
        );
    }
    return (
        <span className="inline-flex items-center rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 text-xs font-bold text-gray-500 whitespace-nowrap">
            Not registered
        </span>
    );
}

function Tile({ icon: Icon, label, value, hint }: { icon: typeof Users; label: string; value: string; hint?: string }) {
    return (
        <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <dt className="flex items-center gap-1.5 text-xs font-bold text-gray-500 uppercase tracking-wide">
                <Icon className="w-3.5 h-3.5 text-indigo-500" aria-hidden="true" />
                {label}
            </dt>
            <dd className="mt-1 text-2xl font-black text-gray-900">{value}</dd>
            {hint && <dd className="text-xs text-gray-400 mt-0.5">{hint}</dd>}
        </div>
    );
}

function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
    return (
        <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700">
            <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" aria-hidden="true" />
            <span className="flex-1">{message}</span>
            {onRetry && (
                <button type="button" onClick={onRetry} className="text-xs font-bold text-rose-700 underline hover:no-underline">
                    Try again
                </button>
            )}
        </div>
    );
}

function percentTone(pct: number | null): { bar: string; text: string } {
    if (pct === null) return { bar: "bg-gray-200", text: "text-gray-400" };
    if (pct >= 70) return { bar: "bg-emerald-500", text: "text-emerald-700" };
    if (pct >= PASS_PERCENT) return { bar: "bg-amber-400", text: "text-amber-700" };
    return { bar: "bg-rose-500", text: "text-rose-700" };
}

function PercentBar({ value, label }: { value: number | null; label: string }) {
    const tone = percentTone(value);
    const width = value === null ? 0 : Math.max(0, Math.min(100, value));
    return (
        <div className="flex items-center gap-2 min-w-[8rem]">
            <div
                className="h-2 flex-1 rounded-full bg-gray-100 overflow-hidden"
                role="img"
                aria-label={value === null ? `${label}: no data` : `${label}: ${value}%`}
            >
                <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${width}%` }} />
            </div>
            <span className={`w-12 text-right text-xs font-bold ${tone.text}`}>{value === null ? "—" : `${value}%`}</span>
        </div>
    );
}

const round1 = (n: number) => Math.round(n * 10) / 10;

interface SectionStat {
    name: string;
    questions: number;
    students: number;
    avgCorrect: number | null;
    avgPercent: number | null;
    highest: number | null;
    lowest: number | null;
}

function SectionAnalysis({ stats }: { stats: SectionStat[] }) {
    const ranked = stats.filter(s => s.avgPercent !== null);
    const strongest = ranked.length > 1 ? ranked.reduce((a, b) => (b.avgPercent! > a.avgPercent! ? b : a)) : null;
    const weakest = ranked.length > 1 ? ranked.reduce((a, b) => (b.avgPercent! < a.avgPercent! ? b : a)) : null;

    return (
        <section aria-labelledby="section-analysis-heading" className="rounded-2xl border border-gray-100 bg-white shadow-sm">
            <div className="flex items-center gap-2 p-4 border-b border-gray-100">
                <Layers className="w-4 h-4 text-indigo-500" aria-hidden="true" />
                <h2 id="section-analysis-heading" className="text-base font-bold text-gray-900">Section analysis</h2>
                <span className="text-xs text-gray-400">over students who attempted</span>
            </div>
            <div className="overflow-x-auto">
                <table className="w-full text-sm">
                    <thead className="bg-gray-50">
                        <tr>
                            <th scope="col" className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide">Section</th>
                            <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide">Questions</th>
                            <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide">Avg correct</th>
                            <th scope="col" className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide">Avg %</th>
                            <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide">Highest</th>
                            <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide">Lowest</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                        {stats.map(s => (
                            <tr key={s.name}>
                                <td className="px-4 py-2.5 font-medium text-gray-900">
                                    {s.name}
                                    {strongest?.name === s.name && (
                                        <span className="ml-2 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-bold text-emerald-700">Strongest</span>
                                    )}
                                    {weakest?.name === s.name && (
                                        <span className="ml-2 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-xs font-bold text-rose-700">Weakest</span>
                                    )}
                                </td>
                                <td className="px-4 py-2.5 text-right text-gray-700">{s.questions || "—"}</td>
                                <td className="px-4 py-2.5 text-right text-gray-700">
                                    {s.avgCorrect === null ? "—" : `${s.avgCorrect}${s.questions ? ` / ${s.questions}` : ""}`}
                                </td>
                                <td className="px-4 py-2.5"><PercentBar value={s.avgPercent} label={`${s.name} average`} /></td>
                                <td className="px-4 py-2.5 text-right text-gray-700">{s.highest ?? "—"}</td>
                                <td className="px-4 py-2.5 text-right text-gray-700">{s.lowest ?? "—"}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}

type QuestionSortKey = "number" | "percent";

function QuestionAnalysis({ stats }: { stats: ProgramQuestionStat[] }) {
    const [sort, setSort] = useState<{ key: QuestionSortKey; dir: SortDir }>({ key: "number", dir: "asc" });

    const sorted = useMemo(() => {
        const dir = sort.dir === "asc" ? 1 : -1;
        return [...stats].sort((a, b) =>
            sort.key === "number"
                ? dir * (a.number - b.number)
                : dir * ((a.correctPercent ?? 0) - (b.correctPercent ?? 0)) || a.number - b.number
        );
    }, [stats, sort]);

    const toggle = (key: QuestionSortKey) =>
        setSort(prev => (prev.key === key ? { key, dir: prev.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

    const header = (key: QuestionSortKey, label: string, className = "") => {
        const active = sort.key === key;
        const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
        return (
            <th scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={`px-3 py-3 ${className}`}>
                <button
                    type="button"
                    onClick={() => toggle(key)}
                    className={`inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wide ${active ? "text-indigo-600" : "text-gray-500 hover:text-gray-800"}`}
                >
                    {label}
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
            </th>
        );
    };

    return (
        <section aria-labelledby="question-analysis-heading" className="rounded-2xl border border-gray-100 bg-white shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 p-4 border-b border-gray-100">
                <div className="flex items-center gap-2">
                    <ListChecks className="w-4 h-4 text-indigo-500" aria-hidden="true" />
                    <h2 id="question-analysis-heading" className="text-base font-bold text-gray-900">Question analysis</h2>
                </div>
                <p className="text-xs text-gray-400 sm:ml-2">
                    % correct is out of all students who attempted the exam. Sort by % correct to find the hardest questions.
                </p>
            </div>
            <div className="overflow-x-auto max-h-[70vh] overflow-y-auto">
                <table className="w-full text-sm">
                    <thead className="bg-gray-50 sticky top-0 z-10">
                        <tr>
                            {header("number", "Q", "text-left")}
                            <th scope="col" className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide">Section</th>
                            <th scope="col" className="px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide">Question</th>
                            <th scope="col" className="px-3 py-3 text-center text-xs font-bold text-gray-500 uppercase tracking-wide">Key</th>
                            {header("percent", "% correct", "text-left")}
                            {(["A", "B", "C", "D"] as const).map(o => (
                                <th key={o} scope="col" className="px-2 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide">{o}</th>
                            ))}
                            <th scope="col" className="px-3 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide">Skipped</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                        {sorted.map(q => (
                            <tr key={q.questionId} className="hover:bg-gray-50/60">
                                <td className="px-3 py-2.5 font-bold text-gray-900">{q.number}</td>
                                <td className="px-3 py-2.5 text-gray-500 whitespace-nowrap">{q.section || "—"}</td>
                                <td className="px-3 py-2.5 text-gray-700 max-w-md">
                                    <span className="line-clamp-2" title={q.text}>{q.text}</span>
                                </td>
                                <td className="px-3 py-2.5 text-center font-mono font-bold text-gray-900">{q.correctAnswer || "—"}</td>
                                <td className="px-3 py-2.5"><PercentBar value={q.correctPercent ?? null} label={`Question ${q.number} correct`} /></td>
                                {(["A", "B", "C", "D"] as const).map(o => {
                                    const isKey = (q.correctAnswer || "").toUpperCase() === o;
                                    return (
                                        <td
                                            key={o}
                                            className={`px-2 py-2.5 text-right tabular-nums ${isKey ? "font-black text-emerald-700" : "text-gray-600"}`}
                                        >
                                            {q.optionCounts?.[o] ?? 0}
                                            {isKey && <span className="sr-only"> (correct option)</span>}
                                        </td>
                                    );
                                })}
                                <td className="px-3 py-2.5 text-right tabular-nums text-gray-400">{q.optionCounts?.skipped ?? 0}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}

function compareRoll(a: ProgramResultRow, b: ProgramResultRow) {
    return a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true, sensitivity: "base" });
}

export default function CoordinatorReportsPage() {
    const params = useParams<{ code: string }>();
    const code = (Array.isArray(params?.code) ? params.code[0] : params?.code || "").toUpperCase();
    const codePath = encodeURIComponent(code);

    const [program, setProgram] = useState<ProgramAdmin | null>(null);
    const [exams, setExams] = useState<ProgramExam[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [examId, setExamId] = useState<number | null>(null);
    const [results, setResults] = useState<ProgramResults | null>(null);
    const [resultsLoading, setResultsLoading] = useState(false);
    const [resultsError, setResultsError] = useState<string | null>(null);
    const resultsRequest = useRef(0);

    const [query, setQuery] = useState("");
    const deferredQuery = useDeferredValue(query);
    const [filter, setFilter] = useState<Filter>("all");
    const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: "roll", dir: "asc" });

    const [downloading, setDownloading] = useState<"results" | "students" | null>(null);
    const [downloadError, setDownloadError] = useState<string | null>(null);

    // Admin-only: free a roll number that the wrong account registered.
    const [isAdmin, setIsAdmin] = useState(false);
    const [removingRoll, setRemovingRoll] = useState<string | null>(null);
    const [rowMessage, setRowMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

    /* ---------- hall + exam list ---------- */
    const loadHall = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const [examsRes, programsRes] = await Promise.all([
                fetch(`/api/coordinator/${codePath}/assessments`, { cache: "no-store" }),
                fetch("/api/coordinator/programs?withAccess=1", { cache: "no-store" }),
            ]);
            if (!examsRes.ok) {
                setLoadError(await readError(examsRes, "Failed to load this exam hall."));
                return;
            }
            const examData = await examsRes.json().catch(() => null);
            const list: ProgramExam[] = Array.isArray(examData) ? examData : [];
            setExams(list);
            setExamId(prev => (prev !== null && list.some(e => e.id === prev) ? prev : list[0]?.id ?? null));

            // The name is only cosmetic; fall back to the code if this lookup fails.
            if (programsRes.ok) {
                const programData = await programsRes.json().catch(() => null);
                const list: ProgramAdmin[] = Array.isArray(programData?.programs)
                    ? programData.programs
                    : Array.isArray(programData)
                      ? programData
                      : [];
                setProgram(list.find(p => p.code?.toUpperCase() === code) ?? null);
                setIsAdmin(programData?.isAdmin === true);
            }
        } catch (err) {
            console.error(err);
            setLoadError("Network error. Please check your connection and try again.");
        } finally {
            setLoading(false);
        }
    }, [code, codePath]);

    useEffect(() => {
        if (code) loadHall();
    }, [code, loadHall]);

    /* ---------- results of the selected exam ---------- */
    const loadResults = useCallback(
        async (id: number) => {
            const request = ++resultsRequest.current;
            setResultsLoading(true);
            setResultsError(null);
            try {
                const res = await fetch(`/api/coordinator/${codePath}/results?assessmentId=${id}`, { cache: "no-store" });
                if (request !== resultsRequest.current) return;
                if (!res.ok) {
                    setResults(null);
                    setResultsError(await readError(res, "Failed to load results."));
                    return;
                }
                const data: ProgramResults = await res.json();
                if (request !== resultsRequest.current) return;
                setResults({ ...data, rows: Array.isArray(data?.rows) ? data.rows : [] });
            } catch (err) {
                if (request !== resultsRequest.current) return;
                console.error(err);
                setResults(null);
                setResultsError("Network error. Please check your connection and try again.");
            } finally {
                if (request === resultsRequest.current) setResultsLoading(false);
            }
        },
        [codePath]
    );

    useEffect(() => {
        if (examId === null) {
            resultsRequest.current++;
            setResults(null);
            setResultsLoading(false);
            return;
        }
        loadResults(examId);
    }, [examId, loadResults]);

    /* ---------- filter / search / sort ---------- */
    const rows = useMemo(() => results?.rows ?? [], [results]);

    const counts = useMemo(() => {
        let attempted = 0;
        let registered = 0;
        for (const r of rows) {
            if (r.attempted) attempted++;
            if (r.registered) registered++;
        }
        return {
            all: rows.length,
            attempted,
            "not-attempted": rows.length - attempted,
            "not-registered": rows.length - registered,
        } as Record<Filter, number>;
    }, [rows]);

    /** Dense rank by score among students who attempted (ties share a rank). */
    const ranks = useMemo(() => {
        const distinct = Array.from(new Set(rows.filter(r => r.attempted).map(r => r.score ?? 0))).sort((a, b) => b - a);
        const rankOf = new Map(distinct.map((score, i) => [score, i + 1]));
        const byRoll = new Map<string, number>();
        for (const r of rows) if (r.attempted) byRoll.set(r.rollNumber, rankOf.get(r.score ?? 0) ?? 0);
        return byRoll;
    }, [rows]);

    const sectionNames = useMemo(() => {
        if (results?.sectionNames && results.sectionNames.length > 0) return results.sectionNames;
        const seen: string[] = [];
        for (const r of rows) for (const sec of r.sections ?? []) if (!seen.includes(sec.section)) seen.push(sec.section);
        return seen;
    }, [results, rows]);

    /** Per row: section name -> {correct, total}. Built once per result set. */
    const rowSections = useMemo(() => {
        const map = new Map<string, Map<string, { correct: number; total: number }>>();
        for (const r of rows) {
            if (!r.sections || r.sections.length === 0) continue;
            map.set(r.rollNumber, new Map(r.sections.map(sec => [sec.section, { correct: sec.correct, total: sec.total }])));
        }
        return map;
    }, [rows]);

    const sectionStats = useMemo<SectionStat[]>(() => {
        const questionsPerSection = new Map<string, number>();
        for (const q of results?.questionStats ?? []) {
            questionsPerSection.set(q.section, (questionsPerSection.get(q.section) ?? 0) + 1);
        }
        return sectionNames.map(name => {
            let students = 0;
            let sum = 0;
            let total = questionsPerSection.get(name) ?? 0;
            let highest: number | null = null;
            let lowest: number | null = null;
            for (const r of rows) {
                if (!r.attempted) continue;
                const sec = rowSections.get(r.rollNumber)?.get(name);
                if (!sec) continue;
                students++;
                sum += sec.correct;
                if (!total) total = sec.total;
                highest = highest === null ? sec.correct : Math.max(highest, sec.correct);
                lowest = lowest === null ? sec.correct : Math.min(lowest, sec.correct);
            }
            const avg = students ? sum / students : null;
            return {
                name,
                questions: total,
                students,
                avgCorrect: avg === null ? null : round1(avg),
                avgPercent: avg === null || !total ? null : round1((avg / total) * 100),
                highest,
                lowest,
            };
        });
    }, [sectionNames, rows, rowSections, results]);

    const visibleRows = useMemo(() => {
        const q = deferredQuery.trim().toUpperCase();
        const filtered = rows.filter(r => {
            if (filter === "attempted" && !r.attempted) return false;
            if (filter === "not-attempted" && r.attempted) return false;
            if (filter === "not-registered" && r.registered) return false;
            if (!q) return true;
            return r.rollNumber.toUpperCase().includes(q) || (r.name || "").toUpperCase().includes(q);
        });

        const dir = sort.dir === "asc" ? 1 : -1;
        const sorted = [...filtered];
        if (sort.key === "roll") {
            sorted.sort((a, b) => dir * compareRoll(a, b));
        } else if (sort.key === "name") {
            sorted.sort((a, b) => dir * (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" }) || compareRoll(a, b));
        } else {
            const section = sort.key.startsWith("sec:") ? sort.key.slice(4) : null;
            const value = (r: ProgramResultRow): number | null => {
                if (!r.attempted) return null;
                if (section === null) return r.score ?? 0;
                return rowSections.get(r.rollNumber)?.get(section)?.correct ?? null;
            };
            // Students without a value always go last, whichever direction.
            sorted.sort((a, b) => {
                const va = value(a);
                const vb = value(b);
                if (va === null && vb === null) return compareRoll(a, b);
                if (va === null) return 1;
                if (vb === null) return -1;
                return dir * (va - vb) || compareRoll(a, b);
            });
        }
        return sorted;
    }, [rows, deferredQuery, filter, sort, rowSections]);

    const toggleSort = (key: SortKey) =>
        setSort(prev =>
            prev.key === key
                ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
                : { key, dir: key === "roll" || key === "name" ? "asc" : "desc" }
        );

    /* ---------- downloads ---------- */
    const handleDownload = async (kind: "results" | "students") => {
        if (downloading) return;
        setDownloadError(null);
        setDownloading(kind);
        try {
            if (kind === "results") {
                if (examId === null) return;
                await downloadFile(
                    `/api/coordinator/${codePath}/reports/results?assessmentId=${examId}`,
                    `${code}-exam-${examId}-results.xlsx`
                );
            } else {
                await downloadFile(`/api/coordinator/${codePath}/reports/students`, `${code}-students.xlsx`);
            }
        } catch (err: any) {
            console.error(err);
            setDownloadError(
                err instanceof TypeError ? "Network error. Please check your connection and try again." : err?.message || "The download failed."
            );
        } finally {
            setDownloading(null);
        }
    };

    const handleRemoveRegistration = async (roll: string) => {
        if (removingRoll) return;
        const ok = window.confirm(
            `Remove the registration for ${roll}? The student will have to enter the hall again with their own details. Their exam attempts are kept.`
        );
        if (!ok) return;
        setRowMessage(null);
        setRemovingRoll(roll);
        try {
            const res = await fetch(
                `/api/admin/programs/${codePath}/registrations?rollNumber=${encodeURIComponent(roll)}`,
                { method: "DELETE" }
            );
            if (!res.ok) {
                setRowMessage({ kind: "error", text: await readError(res, "Failed to remove the registration.") });
                return;
            }
            setRowMessage({ kind: "ok", text: `Registration for ${roll} removed.` });
            if (examId !== null) await loadResults(examId);
        } catch (err) {
            console.error(err);
            setRowMessage({ kind: "error", text: "Network error. Please check your connection and try again." });
        } finally {
            setRemovingRoll(null);
        }
    };

    const selectedExam = exams.find(e => e.id === examId) ?? null;
    const summary = results?.summary;
    const questionCount = results?.assessment?.questionCount ?? selectedExam?.questionCount ?? 0;
    const maxMarks = examMaxMarks(results, questionCount);
    const hasSectionAnalysis = sectionStats.some(sec => sec.students > 0);
    const questionStats = results?.questionStats ?? [];
    const hallName = program?.name || code;

    const sortHeader = (key: SortKey, label: string, className = "") => {
        const active = sort.key === key;
        const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
        return (
            <th
                scope="col"
                aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                className={`px-4 py-3 text-left ${className}`}
            >
                <button
                    type="button"
                    onClick={() => toggleSort(key)}
                    className={`inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wide transition-colors ${
                        active ? "text-indigo-600" : "text-gray-500 hover:text-gray-800"
                    }`}
                >
                    {label}
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="sr-only">
                        {active ? `, sorted ${sort.dir === "asc" ? "ascending" : "descending"}` : ", sortable"}
                    </span>
                </button>
            </th>
        );
    };

    return (
        <PortalShell>
            <div className="space-y-6">
                {/* Header */}
                <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                    <div className="min-w-0">
                        <Link
                            href="/coordinator"
                            className="inline-flex items-center gap-1 text-sm font-bold text-indigo-600 hover:underline"
                        >
                            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                            All exam halls
                        </Link>
                        <p className="mt-3 text-xs font-black uppercase tracking-[0.24em] text-gray-400">{code} · Hall reports</p>
                        <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-gray-950 truncate" title={hallName}>
                            {hallName}
                        </h1>
                        {program && (
                            <p className="mt-1 text-sm text-gray-500">
                                {program.rosterSize} on roster · {program.registered} registered
                            </p>
                        )}
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                        <button
                            type="button"
                            onClick={() => handleDownload("results")}
                            disabled={!!downloading || examId === null}
                            className="flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-all shadow-sm shadow-indigo-200 disabled:opacity-60"
                        >
                            {downloading === "results" ? (
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            ) : (
                                <Download className="w-4 h-4" aria-hidden="true" />
                            )}
                            {downloading === "results" ? "Preparing..." : "Download results (Excel)"}
                        </button>
                        <button
                            type="button"
                            onClick={() => handleDownload("students")}
                            disabled={!!downloading || !!loadError}
                            className="flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-gray-700 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all disabled:opacity-60"
                        >
                            {downloading === "students" ? (
                                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                            ) : (
                                <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
                            )}
                            {downloading === "students" ? "Preparing..." : "Download student list (Excel)"}
                        </button>
                    </div>
                </div>

                {downloadError && <ErrorBanner message={downloadError} />}

                {loading ? (
                    <div className="flex items-center justify-center h-64" aria-busy="true" aria-label="Loading exam hall">
                        <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
                    </div>
                ) : loadError ? (
                    <div role="alert" className="flex flex-col items-center justify-center rounded-3xl border border-rose-100 bg-white py-16 px-6 text-center space-y-4">
                        <div className="bg-rose-50 p-4 rounded-full">
                            <AlertCircle className="w-8 h-8 text-rose-500" aria-hidden="true" />
                        </div>
                        <p className="text-gray-900 font-bold">Can&apos;t open these reports</p>
                        <p className="text-sm text-gray-500 max-w-sm">{loadError}</p>
                        <button
                            type="button"
                            onClick={loadHall}
                            className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all"
                        >
                            Try Again
                        </button>
                    </div>
                ) : exams.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-gray-200 bg-white py-20 px-6 text-gray-400 gap-3 text-center">
                        <ClipboardList className="w-12 h-12 opacity-30" aria-hidden="true" />
                        <p className="text-base font-medium text-gray-600">This exam hall has no exams yet</p>
                        <p className="text-sm max-w-md">
                            Results appear here once an exam is added to the hall. You can still download the student list.
                        </p>
                    </div>
                ) : (
                    <>
                        {/* Exam selector */}
                        <div className="flex flex-col sm:flex-row sm:items-end gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
                            <div className="flex-1 space-y-1.5 min-w-0">
                                <label htmlFor="exam-select" className="text-sm font-bold text-gray-700">Exam</label>
                                <select
                                    id="exam-select"
                                    value={examId ?? ""}
                                    onChange={e => setExamId(Number(e.target.value))}
                                    className={inputClass}
                                >
                                    {exams.map(e => (
                                        <option key={e.id} value={e.id}>
                                            {e.title} · {formatDate(e.date)} · {e.attempts} attempted
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <button
                                type="button"
                                onClick={() => examId !== null && loadResults(examId)}
                                disabled={resultsLoading || examId === null}
                                className="flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all disabled:opacity-60"
                            >
                                <RefreshCw className={`w-4 h-4 ${resultsLoading ? "animate-spin" : ""}`} aria-hidden="true" />
                                Refresh
                            </button>
                        </div>
                        {selectedExam && (
                            <p className="text-xs text-gray-500 -mt-3 px-1">
                                {selectedExam.questionCount} questions · {selectedExam.duration} min · {formatDate(selectedExam.date)}
                            </p>
                        )}

                        {resultsError && (
                            <ErrorBanner message={resultsError} onRetry={() => examId !== null && loadResults(examId)} />
                        )}

                        {/* Summary tiles */}
                        {summary && (
                            <dl className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3" aria-live="polite">
                                <Tile icon={Users} label="Roster" value={String(summary.rosterSize)} />
                                <Tile
                                    icon={UserCheck}
                                    label="Registered"
                                    value={String(summary.registered)}
                                    hint={summary.rosterSize > 0 ? `${Math.round((summary.registered / summary.rosterSize) * 100)}% of roster` : undefined}
                                />
                                <Tile
                                    icon={CircleCheck}
                                    label="Attempted"
                                    value={String(summary.attempted)}
                                    hint={summary.rosterSize > 0 ? `${Math.round((summary.attempted / summary.rosterSize) * 100)}% of roster` : undefined}
                                />
                                <Tile
                                    icon={BarChart2}
                                    label="Average"
                                    value={summary.averagePercentage === null ? "—" : `${summary.averagePercentage}%`}
                                    hint="of students who attempted"
                                />
                                <Tile
                                    icon={Award}
                                    label="Highest score"
                                    value={formatMarks(summary.highestScore)}
                                    hint={maxMarks ? `out of ${formatMarks(maxMarks)} marks` : undefined}
                                />
                                {summary.lowestScore !== undefined && (
                                    <Tile
                                        icon={TrendingDown}
                                        label="Lowest score"
                                        value={formatMarks(summary.lowestScore)}
                                        hint={maxMarks ? `out of ${formatMarks(maxMarks)} marks` : undefined}
                                    />
                                )}
                                {summary.passCount !== undefined && (
                                    <Tile
                                        icon={BadgeCheck}
                                        label={`Passed (≥ ${PASS_PERCENT}%)`}
                                        value={String(summary.passCount)}
                                        hint={summary.attempted > 0 ? `${Math.round((summary.passCount / summary.attempted) * 100)}% of attempted` : undefined}
                                    />
                                )}
                            </dl>
                        )}

                        {hasSectionAnalysis && <SectionAnalysis stats={sectionStats} />}
                        {questionStats.length > 0 && <QuestionAnalysis stats={questionStats} />}

                        {/* Results table */}
                        <section aria-labelledby="results-heading" className="rounded-2xl border border-gray-100 bg-white shadow-sm">
                            <div className="flex flex-col gap-3 p-4 border-b border-gray-100 lg:flex-row lg:items-center lg:justify-between">
                                <h2 id="results-heading" className="text-base font-bold text-gray-900">Results</h2>
                                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                                    <div className="relative sm:w-72">
                                        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                                        <input
                                            type="search"
                                            value={query}
                                            onChange={e => setQuery(e.target.value)}
                                            aria-label="Search by roll number or name"
                                            placeholder="Search roll number or name..."
                                            className={`${inputClass} pl-9`}
                                        />
                                    </div>
                                    <div role="group" aria-label="Filter students" className="flex flex-wrap gap-1.5">
                                        {FILTERS.map(f => (
                                            <button
                                                key={f.key}
                                                type="button"
                                                aria-pressed={filter === f.key}
                                                onClick={() => setFilter(f.key)}
                                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                                                    filter === f.key
                                                        ? "bg-indigo-600 text-white border-indigo-600"
                                                        : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
                                                }`}
                                            >
                                                {f.label}
                                                {results && <span className="ml-1 opacity-80">({counts[f.key]})</span>}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            {rowMessage && (
                                <div className="px-4 pt-3">
                                    {rowMessage.kind === "error" ? (
                                        <ErrorBanner message={rowMessage.text} />
                                    ) : (
                                        <p role="status" className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-100 text-sm text-emerald-700">
                                            <CircleCheck className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                                            {rowMessage.text}
                                        </p>
                                    )}
                                </div>
                            )}

                            {resultsLoading && !results ? (
                                <div className="flex items-center justify-center h-48" aria-busy="true" aria-label="Loading results">
                                    <Loader2 className="w-6 h-6 text-indigo-600 animate-spin" />
                                </div>
                            ) : !results ? (
                                <p className="px-4 py-12 text-center text-sm text-gray-500">
                                    {resultsError ? "Results couldn't be loaded." : "Choose an exam to see results."}
                                </p>
                            ) : rows.length === 0 ? (
                                <div className="px-4 py-12 text-center text-sm text-gray-500">
                                    <Users className="w-8 h-8 text-gray-300 mx-auto mb-2" aria-hidden="true" />
                                    The roster for this hall is empty.
                                </div>
                            ) : (
                                <>
                                    <p className="px-4 pt-3 text-xs text-gray-500" aria-live="polite">
                                        {visibleRows.length === rows.length
                                            ? `${rows.length} student${rows.length === 1 ? "" : "s"}`
                                            : `${visibleRows.length} of ${rows.length} shown`}
                                        {resultsLoading && " · refreshing..."}
                                    </p>
                                    <div className="overflow-x-auto max-h-[70vh] overflow-y-auto mt-2">
                                        <table className="w-full text-sm">
                                            <caption className="sr-only">
                                                Results for {results.assessment?.title || selectedExam?.title || "the selected exam"}
                                            </caption>
                                            <thead className="bg-gray-50 sticky top-0 z-10">
                                                <tr>
                                                    <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide">Rank</th>
                                                    {sortHeader("roll", "Roll number")}
                                                    {sortHeader("name", "Name")}
                                                    <th scope="col" className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide">Branch</th>
                                                    <th scope="col" className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide">Status</th>
                                                    {sortHeader("score", "Score", "text-right")}
                                                    <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide">Correct</th>
                                                    <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide">%</th>
                                                    {sectionNames.map(name => (
                                                        <Fragment key={name}>{sortHeader(`sec:${name}`, name, "text-right whitespace-nowrap")}</Fragment>
                                                    ))}
                                                    <th scope="col" className="px-4 py-3 text-right text-xs font-bold text-gray-500 uppercase tracking-wide whitespace-nowrap">Right / Wrong / Skipped</th>
                                                    <th scope="col" className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide">Submitted</th>
                                                    {isAdmin && (
                                                        <th scope="col" className="px-4 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide">
                                                            <span className="sr-only">Admin actions</span>
                                                        </th>
                                                    )}
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-gray-100">
                                                {visibleRows.map(r => (
                                                    <tr key={r.rollNumber} className="hover:bg-gray-50/60">
                                                        <td className="px-4 py-2.5 text-right font-bold text-gray-700 tabular-nums">
                                                            {ranks.get(r.rollNumber) ?? "—"}
                                                        </td>
                                                        <td className="px-4 py-2.5 font-mono text-gray-900 whitespace-nowrap">{r.rollNumber}</td>
                                                        <td className="px-4 py-2.5 text-gray-800">{r.name}</td>
                                                        <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">
                                                            {[r.branch, r.batch].filter(Boolean).join(" · ") || "—"}
                                                        </td>
                                                        <td className="px-4 py-2.5"><StatusBadge row={r} /></td>
                                                        <td className="px-4 py-2.5 text-right font-bold text-gray-900 whitespace-nowrap tabular-nums">
                                                            {r.attempted ? formatMarks(r.score ?? 0) : "—"}
                                                        </td>
                                                        <td className="px-4 py-2.5 text-right text-gray-700 whitespace-nowrap tabular-nums">
                                                            {r.attempted ? `${r.rightAnswers ?? 0} / ${r.totalQuestions}` : "—"}
                                                        </td>
                                                        <td className={`px-4 py-2.5 text-right whitespace-nowrap tabular-nums ${percentTone(r.attempted ? r.percentage : null).text}`}>
                                                            {r.attempted && r.percentage !== null ? `${r.percentage}%` : "—"}
                                                        </td>
                                                        {sectionNames.map(name => {
                                                            const sec = rowSections.get(r.rollNumber)?.get(name);
                                                            return (
                                                                <td key={name} className="px-4 py-2.5 text-right text-gray-700 whitespace-nowrap tabular-nums">
                                                                    {r.attempted && sec ? `${sec.correct}/${sec.total}` : "—"}
                                                                </td>
                                                            );
                                                        })}
                                                        <td className="px-4 py-2.5 text-right text-gray-500 whitespace-nowrap">
                                                            {r.attempted
                                                                ? `${r.rightAnswers ?? 0} / ${r.wrongAnswers ?? 0} / ${r.unanswered ?? 0}`
                                                                : "—"}
                                                        </td>
                                                        <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">
                                                            {r.attempted ? formatDate(r.submittedAt, true) : "—"}
                                                            {r.attempts > 1 && (
                                                                <span className="ml-1 text-xs text-amber-600" title="Only the first attempt counts">
                                                                    ({r.attempts} attempts)
                                                                </span>
                                                            )}
                                                        </td>
                                                        {isAdmin && (
                                                            <td className="px-4 py-2.5 whitespace-nowrap">
                                                                {r.registered && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleRemoveRegistration(r.rollNumber)}
                                                                        disabled={removingRoll !== null}
                                                                        aria-label={`Remove registration for ${r.rollNumber}`}
                                                                        title="Remove registration (admin)"
                                                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold text-rose-600 hover:bg-rose-50 transition-all disabled:opacity-50"
                                                                    >
                                                                        {removingRoll === r.rollNumber ? (
                                                                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                                                        ) : (
                                                                            <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                                                                        )}
                                                                        Remove registration
                                                                    </button>
                                                                )}
                                                            </td>
                                                        )}
                                                    </tr>
                                                ))}
                                                {visibleRows.length === 0 && (
                                                    <tr>
                                                        <td colSpan={10 + sectionNames.length + (isAdmin ? 1 : 0)} className="px-4 py-10 text-center text-gray-500">
                                                            No students match your search or filter.
                                                        </td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
                                </>
                            )}
                        </section>
                    </>
                )}
            </div>
        </PortalShell>
    );
}
