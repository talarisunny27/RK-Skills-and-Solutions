"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PortalShell from "@/app/components/PortalShell";
import {
    AlertCircle,
    ArrowRight,
    BadgeCheck,
    DoorOpen,
    Folder,
    FolderLock,
    FolderOpen,
    Lock,
    ShieldCheck,
} from "lucide-react";
import { ProgramSummary } from "@/app/lib/programs";

export default function ProgramsPage() {
    const [programs, setPrograms] = useState<ProgramSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadPrograms = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch("/api/programs", { cache: "no-store" });
            const data = await res.json().catch(() => null);
            if (!res.ok) throw new Error(data?.error || "Failed to load exam programs.");
            setPrograms(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setError(err?.message || "Failed to load exam programs.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadPrograms();
    }, [loadPrograms]);

    return (
        <PortalShell>
            <div className="space-y-8">
                <div className="relative overflow-hidden rounded-[2rem] border border-amber-200 bg-gradient-to-br from-amber-100 via-orange-50 to-white p-6 sm:p-8 shadow-xl shadow-amber-200/60">
                    <div className="absolute -right-12 top-0 h-40 w-40 rounded-full bg-white/50 blur-3xl" />
                    <div className="absolute bottom-0 right-20 h-28 w-28 rounded-full bg-white/40 blur-2xl" />
                    <div className="relative max-w-2xl">
                        <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-100 px-3 py-1 text-xs font-black uppercase tracking-[0.24em] text-amber-700">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Exam Programs
                        </div>
                        <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-gray-950">
                            Your exam halls,
                            <span className="block text-amber-700">unlocked by roll number.</span>
                        </h1>
                        <p className="mt-3 max-w-xl text-sm sm:text-base text-gray-600">
                            Each folder is the exam hall for one program. Open it and enter with your college roll
                            number and name. The first time, you&apos;ll also verify your college email.
                        </p>
                    </div>
                </div>

                {loading ? (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5" aria-busy="true" aria-label="Loading exam programs">
                        {[0, 1, 2].map((i) => (
                            <div key={i} className="rounded-[1.75rem] border border-gray-200 bg-white p-6 shadow-sm animate-pulse">
                                <div className="h-12 w-12 rounded-2xl bg-gray-200" />
                                <div className="mt-5 h-5 w-2/3 rounded bg-gray-200" />
                                <div className="mt-3 h-3 w-full rounded bg-gray-100" />
                                <div className="mt-2 h-3 w-4/5 rounded bg-gray-100" />
                                <div className="mt-6 h-6 w-32 rounded-full bg-gray-100" />
                            </div>
                        ))}
                    </div>
                ) : error ? (
                    <div className="flex flex-col items-center justify-center rounded-3xl border border-rose-100 bg-white py-16 text-center space-y-4">
                        <div className="bg-rose-50 p-4 rounded-full">
                            <AlertCircle className="w-8 h-8 text-rose-500" />
                        </div>
                        <p className="text-gray-900 font-bold">Failed to load exam programs</p>
                        <p className="text-sm text-gray-500 max-w-xs">{error}</p>
                        <button
                            onClick={loadPrograms}
                            className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all"
                        >
                            Try Again
                        </button>
                    </div>
                ) : programs.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-gray-200 bg-white py-20 text-gray-400 gap-3 text-center">
                        <Folder className="w-12 h-12 opacity-30" />
                        <div>
                            <p className="text-base font-medium text-gray-600">No exam programs are open right now</p>
                            <p className="text-sm">When your coordinator opens a program, it will show up here.</p>
                        </div>
                    </div>
                ) : (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                        {programs.map((program) => {
                            const inHall = program.registered && program.hallOpen;
                            return (
                            <Link
                                key={program.code}
                                href={`/programs/${encodeURIComponent(program.code)}`}
                                className="group relative overflow-hidden rounded-[1.75rem] border border-gray-200 bg-white p-6 shadow-sm transition-all hover:-translate-y-1 hover:shadow-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            >
                                <div className={`absolute -right-8 -top-8 h-28 w-28 rounded-full ${
                                    inHall ? "bg-emerald-50" : program.registered ? "bg-indigo-50" : "bg-amber-50"
                                }`} />
                                <div className="relative">
                                    <div className={`inline-flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-lg ${
                                        inHall
                                            ? "bg-gradient-to-br from-emerald-600 to-teal-400"
                                            : program.registered
                                                ? "bg-gradient-to-br from-indigo-600 to-sky-400"
                                                : "bg-gradient-to-br from-amber-500 to-orange-400"
                                    }`}>
                                        {inHall ? <FolderOpen className="w-6 h-6" /> : <FolderLock className="w-6 h-6" />}
                                    </div>
                                    <p className="mt-4 text-xs font-black uppercase tracking-[0.24em] text-gray-400">{program.code}</p>
                                    <h2 className="mt-1 text-xl font-black leading-tight text-gray-950">{program.name}</h2>
                                    <p className="mt-2 text-sm text-gray-500 line-clamp-3">
                                        {program.description || "Live exams for this program."}
                                    </p>
                                    <div className="mt-5 flex items-center justify-between gap-3">
                                        {inHall ? (
                                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                                                <DoorOpen className="w-3.5 h-3.5" />
                                                In hall
                                            </span>
                                        ) : program.registered ? (
                                            <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
                                                <BadgeCheck className="w-3.5 h-3.5" />
                                                Registered · enter hall
                                            </span>
                                        ) : (
                                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700">
                                                <Lock className="w-3.5 h-3.5" />
                                                Registration required
                                            </span>
                                        )}
                                        <span className="inline-flex items-center gap-1 text-sm font-bold text-indigo-600">
                                            Open
                                            <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                                        </span>
                                    </div>
                                </div>
                            </Link>
                            );
                        })}
                    </div>
                )}
            </div>
        </PortalShell>
    );
}
