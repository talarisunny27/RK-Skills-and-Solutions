"use client";

import { useState, useEffect, useCallback } from "react";
import {
    Plus,
    Calendar,
    Clock,
    Edit2,
    CheckCircle2,
    Layers,
    Layout,
    X,
    Trash2,
    Loader2,
    SlidersHorizontal,
    CircleAlert,
} from "lucide-react";
import { CollegeLevel, Assessment } from "@/app/lib/types";
import {
    ASSESSMENT_MODULES,
    AssessmentModule,
    DEFAULT_ASSESSMENT_MODULE,
    getSubmodulesForModule,
    normalizeAssessmentModule,
} from "@/app/lib/assessment-modules";
import type { ProgramAdmin } from "@/app/lib/programs";
import { normalizeScoring, scoringRuleText } from "@/app/lib/exam-format";

const colleges: CollegeLevel[] = ["KMIT", "CBIT", "MGIT", "ALL"];
const assessmentTypes = ["ASSESSMENT", "PRACTICE"];
const defaultSubmodule = getSubmodulesForModule(DEFAULT_ASSESSMENT_MODULE)[0];

/** Per-exam rules (GET/PUT /api/admin/exam/{id}/settings). */
interface ExamRules {
    cameraProctoring: boolean;
    fullscreenLockdown: boolean;
    minSecondsPerQuestion: number;
    showSolutions: boolean;
    /** v4 scoring (older backends: 10 / 0). */
    marksPerCorrect: number;
    negativeMarksPerWrong: number;
}

/** A marks field: up to 3 digits and up to 2 decimals ("1", "0.25", ".5"; a decimal comma is accepted). */
function parseMarksInput(text: string): number {
    const t = text.trim().replace(",", ".");
    return /^(\d{1,3}(\.\d{1,2})?|\.\d{1,2})$/.test(t) ? Number(t) : NaN;
}

/** Plain ASCII number for an input box: 0.25, 1, 10. */
function marksInputText(value: number): string {
    return String(Math.round(value * 100) / 100);
}

function rulesFromResponse(data: any, fallbackSeconds: number): ExamRules {
    return {
        cameraProctoring: data?.cameraProctoring !== false,
        fullscreenLockdown: data?.fullscreenLockdown !== false,
        minSecondsPerQuestion: Number.isInteger(data?.minSecondsPerQuestion) ? data.minSecondsPerQuestion : fallbackSeconds,
        showSolutions: data?.showSolutions === true,
        ...normalizeScoring(data),
    };
}

function RuleToggle({
    id,
    label,
    description,
    checked,
    disabled,
    onChange,
}: {
    id: string;
    label: string;
    description: string;
    checked: boolean;
    disabled?: boolean;
    onChange: (value: boolean) => void;
}) {
    return (
        <div className="flex items-start justify-between gap-4 py-3">
            <div className="min-w-0">
                <p id={`${id}-label`} className="text-sm font-bold text-gray-800">{label}</p>
                <p id={`${id}-desc`} className="text-xs text-gray-500 mt-0.5">{description}</p>
            </div>
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-labelledby={`${id}-label`}
                aria-describedby={`${id}-desc`}
                disabled={disabled}
                onClick={() => onChange(!checked)}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-60 ${checked ? "bg-indigo-600" : "bg-gray-300"}`}
            >
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-5" : "translate-x-0.5"}`} />
            </button>
        </div>
    );
}

function ExamRulesModal({ assessment, onClose }: { assessment: Assessment; onClose: () => void }) {
    const [rules, setRules] = useState<ExamRules | null>(null);
    const [secondsText, setSecondsText] = useState("");
    const [mpcText, setMpcText] = useState("");
    const [negText, setNegText] = useState("");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);

    const url = `/api/admin/exam/${encodeURIComponent(String(assessment.id))}/settings`;

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch(url, { cache: "no-store" });
            const data = await res.json().catch(() => null);
            if (!res.ok) {
                setError(data?.error || "Failed to load the exam rules.");
                return;
            }
            const next = rulesFromResponse(data, 5);
            setRules(next);
            setSecondsText(String(next.minSecondsPerQuestion));
            setMpcText(marksInputText(next.marksPerCorrect));
            setNegText(marksInputText(next.negativeMarksPerWrong));
        } catch (err) {
            console.error(err);
            setError("Network error. Please check your connection and try again.");
        } finally {
            setLoading(false);
        }
    }, [url]);

    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !saving) onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [saving, onClose]);

    const seconds = /^\d{1,3}$/.test(secondsText.trim()) ? Number(secondsText.trim()) : NaN;
    const secondsError = !Number.isInteger(seconds) || seconds < 0 || seconds > 120 ? "Enter a whole number from 0 to 120." : null;
    const mpc = parseMarksInput(mpcText);
    const mpcError = !(mpc > 0 && mpc <= 100) ? "Enter a number above 0 and up to 100 (at most 2 decimals)." : null;
    const neg = parseMarksInput(negText);
    const negError = !(neg >= 0 && neg <= 100) ? "Enter a number from 0 to 100 (at most 2 decimals)." : null;
    const formInvalid = !!secondsError || !!mpcError || !!negError;

    const update = (patch: Partial<ExamRules>) => {
        setSaved(false);
        setRules(prev => (prev ? { ...prev, ...patch } : prev));
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!rules || formInvalid) return;
        setSaving(true);
        setError(null);
        setSaved(false);
        try {
            const res = await fetch(url, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...rules,
                    minSecondsPerQuestion: seconds,
                    marksPerCorrect: mpc,
                    negativeMarksPerWrong: neg,
                }),
            });
            const data = await res.json().catch(() => null);
            if (!res.ok) {
                setError(data?.error || "Failed to save the exam rules.");
                return;
            }
            if (data && typeof data === "object") {
                // Older backends don't echo scoring: keep what was entered.
                const next = rulesFromResponse(
                    { marksPerCorrect: mpc, negativeMarksPerWrong: neg, ...data },
                    seconds
                );
                setRules(next);
                setSecondsText(String(next.minSecondsPerQuestion));
                setMpcText(marksInputText(next.marksPerCorrect));
                setNegText(marksInputText(next.negativeMarksPerWrong));
            }
            setSaved(true);
        } catch (err) {
            console.error(err);
            setError("Network error. Please check your connection and try again.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 sm:p-6">
            <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !saving && onClose()} />
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="exam-rules-title"
                className="relative bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]"
            >
                <div className="flex items-start justify-between gap-4 p-6 border-b border-gray-100 bg-gray-50/50">
                    <div className="min-w-0">
                        <h2 id="exam-rules-title" className="text-xl font-bold text-gray-900">Exam rules</h2>
                        <p className="text-sm text-gray-500 mt-0.5 truncate" title={assessment.title}>{assessment.title}</p>
                    </div>
                    <button
                        type="button"
                        onClick={() => !saving && onClose()}
                        aria-label="Close"
                        className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-all"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <div className="p-6 overflow-y-auto">
                    {loading ? (
                        <div className="flex items-center justify-center h-40" aria-busy="true" aria-label="Loading exam rules">
                            <Loader2 className="w-6 h-6 text-indigo-600 animate-spin" />
                        </div>
                    ) : !rules ? (
                        <div className="space-y-3">
                            <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700">
                                <CircleAlert className="w-4 h-4 mt-0.5 flex-shrink-0" />
                                <span>{error || "Failed to load the exam rules."}</span>
                            </div>
                            <button
                                type="button"
                                onClick={load}
                                className="px-4 py-2 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all"
                            >
                                Try again
                            </button>
                        </div>
                    ) : (
                        <form id="exam-rules-form" onSubmit={handleSave} noValidate className="space-y-2">
                            <div className="divide-y divide-gray-100">
                                <RuleToggle
                                    id="rule-camera"
                                    label="Camera & microphone proctoring"
                                    description="Students must allow the camera and microphone; face and phone detection run during the test."
                                    checked={rules.cameraProctoring}
                                    disabled={saving}
                                    onChange={v => update({ cameraProctoring: v })}
                                />
                                <RuleToggle
                                    id="rule-fullscreen"
                                    label="Fullscreen lockdown"
                                    description="The test runs in fullscreen; leaving fullscreen, switching tabs or copying is flagged."
                                    checked={rules.fullscreenLockdown}
                                    disabled={saving}
                                    onChange={v => update({ fullscreenLockdown: v })}
                                />
                                <RuleToggle
                                    id="rule-solutions"
                                    label="Show answers & solutions after submit"
                                    description="After submitting, students see the correct option and the step-by-step solution (if uploaded) for every question."
                                    checked={rules.showSolutions}
                                    disabled={saving}
                                    onChange={v => update({ showSolutions: v })}
                                />
                                <div className="py-3 space-y-1.5">
                                    <label htmlFor="rule-seconds" className="text-sm font-bold text-gray-800 block">
                                        Minimum seconds per question (0 = off)
                                    </label>
                                    <input
                                        id="rule-seconds"
                                        type="number"
                                        inputMode="numeric"
                                        min={0}
                                        max={120}
                                        step={1}
                                        value={secondsText}
                                        disabled={saving}
                                        onChange={e => {
                                            setSaved(false);
                                            setSecondsText(e.target.value);
                                        }}
                                        aria-invalid={!!secondsError}
                                        aria-describedby="rule-seconds-help"
                                        className={`w-32 px-4 py-2.5 border rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all ${secondsError ? "border-rose-300" : "border-gray-200"}`}
                                    />
                                    <p id="rule-seconds-help" className={`text-xs ${secondsError ? "text-rose-600" : "text-gray-500"}`}>
                                        {secondsError || "How long a student must stay on a question before moving to another one."}
                                    </p>
                                </div>
                                <fieldset className="py-3 space-y-3" aria-describedby="rule-scoring-help">
                                    <legend className="text-sm font-bold text-gray-800">Scoring</legend>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div className="space-y-1.5">
                                            <label htmlFor="rule-mpc" className="text-xs font-bold text-gray-700 block">
                                                Marks per correct answer
                                            </label>
                                            <input
                                                id="rule-mpc"
                                                type="text"
                                                inputMode="decimal"
                                                autoComplete="off"
                                                value={mpcText}
                                                disabled={saving}
                                                onChange={e => {
                                                    setSaved(false);
                                                    setMpcText(e.target.value);
                                                }}
                                                aria-invalid={!!mpcError}
                                                aria-describedby={mpcError ? "rule-mpc-error" : undefined}
                                                className={`w-32 px-4 py-2.5 border rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all ${mpcError ? "border-rose-300" : "border-gray-200"}`}
                                            />
                                            {mpcError && <p id="rule-mpc-error" className="text-xs text-rose-600">{mpcError}</p>}
                                        </div>
                                        <div className="space-y-1.5">
                                            <label htmlFor="rule-neg" className="text-xs font-bold text-gray-700 block">
                                                Negative marks per wrong answer
                                            </label>
                                            <input
                                                id="rule-neg"
                                                type="text"
                                                inputMode="decimal"
                                                autoComplete="off"
                                                value={negText}
                                                disabled={saving}
                                                onChange={e => {
                                                    setSaved(false);
                                                    setNegText(e.target.value);
                                                }}
                                                aria-invalid={!!negError}
                                                aria-describedby={negError ? "rule-neg-error" : undefined}
                                                className={`w-32 px-4 py-2.5 border rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all ${negError ? "border-rose-300" : "border-gray-200"}`}
                                            />
                                            {negError && <p id="rule-neg-error" className="text-xs text-rose-600">{negError}</p>}
                                        </div>
                                    </div>
                                    <p id="rule-scoring-help" className="text-xs text-gray-500">
                                        {mpcError || negError
                                            ? "Unanswered questions always score 0. Use 0 negative marks for no negative marking."
                                            : `Students see: “${scoringRuleText({ marksPerCorrect: mpc, negativeMarksPerWrong: neg })}”`}
                                    </p>
                                </fieldset>
                            </div>

                            {error && (
                                <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700">
                                    <CircleAlert className="w-4 h-4 mt-0.5 flex-shrink-0" />
                                    <span>{error}</span>
                                </div>
                            )}
                            {saved && (
                                <p role="status" className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-100 text-sm text-emerald-700">
                                    <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                                    Exam rules saved. They apply to students who start the test from now on.
                                </p>
                            )}
                        </form>
                    )}
                </div>

                <div className="p-6 border-t border-gray-100 bg-gray-50 flex items-center justify-end gap-3 rounded-b-3xl">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={saving}
                        className="px-5 py-2.5 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all focus:outline-none"
                    >
                        {saved ? "Done" : "Cancel"}
                    </button>
                    <button
                        type="submit"
                        form="exam-rules-form"
                        disabled={saving || loading || !rules || formInvalid}
                        className="flex items-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-all shadow-md shadow-indigo-200 focus:outline-none disabled:opacity-60"
                    >
                        {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                        {saving ? "Saving..." : "Save rules"}
                    </button>
                </div>
            </div>
        </div>
    );
}

export default function AdminAssessments() {
    const [assessments, setAssessments] = useState<Assessment[]>([]);
    const [dynamicColleges, setDynamicColleges] = useState<string[]>([]);
    const [programs, setPrograms] = useState<ProgramAdmin[]>([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [rulesFor, setRulesFor] = useState<Assessment | null>(null);
    const closeRules = useCallback(() => setRulesFor(null), []);

    // Form state
    const [editingId, setEditingId] = useState<number | null>(null);
    const [formData, setFormData] = useState({
        title: "",
        type: "ASSESSMENT",
        date: new Date().toISOString().split("T")[0],
        duration: 60,
        schedule: "Anytime",
        description: "",
        college: "ALL" as CollegeLevel,
        module: DEFAULT_ASSESSMENT_MODULE,
        submodule: defaultSubmodule,
    });

    const fetchAssessments = async () => {
        try {
            const res = await fetch("/api/admin/assessments");
            if (res.ok) {
                const data = await res.json();
                setAssessments(data);
            }
        } catch (error) {
            console.error("Failed to fetch assessments:", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchAssessments();
        // Both fetches merge into the list, so whichever resolves last doesn't wipe the other.
        fetch("/api/colleges")
            .then(res => res.json())
            .then(data => {
                const incoming: string[] = [...colleges, ...(Array.isArray(data) ? data : [])];
                setDynamicColleges(prev => Array.from(new Set([...prev, ...incoming])));
            })
            .catch(console.error);
        // Exam program codes (e.g. ITCA) are valid Target Colleges: those exams show only inside the program folder.
        fetch("/api/admin/programs")
            .then(res => (res.ok ? res.json() : []))
            .then(data => {
                const list: ProgramAdmin[] = Array.isArray(data) ? data : [];
                setPrograms(list);
                setDynamicColleges(prev => Array.from(new Set([...prev, ...list.map(p => p.code)])));
            })
            .catch(console.error);
    }, []);

    const handleOpenCreate = () => {
        setEditingId(null);
        setFormData({
            title: "",
            type: "ASSESSMENT",
            date: new Date().toISOString().split("T")[0],
            duration: 60,
            schedule: "Anytime",
            description: "",
            college: "ALL",
            module: DEFAULT_ASSESSMENT_MODULE,
            submodule: defaultSubmodule,
        });
        setIsModalOpen(true);
    };

    const handleOpenEdit = (a: Assessment) => {
        const normalizedModule = normalizeAssessmentModule(a.module || DEFAULT_ASSESSMENT_MODULE);
        setEditingId(a.id);
        setFormData({
            title: a.title,
            type: a.type,
            date: a.date,
            duration: a.duration,
            schedule: a.schedule,
            description: a.description || "",
            college: (a.college as CollegeLevel) || "ALL",
            module: normalizedModule,
            submodule: a.submodule || getSubmodulesForModule(normalizedModule)[0],
        });
        setIsModalOpen(true);
    };

    const handleModuleChange = (module: AssessmentModule) => {
        const nextSubmodules = getSubmodulesForModule(module);
        setFormData({
            ...formData,
            module,
            submodule: nextSubmodules[0] || "",
        });
    };

    const handleDelete = async (id: number) => {
        if (!window.confirm("Are you sure you want to delete this assessment? This cannot be undone.")) return;
        
        try {
            const res = await fetch(`/api/admin/assessments/${id}`, { method: "DELETE" });
            if (res.ok) {
                fetchAssessments();
            } else {
                alert("Failed to delete assessment");
            }
        } catch (error) {
            console.error(error);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);

        const url = editingId ? `/api/admin/assessments/${editingId}` : "/api/admin/assessments";
        const method = editingId ? "PUT" : "POST";

        try {
            const res = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData),
            });

            if (res.ok) {
                setIsModalOpen(false);
                fetchAssessments();
            } else {
                const err = await res.json();
                alert(err.error || "Failed to save assessment");
            }
        } catch (error) {
            console.error(error);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-8">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Assessments &amp; Tests</h1>
                    <p className="text-sm text-gray-500 mt-0.5">Schedule and publish tests for specific colleges.</p>
                </div>
                <button
                    onClick={handleOpenCreate}
                    className="flex items-center justify-center gap-2 px-5 py-2.5 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all shadow-sm shadow-indigo-200"
                >
                    <Plus className="w-5 h-5" />
                    New Assessment
                </button>
            </div>

            {/* Loading State */}
            {loading ? (
                <div className="flex items-center justify-center h-64">
                    <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
                </div>
            ) : (
                /* Assessment Grid */
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                    {assessments.map((a) => (
                        <div
                            key={a.id}
                            className="bg-white border border-gray-100 rounded-2xl p-6 hover:border-indigo-200 hover:shadow-md transition-all group relative overflow-hidden shadow-sm flex flex-col"
                        >
                            {/* Accent bar */}
                            <div className="absolute top-0 left-0 w-1 h-full bg-indigo-600 rounded-l-2xl" />

                            <div className="flex items-start justify-between">
                                <div className="bg-indigo-50 p-2.5 rounded-xl">
                                    <Layout className="w-5 h-5 text-indigo-600" />
                                </div>
                                <div className="flex flex-col items-end gap-2">
                                    <div className={`flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest px-2.5 py-1 rounded-full border
                                        ${a.type === 'PRACTICE' ? 'bg-amber-50 text-amber-600 border-amber-100' : 'bg-emerald-50 text-emerald-600 border-emerald-100'}`}>
                                        <CheckCircle2 className="w-3 h-3" />
                                        {a.type}
                                    </div>
                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">{a.status}</span>
                                </div>
                            </div>

                            <div className="mt-4 flex-1">
                                <h3 className="text-base font-bold text-gray-900 group-hover:text-indigo-600 transition-colors tracking-tight line-clamp-2" title={a.title}>
                                    {a.title}
                                </h3>
                                <p className="text-xs text-gray-500 mt-2 line-clamp-2" title={a.description}>{a.description}</p>
                            </div>

                            <div className="mt-5 pt-4 border-t border-gray-50 flex flex-col gap-2.5">
                                <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                                    <div className="flex items-center gap-1.5">
                                        <Calendar className="w-3.5 h-3.5 text-gray-400" />
                                        {a.date}
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <Clock className="w-3.5 h-3.5 text-gray-400" />
                                        {a.duration} mins
                                    </div>
                                </div>
                                <div className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
                                    <Layers className="w-3.5 h-3.5 text-indigo-400" />
                                    College: <span className="text-indigo-600 font-bold">{a.college}</span>
                                </div>
                                <div className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
                                    <Layers className="w-3.5 h-3.5 text-violet-400" />
                                    {a.module} - <span className="text-violet-600 font-bold">{a.submodule}</span>
                                </div>
                            </div>

                            <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between">
                                <span className="text-[10px] font-bold text-gray-400 uppercase">ID: {a.id}</span>
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => setRulesFor(a)}
                                        className="flex items-center gap-1.5 px-2.5 py-2 bg-gray-50 hover:bg-indigo-50 rounded-lg text-xs font-bold text-gray-500 hover:text-indigo-600 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                                        title="Exam rules: proctoring, lockdown, timing, solutions, scoring"
                                    >
                                        <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                                        Exam rules
                                    </button>
                                    <button 
                                        onClick={() => handleOpenEdit(a)}
                                        aria-label={`Edit ${a.title}`}
                                        className="p-2 bg-gray-50 hover:bg-indigo-50 rounded-lg text-gray-400 hover:text-indigo-600 transition-all focus:outline-none"
                                        title="Edit Assessment"
                                    >
                                        <Edit2 className="w-4 h-4" />
                                    </button>
                                    <button 
                                        onClick={() => handleDelete(a.id)}
                                        aria-label={`Delete ${a.title}`}
                                        className="p-2 bg-gray-50 hover:bg-rose-50 rounded-lg text-gray-400 hover:text-rose-600 transition-all focus:outline-none"
                                        title="Delete Assessment"
                                    >
                                        <Trash2 className="w-4 h-4" />
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}

                    {/* Create New Placeholder */}
                    <button
                        onClick={handleOpenCreate}
                        className="border-2 border-dashed border-gray-200 rounded-2xl flex flex-col items-center justify-center p-8 gap-4 hover:border-indigo-300 hover:bg-indigo-50/50 transition-all group min-h-[300px]"
                    >
                        <div className="w-14 h-14 rounded-full bg-gray-50 flex items-center justify-center group-hover:scale-110 group-hover:bg-indigo-100 group-hover:shadow-lg group-hover:shadow-indigo-100 transition-all">
                            <Plus className="w-6 h-6 text-gray-400 group-hover:text-indigo-600 transition-colors" />
                        </div>
                        <p className="text-sm font-bold text-gray-400 group-hover:text-indigo-600 transition-colors">Create New Assessment</p>
                    </button>
                </div>
            )}

            {rulesFor && <ExamRulesModal assessment={rulesFor} onClose={closeRules} />}

            {/* Create/Edit Modal */}
            {isModalOpen && (
                <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 sm:p-6">
                    <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !saving && setIsModalOpen(false)} />
                    
                    <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
                        {/* Header */}
                        <div className="flex items-center justify-between p-6 border-b border-gray-100 bg-gray-50/50">
                            <h2 className="text-xl font-bold text-gray-900">
                                {editingId ? "Edit Assessment" : "Create New Assessment"}
                            </h2>
                            <button 
                                onClick={() => !saving && setIsModalOpen(false)}
                                className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-all"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Form Body */}
                        <div className="p-6 overflow-y-auto">
                            <form id="assessment-form" onSubmit={handleSubmit} className="space-y-5">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                                    <div className="sm:col-span-2 space-y-1.5">
                                        <label className="text-sm font-bold text-gray-700">Title</label>
                                        <input
                                            required
                                            type="text"
                                            value={formData.title}
                                            onChange={e => setFormData({...formData, title: e.target.value})}
                                            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all"
                                            placeholder="e.g. Java Spring Boot Core Assessment"
                                        />
                                    </div>

                                    <div className="space-y-1.5">
                                        <label className="text-sm font-bold text-gray-700">Type</label>
                                        <select
                                            value={formData.type}
                                            onChange={e => setFormData({...formData, type: e.target.value})}
                                            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all bg-white"
                                        >
                                            {assessmentTypes.map(t => <option key={t} value={t}>{t}</option>)}
                                        </select>
                                    </div>

                                    <div className="space-y-1.5">
                                        <label className="text-sm font-bold text-gray-700">Target College</label>
                                        <div className="relative">
                                            <input
                                                required
                                                list="dynamic-colleges"
                                                value={formData.college}
                                                onChange={e => setFormData({...formData, college: e.target.value as CollegeLevel})}
                                                className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all bg-white placeholder:text-gray-300"
                                                placeholder="Select or type a new college..."
                                            />
                                            <datalist id="dynamic-colleges">
                                                {dynamicColleges.map(c => {
                                                    const program = programs.find(p => p.code === c);
                                                    return <option key={c} value={c}>{program ? `${program.name} (exam program)` : c}</option>;
                                                })}
                                            </datalist>
                                        </div>
                                        {(() => {
                                            const typed = formData.college || "";
                                            const program = programs.find(p => p.code === typed.trim().toUpperCase());
                                            if (!program) return null;
                                            return program.code === typed ? (
                                                <p className="text-xs text-indigo-600">
                                                    Exam program: only students registered for {program.name} will see this exam.
                                                </p>
                                            ) : (
                                                <p className="text-xs text-amber-600">
                                                    To target the {program.name} program, enter its code exactly: {program.code}
                                                </p>
                                            );
                                        })()}
                                    </div>

                                    <div className="space-y-1.5">
                                        <label className="text-sm font-bold text-gray-700">Module</label>
                                        <select
                                            value={formData.module}
                                            onChange={e => handleModuleChange(e.target.value as AssessmentModule)}
                                            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all bg-white"
                                        >
                                            {Object.keys(ASSESSMENT_MODULES).map(moduleName => (
                                                <option key={moduleName} value={moduleName}>{moduleName}</option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="space-y-1.5">
                                        <label className="text-sm font-bold text-gray-700">Submodule</label>
                                        <select
                                            value={formData.submodule}
                                            onChange={e => setFormData({...formData, submodule: e.target.value})}
                                            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all bg-white"
                                        >
                                            {getSubmodulesForModule(formData.module).map(submodule => (
                                                <option key={submodule} value={submodule}>{submodule}</option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="space-y-1.5">
                                        <label className="text-sm font-bold text-gray-700">Date</label>
                                        <input
                                            required
                                            type="date"
                                            value={formData.date}
                                            onChange={e => setFormData({...formData, date: e.target.value})}
                                            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all"
                                        />
                                    </div>

                                    <div className="space-y-1.5">
                                        <label className="text-sm font-bold text-gray-700">Duration (minutes)</label>
                                        <input
                                            required
                                            type="number"
                                            min="5"
                                            step="5"
                                            value={formData.duration}
                                            onChange={e => setFormData({...formData, duration: parseInt(e.target.value) || 0})}
                                            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all"
                                        />
                                    </div>

                                    <div className="sm:col-span-2 space-y-1.5">
                                        <label className="text-sm font-bold text-gray-700">Schedule Window</label>
                                        <input
                                            required
                                            type="text"
                                            value={formData.schedule}
                                            onChange={e => setFormData({...formData, schedule: e.target.value})}
                                            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all"
                                            placeholder="e.g. 10:00 AM - 11:30 AM or Anytime"
                                        />
                                    </div>

                                    <div className="sm:col-span-2 space-y-1.5">
                                        <label className="text-sm font-bold text-gray-700">Description</label>
                                        <textarea
                                            rows={3}
                                            value={formData.description}
                                            onChange={e => setFormData({...formData, description: e.target.value})}
                                            className="w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all resize-none"
                                            placeholder="Brief description of what this assessment entails..."
                                        />
                                    </div>
                                </div>
                            </form>
                        </div>

                        {/* Footer */}
                        <div className="p-6 border-t border-gray-100 bg-gray-50 flex items-center justify-end gap-3 rounded-b-3xl">
                            <button
                                type="button"
                                onClick={() => setIsModalOpen(false)}
                                disabled={saving}
                                className="px-5 py-2.5 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all focus:outline-none"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                form="assessment-form"
                                disabled={saving}
                                className="flex items-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-all shadow-md shadow-indigo-200 focus:outline-none disabled:opacity-70"
                            >
                                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                                {saving ? "Saving..." : "Save Assessment"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
