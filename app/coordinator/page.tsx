"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import PortalShell from "@/app/components/PortalShell";
import { AlertCircle, ArrowRight, FileSpreadsheet, FolderLock, ShieldCheck, Users } from "lucide-react";
import type { ProgramAdmin } from "@/app/lib/programs";

export default function CoordinatorHallsPage() {
    const [programs, setPrograms] = useState<ProgramAdmin[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch("/api/coordinator/programs", { cache: "no-store" });
            const data = await res.json().catch(() => null);
            if (!res.ok) throw new Error(data?.error || "Failed to load exam halls.");
            setPrograms(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setError(err?.message || "Failed to load exam halls.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    return (
        <PortalShell>
            <div className="space-y-8">
                <div className="relative overflow-hidden rounded-[2rem] border border-indigo-100 bg-gradient-to-br from-indigo-100 via-sky-50 to-white p-6 sm:p-8 shadow-xl shadow-indigo-100/60">
                    <div className="absolute -right-12 top-0 h-40 w-40 rounded-full bg-white/50 blur-3xl" />
                    <div className="relative max-w-2xl">
                        <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-100 px-3 py-1 text-xs font-black uppercase tracking-[0.24em] text-indigo-700">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Hall Reports
                        </div>
                        <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-gray-950">
                            Exam hall reports
                        </h1>
                        <p className="mt-3 max-w-xl text-sm sm:text-base text-gray-600">
                            See who registered and how every student on the roster scored, then download the
                            results as Excel.
                        </p>
                    </div>
                </div>

                {loading ? (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5" aria-busy="true" aria-label="Loading exam halls">
                        {[0, 1, 2].map(i => (
                            <div key={i} className="rounded-[1.75rem] border border-gray-200 bg-white p-6 shadow-sm animate-pulse">
                                <div className="h-12 w-12 rounded-2xl bg-gray-200" />
                                <div className="mt-5 h-5 w-2/3 rounded bg-gray-200" />
                                <div className="mt-3 h-3 w-full rounded bg-gray-100" />
                                <div className="mt-6 h-6 w-32 rounded-full bg-gray-100" />
                            </div>
                        ))}
                    </div>
                ) : error ? (
                    <div role="alert" className="flex flex-col items-center justify-center rounded-3xl border border-rose-100 bg-white py-16 text-center space-y-4">
                        <div className="bg-rose-50 p-4 rounded-full">
                            <AlertCircle className="w-8 h-8 text-rose-500" />
                        </div>
                        <p className="text-gray-900 font-bold">Failed to load exam halls</p>
                        <p className="text-sm text-gray-500 max-w-xs">{error}</p>
                        <button
                            type="button"
                            onClick={load}
                            className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all"
                        >
                            Try Again
                        </button>
                    </div>
                ) : programs.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-gray-200 bg-white py-20 px-6 text-gray-400 gap-3 text-center">
                        <FileSpreadsheet className="w-12 h-12 opacity-30" />
                        <p className="text-base font-medium text-gray-600 max-w-md">
                            You don&apos;t have access to any exam hall reports. Ask an admin to add your email as a coordinator.
                        </p>
                    </div>
                ) : (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                        {programs.map(p => (
                            <Link
                                key={p.code}
                                href={`/coordinator/${encodeURIComponent(p.code)}`}
                                className="group relative overflow-hidden rounded-[1.75rem] border border-gray-200 bg-white p-6 shadow-sm transition-all hover:-translate-y-1 hover:shadow-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            >
                                <div className="absolute -right-8 -top-8 h-28 w-28 rounded-full bg-indigo-50" />
                                <div className="relative">
                                    <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-lg bg-gradient-to-br from-indigo-600 to-sky-400">
                                        <FolderLock className="w-6 h-6" />
                                    </div>
                                    <p className="mt-4 text-xs font-black uppercase tracking-[0.24em] text-gray-400">{p.code}</p>
                                    <h2 className="mt-1 text-xl font-black leading-tight text-gray-950">{p.name}</h2>
                                    {!p.active && (
                                        <span className="mt-2 inline-block rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 text-xs font-bold text-gray-500">
                                            Inactive
                                        </span>
                                    )}
                                    <dl className="mt-5 grid grid-cols-2 gap-3">
                                        <div>
                                            <dt className="text-xs font-bold text-gray-400 uppercase tracking-wide">Roster</dt>
                                            <dd className="text-lg font-black text-gray-900">{p.rosterSize}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-xs font-bold text-gray-400 uppercase tracking-wide">Registered</dt>
                                            <dd className="text-lg font-black text-gray-900">
                                                {p.registered}
                                                {p.rosterSize > 0 && (
                                                    <span className="text-xs font-medium text-gray-400 ml-1">
                                                        ({Math.round((p.registered / p.rosterSize) * 100)}%)
                                                    </span>
                                                )}
                                            </dd>
                                        </div>
                                    </dl>
                                    <div className="mt-5 flex items-center justify-between gap-3">
                                        <span className="inline-flex items-center gap-1 text-xs font-bold text-gray-500">
                                            <Users className="w-3.5 h-3.5" />
                                            Results &amp; downloads
                                        </span>
                                        <span className="inline-flex items-center gap-1 text-sm font-bold text-indigo-600">
                                            Open reports
                                            <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                                        </span>
                                    </div>
                                </div>
                            </Link>
                        ))}
                    </div>
                )}
            </div>
        </PortalShell>
    );
}
