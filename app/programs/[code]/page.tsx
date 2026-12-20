"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import PortalShell from "@/app/components/PortalShell";
import {
    AlertCircle,
    BadgeCheck,
    CalendarDays,
    CheckCircle2,
    ChevronLeft,
    ClipboardList,
    Clock,
    FolderLock,
    FolderOpen,
    FolderX,
    KeyRound,
    Loader2,
    Lock,
    Play,
    Radio,
} from "lucide-react";
import { ProgramStatus, ProgramSummary } from "@/app/lib/programs";
import { Assessment } from "@/app/lib/types";

type Phase = "loading" | "notFound" | "error" | "ready";
type ExamState = "Live" | "Upcoming" | "Attempted";

function examState(exam: Assessment): ExamState {
    if (exam.status === "Attempted") return "Attempted";
    if (exam.status === "Upcoming") return "Upcoming";
    return "Live";
}

const stateStyles: Record<ExamState, { badge: string; icon: React.ReactNode }> = {
    Live: {
        badge: "bg-rose-50 text-rose-700 border-rose-200",
        icon: <Radio className="w-3.5 h-3.5" />,
    },
    Upcoming: {
        badge: "bg-blue-50 text-blue-700 border-blue-200",
        icon: <CalendarDays className="w-3.5 h-3.5" />,
    },
    Attempted: {
        badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
        icon: <CheckCircle2 className="w-3.5 h-3.5" />,
    },
};

async function readError(res: Response, fallback: string): Promise<string> {
    const data = await res.json().catch(() => null);
    return typeof data?.error === "string" && data.error ? data.error : fallback;
}

export default function ProgramDetailPage() {
    const params = useParams<{ code: string }>();
    const rawCode = typeof params?.code === "string" ? params.code : "";
    let code = rawCode;
    try {
        code = decodeURIComponent(rawCode);
    } catch {
        /* keep raw value */
    }

    const [phase, setPhase] = useState<Phase>("loading");
    const [pageError, setPageError] = useState<string | null>(null);
    const [program, setProgram] = useState<ProgramSummary | null>(null);
    const [status, setStatus] = useState<ProgramStatus | null>(null);

    const [exams, setExams] = useState<Assessment[]>([]);
    const [examsLoading, setExamsLoading] = useState(false);
    const [examsError, setExamsError] = useState<string | null>(null);

    const [rollNumber, setRollNumber] = useState("");
    const [fullName, setFullName] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    const loadExams = useCallback(async () => {
        setExamsLoading(true);
        setExamsError(null);
        try {
            const res = await fetch(`/api/programs/${encodeURIComponent(code)}/assessments`, { cache: "no-store" });
            if (!res.ok) throw new Error(await readError(res, "Failed to load exams."));
            const data = await res.json();
            setExams(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setExamsError(err?.message || "Failed to load exams.");
        } finally {
            setExamsLoading(false);
        }
    }, [code]);

    const loadProgram = useCallback(async () => {
        if (!code) return;
        setPhase("loading");
        setPageError(null);
        try {
            const [statusRes, programsRes] = await Promise.all([
                fetch(`/api/programs/${encodeURIComponent(code)}/status`, { cache: "no-store" }),
                fetch("/api/programs", { cache: "no-store" }).catch(() => null),
            ]);

            if (statusRes.status === 404 || statusRes.status === 400) {
                setPhase("notFound");
                return;
            }
            if (!statusRes.ok) throw new Error(await readError(statusRes, "Failed to load this program."));

            const statusData: ProgramStatus = await statusRes.json();

            // Program details (name, description, roll example) are optional extras for the header.
            if (programsRes?.ok) {
                const list = await programsRes.json().catch(() => null);
                if (Array.isArray(list)) {
                    const match = (list as ProgramSummary[]).find(
                        (p) => p.code.toUpperCase() === (statusData.programCode || code).toUpperCase()
                    );
                    setProgram(match ?? null);
                }
            }

            setStatus(statusData);
            setPhase("ready");
            if (statusData.registered) loadExams();
        } catch (err: any) {
            setPageError(err?.message || "Failed to load this program.");
            setPhase("error");
        }
    }, [code, loadExams]);

    useEffect(() => {
        loadProgram();
    }, [loadProgram]);

    const handleRegister = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const roll = rollNumber.replace(/\s+/g, "").toUpperCase();
        const name = fullName.trim();
        if (!roll) {
            setFormError("Enter your college roll number.");
            return;
        }
        if (!name) {
            setFormError("Enter your name.");
            return;
        }

        setSubmitting(true);
        setFormError(null);
        try {
            const res = await fetch(`/api/programs/${encodeURIComponent(code)}/register`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ rollNumber: roll, name }),
            });
            if (!res.ok) {
                setFormError(await readError(res, "Registration failed. Check your details and try again."));
                return;
            }
            const data: ProgramStatus = await res.json();
            setStatus(data);
            if (data.registered) loadExams();
        } catch {
            setFormError("Couldn't reach the server. Check your connection and try again.");
        } finally {
            setSubmitting(false);
        }
    };

    const programName = program?.name || code.toUpperCase();
    const backLink = (
        <Link
            href="/programs"
            className="inline-flex items-center gap-1.5 rounded-2xl border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50 transition-all"
        >
            <ChevronLeft className="w-4 h-4" />
            All programs
        </Link>
    );

    if (phase === "loading") {
        return (
            <PortalShell>
                <div className="flex flex-col items-center justify-center py-20 gap-4" aria-busy="true">
                    <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                    <p className="text-sm font-medium text-gray-500 animate-pulse">Opening program...</p>
                </div>
            </PortalShell>
        );
    }

    if (phase === "notFound") {
        return (
            <PortalShell>
                <div className="flex flex-col items-center justify-center py-20 text-center space-y-4">
                    <div className="bg-gray-100 p-4 rounded-full">
                        <FolderX className="w-8 h-8 text-gray-500" />
                    </div>
                    <p className="text-gray-900 font-bold">Program not found</p>
                    <p className="text-sm text-gray-500 max-w-xs">
                        This program doesn&apos;t exist or isn&apos;t open right now.
                    </p>
                    {backLink}
                </div>
            </PortalShell>
        );
    }

    if (phase === "error" || !status) {
        return (
            <PortalShell>
                <div className="flex flex-col items-center justify-center py-20 text-center space-y-4">
                    <div className="bg-rose-50 p-4 rounded-full">
                        <AlertCircle className="w-8 h-8 text-rose-500" />
                    </div>
                    <p className="text-gray-900 font-bold">Failed to load this program</p>
                    <p className="text-sm text-gray-500 max-w-xs">{pageError}</p>
                    <div className="flex items-center gap-3">
                        {backLink}
                        <button
                            onClick={loadProgram}
                            className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all"
                        >
                            Try Again
                        </button>
                    </div>
                </div>
            </PortalShell>
        );
    }

    return (
        <PortalShell>
            <div className="space-y-8">
                <div className={`relative overflow-hidden rounded-[2rem] border p-6 sm:p-8 shadow-xl ${
                    status.registered
                        ? "border-emerald-200 bg-gradient-to-br from-emerald-100 via-teal-50 to-white shadow-emerald-200/60"
                        : "border-amber-200 bg-gradient-to-br from-amber-100 via-orange-50 to-white shadow-amber-200/60"
                }`}>
                    <div className="absolute -right-12 top-0 h-40 w-40 rounded-full bg-white/50 blur-3xl" />
                    <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
                        <div className="flex items-start gap-4">
                            <div className={`flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-3xl text-white shadow-lg ${
                                status.registered
                                    ? "bg-gradient-to-br from-emerald-600 to-teal-400"
                                    : "bg-gradient-to-br from-amber-500 to-orange-400"
                            }`}>
                                {status.registered ? <FolderOpen className="w-7 h-7" /> : <FolderLock className="w-7 h-7" />}
                            </div>
                            <div className="min-w-0">
                                <p className="text-xs font-black uppercase tracking-[0.24em] text-gray-500">
                                    Exam Program · {status.programCode || code.toUpperCase()}
                                </p>
                                <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-gray-950">{programName}</h1>
                                {program?.description && (
                                    <p className="mt-2 max-w-xl text-sm text-gray-600">{program.description}</p>
                                )}
                                {status.registered && (
                                    <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white/80 px-3 py-1 text-sm font-semibold text-emerald-700">
                                        <BadgeCheck className="w-4 h-4" />
                                        Registered as {status.rollNumber}
                                        {status.name ? ` · ${status.name}` : ""}
                                    </p>
                                )}
                            </div>
                        </div>
                        <div>{backLink}</div>
                    </div>
                </div>

                {!status.registered ? (
                    <section className="mx-auto max-w-xl rounded-[1.75rem] border border-gray-200 bg-white p-6 sm:p-8 shadow-sm">
                        <div className="flex items-center gap-3">
                            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
                                <KeyRound className="w-5 h-5" />
                            </div>
                            <div>
                                <h2 className="text-xl font-black text-gray-950">Register to unlock</h2>
                                <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">One-time step</p>
                            </div>
                        </div>
                        <p className="mt-4 text-sm text-gray-600">
                            Enter your college roll number and your name as in college records to unlock this
                            program&apos;s exams.
                        </p>

                        <form onSubmit={handleRegister} className="mt-6 space-y-5" noValidate>
                            <div>
                                <label htmlFor="program-roll-number" className="block text-sm font-semibold text-gray-700">
                                    Roll number
                                </label>
                                <input
                                    id="program-roll-number"
                                    type="text"
                                    value={rollNumber}
                                    onChange={(e) => setRollNumber(e.target.value.toUpperCase())}
                                    placeholder={program?.rollExample || "Your college roll number"}
                                    autoComplete="off"
                                    autoCapitalize="characters"
                                    spellCheck={false}
                                    maxLength={64}
                                    disabled={submitting}
                                    aria-invalid={formError ? true : undefined}
                                    aria-describedby={formError ? "program-register-error" : undefined}
                                    className="mt-1.5 w-full rounded-2xl border border-gray-200 bg-white px-4 py-3 font-mono text-sm uppercase tracking-wide text-gray-900 placeholder-gray-400 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-gray-50"
                                />
                            </div>
                            <div>
                                <label htmlFor="program-full-name" className="block text-sm font-semibold text-gray-700">
                                    Full name
                                </label>
                                <input
                                    id="program-full-name"
                                    type="text"
                                    value={fullName}
                                    onChange={(e) => setFullName(e.target.value)}
                                    placeholder="As in your college records"
                                    autoComplete="name"
                                    maxLength={150}
                                    disabled={submitting}
                                    aria-invalid={formError ? true : undefined}
                                    aria-describedby={formError ? "program-register-error" : undefined}
                                    className="mt-1.5 w-full rounded-2xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-900 placeholder-gray-400 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-gray-50"
                                />
                            </div>

                            {formError && (
                                <div
                                    id="program-register-error"
                                    role="alert"
                                    className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                                >
                                    <AlertCircle className="mt-0.5 w-4 h-4 flex-shrink-0" />
                                    <span>{formError}</span>
                                </div>
                            )}

                            <button
                                type="submit"
                                disabled={submitting}
                                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gray-950 px-4 py-3 text-sm font-black text-white shadow-sm transition-all hover:bg-black disabled:cursor-not-allowed disabled:opacity-70"
                            >
                                {submitting ? (
                                    <>
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                        Checking...
                                    </>
                                ) : (
                                    <>
                                        <Lock className="w-4 h-4" />
                                        Register &amp; unlock exams
                                    </>
                                )}
                            </button>
                        </form>
                    </section>
                ) : (
                    <section className="space-y-4">
                        <div>
                            <p className="text-xs font-black uppercase tracking-[0.24em] text-emerald-600">Exam hall</p>
                            <h2 className="text-2xl font-black text-gray-950">Exams</h2>
                        </div>

                        {examsLoading ? (
                            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5" aria-busy="true" aria-label="Loading exams">
                                {[0, 1, 2].map((i) => (
                                    <div key={i} className="rounded-[1.75rem] border border-gray-200 bg-white p-5 shadow-sm animate-pulse">
                                        <div className="h-5 w-20 rounded-full bg-gray-200" />
                                        <div className="mt-4 h-5 w-3/4 rounded bg-gray-200" />
                                        <div className="mt-3 h-3 w-1/2 rounded bg-gray-100" />
                                        <div className="mt-6 h-10 w-full rounded-2xl bg-gray-100" />
                                    </div>
                                ))}
                            </div>
                        ) : examsError ? (
                            <div className="flex flex-col items-center justify-center rounded-3xl border border-rose-100 bg-white py-14 text-center space-y-4">
                                <AlertCircle className="w-8 h-8 text-rose-500" />
                                <p className="text-sm text-gray-600 max-w-sm">{examsError}</p>
                                <button
                                    onClick={loadExams}
                                    className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all"
                                >
                                    Try Again
                                </button>
                            </div>
                        ) : exams.length === 0 ? (
                            <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-gray-200 bg-white py-20 text-gray-400 gap-3 text-center">
                                <ClipboardList className="w-12 h-12 opacity-30" />
                                <div>
                                    <p className="text-base font-medium text-gray-600">No live exams in this program yet</p>
                                    <p className="text-sm">Check back when your coordinator schedules one.</p>
                                </div>
                            </div>
                        ) : (
                            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                                {exams.map((exam) => {
                                    const state = examState(exam);
                                    const style = stateStyles[state];
                                    return (
                                        <div
                                            key={exam.id}
                                            className="flex flex-col rounded-[1.75rem] border border-gray-200 bg-white p-5 shadow-sm transition-all hover:shadow-xl"
                                        >
                                            <div className="flex items-center justify-between gap-3">
                                                <span className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-bold ${style.badge}`}>
                                                    {style.icon}
                                                    {state}
                                                </span>
                                                {exam.type && (
                                                    <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">{exam.type}</span>
                                                )}
                                            </div>
                                            <h3 className="mt-4 text-lg font-black leading-tight text-gray-950">{exam.title}</h3>
                                            {exam.description && (
                                                <p className="mt-1 text-sm text-gray-500 line-clamp-2">{exam.description}</p>
                                            )}
                                            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600">
                                                <span className="inline-flex items-center gap-1.5">
                                                    <CalendarDays className="w-4 h-4 text-gray-400" />
                                                    {exam.date || "Anytime"}
                                                </span>
                                                <span className="inline-flex items-center gap-1.5">
                                                    <Clock className="w-4 h-4 text-gray-400" />
                                                    {exam.duration} min
                                                </span>
                                            </div>
                                            <div className="mt-5 border-t border-gray-100 pt-4">
                                                {state === "Live" ? (
                                                    <Link
                                                        href={`/exam/${exam.id}`}
                                                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gray-950 px-4 py-3 text-sm font-black text-white shadow-sm transition-all hover:bg-black hover:shadow-lg"
                                                    >
                                                        <Play className="w-4 h-4 fill-white" />
                                                        Start exam
                                                    </Link>
                                                ) : state === "Upcoming" ? (
                                                    <p className="flex items-center justify-center gap-2 rounded-2xl bg-gray-50 px-4 py-3 text-sm font-semibold text-gray-500">
                                                        <Lock className="w-4 h-4" />
                                                        {exam.date ? `Opens on ${exam.date}` : "Not open yet"}
                                                    </p>
                                                ) : (
                                                    <p className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">
                                                        <CheckCircle2 className="w-4 h-4" />
                                                        Submitted
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </section>
                )}
            </div>
        </PortalShell>
    );
}
