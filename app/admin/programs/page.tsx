"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
    Plus,
    Pencil,
    Upload,
    Users,
    X,
    Loader2,
    FolderLock,
    Info,
    CircleAlert,
    CircleCheck,
    TriangleAlert,
    FileSpreadsheet,
    Calendar,
    RefreshCw,
    Search,
    ShieldCheck,
    Trash2,
    BarChart2,
} from "lucide-react";
import {
    isValidProgramCode,
    ProgramAdmin,
    ProgramCoordinator,
    ProgramRegistration,
    ProgramUpsertRequest,
    RosterImportResult,
} from "@/app/lib/programs";

const inputClass =
    "w-full px-4 py-2.5 border border-gray-200 rounded-xl text-sm text-gray-900 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none transition-all bg-white disabled:bg-gray-50 disabled:text-gray-500";

const EXAMPLE_PATTERN = "^\\d{2}[0-9A-Z]{2}[A-Z][0-9A-Z]\\d{4}$";

interface ProgramForm {
    code: string;
    name: string;
    description: string;
    rollPattern: string;
    rollExample: string;
    active: boolean;
}

const emptyForm: ProgramForm = {
    code: "",
    name: "",
    description: "",
    rollPattern: "",
    rollExample: "",
    active: true,
};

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

function toUpsert(p: ProgramAdmin, overrides: Partial<ProgramUpsertRequest> = {}): ProgramUpsertRequest {
    return {
        code: p.code,
        name: p.name,
        description: p.description || null,
        rollPattern: p.rollPattern || null,
        rollExample: p.rollExample || null,
        active: p.active,
        ...overrides,
    };
}

/** Shared modal shell matching the Assessments page look. */
function Modal({
    title,
    subtitle,
    onClose,
    busy,
    children,
    footer,
    maxWidth = "max-w-2xl",
}: {
    title: string;
    subtitle?: string;
    onClose: () => void;
    busy?: boolean;
    children: React.ReactNode;
    footer?: React.ReactNode;
    maxWidth?: string;
}) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !busy) onClose();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [busy, onClose]);

    return (
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 sm:p-6">
            <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !busy && onClose()} />
            <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="program-modal-title"
                className={`relative bg-white rounded-3xl shadow-2xl w-full ${maxWidth} overflow-hidden flex flex-col max-h-[90vh]`}
            >
                <div className="flex items-start justify-between gap-4 p-6 border-b border-gray-100 bg-gray-50/50">
                    <div className="min-w-0">
                        <h2 id="program-modal-title" className="text-xl font-bold text-gray-900">{title}</h2>
                        {subtitle && <p className="text-sm text-gray-500 mt-0.5 truncate">{subtitle}</p>}
                    </div>
                    <button
                        type="button"
                        onClick={() => !busy && onClose()}
                        aria-label="Close"
                        className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-xl transition-all"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>
                <div className="p-6 overflow-y-auto">{children}</div>
                {footer && (
                    <div className="p-6 border-t border-gray-100 bg-gray-50 flex items-center justify-end gap-3 rounded-b-3xl">
                        {footer}
                    </div>
                )}
            </div>
        </div>
    );
}

function ErrorBanner({ message }: { message: string }) {
    return (
        <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-100 text-sm text-rose-700">
            <CircleAlert className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{message}</span>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Create / Edit program                                               */
/* ------------------------------------------------------------------ */

function ProgramFormModal({
    editing,
    existingCodes,
    onClose,
    onSaved,
}: {
    editing: ProgramAdmin | null;
    existingCodes: string[];
    onClose: () => void;
    onSaved: () => void;
}) {
    const [form, setForm] = useState<ProgramForm>(() =>
        editing
            ? {
                  code: editing.code,
                  name: editing.name,
                  description: editing.description || "",
                  rollPattern: editing.rollPattern || "",
                  rollExample: editing.rollExample || "",
                  active: editing.active,
              }
            : emptyForm
    );
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [codeError, setCodeError] = useState<string | null>(null);

    // Soft check only: the backend validates with Java regex, which differs slightly from JS.
    const patternCheck = useMemo(() => {
        const pattern = form.rollPattern.trim();
        if (!pattern) return null;
        try {
            // Anchored like Java's Matcher.matches(): the whole roll number must match.
            const re = new RegExp(`^(?:${pattern})$`);
            const example = form.rollExample.replace(/\s+/g, "").toUpperCase();
            if (!example) return { ok: true, message: "Pattern looks valid." };
            return re.test(example)
                ? { ok: true, message: `Example "${example}" matches the pattern.` }
                : { ok: false, message: `Example "${example}" does not match the pattern.` };
        } catch {
            return { ok: false, message: "This doesn't look like a valid regular expression. The server will reject it if it can't compile it." };
        }
    }, [form.rollPattern, form.rollExample]);

    const validateCode = (code: string): string | null => {
        if (!code) return "Enter a program code.";
        if (code === "ALL") return '"ALL" is reserved. Choose another code.';
        if (!isValidProgramCode(code)) return "Use 2–30 characters: A–Z, 0–9, '_' or '-'.";
        // The backend upserts by code, so creating with an existing code would overwrite that program.
        if (existingCodes.includes(code)) return `A program with code ${code} already exists. Use Edit instead.`;
        return null;
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);

        const code = form.code.trim().toUpperCase();
        if (!editing) {
            const problem = validateCode(code);
            setCodeError(problem);
            if (problem) return;
        }
        if (!form.name.trim()) {
            setError("Enter a program name.");
            return;
        }

        const payload: ProgramUpsertRequest = {
            code,
            name: form.name.trim(),
            description: form.description.trim() || null,
            rollPattern: form.rollPattern.trim() || null,
            rollExample: form.rollExample.trim() || null,
            active: form.active,
        };

        setSaving(true);
        try {
            const res = await fetch("/api/admin/programs", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            if (!res.ok) {
                setError(await readError(res, "Failed to save the program."));
                return;
            }
            onSaved();
        } catch (err) {
            console.error(err);
            setError("Network error. Please check your connection and try again.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            title={editing ? "Edit Program" : "Create New Program"}
            subtitle={editing ? `${editing.code} · ${editing.name}` : "A roster-gated folder of live exams."}
            onClose={onClose}
            busy={saving}
            footer={
                <>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={saving}
                        className="px-5 py-2.5 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all focus:outline-none"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        form="program-form"
                        disabled={saving}
                        className="flex items-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-all shadow-md shadow-indigo-200 focus:outline-none disabled:opacity-70"
                    >
                        {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                        {saving ? "Saving..." : "Save Program"}
                    </button>
                </>
            }
        >
            <form id="program-form" onSubmit={handleSubmit} className="space-y-5" noValidate>
                {error && <ErrorBanner message={error} />}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div className="space-y-1.5">
                        <label htmlFor="program-code" className="text-sm font-bold text-gray-700">Code</label>
                        <input
                            id="program-code"
                            type="text"
                            value={form.code}
                            disabled={!!editing}
                            maxLength={30}
                            onChange={e => {
                                const code = e.target.value.replace(/\s+/g, "").toUpperCase();
                                setForm({ ...form, code });
                                if (codeError) setCodeError(validateCode(code));
                            }}
                            onBlur={() => !editing && form.code && setCodeError(validateCode(form.code))}
                            aria-invalid={!!codeError}
                            aria-describedby="program-code-help"
                            className={`${inputClass} font-mono uppercase ${codeError ? "border-rose-300" : ""}`}
                            placeholder="e.g. ITCA"
                        />
                        <p id="program-code-help" className={`text-xs ${codeError ? "text-rose-600" : "text-gray-400"}`}>
                            {codeError ||
                                (editing
                                    ? "The code can't be changed once created."
                                    : "Used as the Target College of this program's exams. Can't be changed later.")}
                        </p>
                    </div>

                    <div className="space-y-1.5">
                        <label htmlFor="program-name" className="text-sm font-bold text-gray-700">Name</label>
                        <input
                            id="program-name"
                            type="text"
                            value={form.name}
                            onChange={e => setForm({ ...form, name: e.target.value })}
                            className={inputClass}
                            placeholder="e.g. ITCA Exam Hall"
                        />
                        <p className="text-xs text-gray-400">Shown to students as the folder name.</p>
                    </div>

                    <div className="sm:col-span-2 space-y-1.5">
                        <label htmlFor="program-description" className="text-sm font-bold text-gray-700">Description</label>
                        <textarea
                            id="program-description"
                            rows={3}
                            value={form.description}
                            onChange={e => setForm({ ...form, description: e.target.value })}
                            className={`${inputClass} resize-none`}
                            placeholder="What is this program, and who is it for?"
                        />
                    </div>

                    <div className="sm:col-span-2 space-y-1.5">
                        <label htmlFor="program-pattern" className="text-sm font-bold text-gray-700">
                            Roll number format <span className="font-medium text-gray-400">(optional)</span>
                        </label>
                        <input
                            id="program-pattern"
                            type="text"
                            value={form.rollPattern}
                            onChange={e => setForm({ ...form, rollPattern: e.target.value })}
                            className={`${inputClass} font-mono`}
                            placeholder={EXAMPLE_PATTERN}
                            spellCheck={false}
                            autoComplete="off"
                        />
                        <p className="text-xs text-gray-400">
                            A regular expression, checked against the roll number after spaces are removed and letters are uppercased.
                            Example: <code className="font-mono text-gray-600">{EXAMPLE_PATTERN}</code>. Leave empty to skip the format check.
                        </p>
                        {patternCheck && (
                            <p className={`flex items-center gap-1.5 text-xs font-medium ${patternCheck.ok ? "text-emerald-600" : "text-amber-600"}`}>
                                {patternCheck.ok ? <CircleCheck className="w-3.5 h-3.5" /> : <TriangleAlert className="w-3.5 h-3.5" />}
                                {patternCheck.message}
                            </p>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <label htmlFor="program-example" className="text-sm font-bold text-gray-700">
                            Example roll number <span className="font-medium text-gray-400">(optional)</span>
                        </label>
                        <input
                            id="program-example"
                            type="text"
                            value={form.rollExample}
                            onChange={e => setForm({ ...form, rollExample: e.target.value })}
                            className={`${inputClass} font-mono`}
                            placeholder="e.g. 22BD1A0501"
                            autoComplete="off"
                        />
                        <p className="text-xs text-gray-400">Shown to students when the roll number they type has the wrong format.</p>
                    </div>

                    <div className="space-y-1.5">
                        <span id="program-active-label" className="text-sm font-bold text-gray-700 block">Status</span>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={form.active}
                            aria-labelledby="program-active-label"
                            onClick={() => setForm({ ...form, active: !form.active })}
                            className="flex items-center gap-3 px-4 py-2.5 border border-gray-200 rounded-xl w-full text-left hover:bg-gray-50 transition-all"
                        >
                            <span className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full transition-colors ${form.active ? "bg-emerald-500" : "bg-gray-300"}`}>
                                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${form.active ? "translate-x-4" : "translate-x-0.5"}`} />
                            </span>
                            <span className="text-sm font-medium text-gray-700">
                                {form.active ? "Active — visible to students" : "Inactive — hidden from students"}
                            </span>
                        </button>
                    </div>
                </div>
            </form>
        </Modal>
    );
}

/* ------------------------------------------------------------------ */
/* Roster upload                                                       */
/* ------------------------------------------------------------------ */

function RosterModal({
    program,
    onClose,
    onImported,
}: {
    program: ProgramAdmin;
    onClose: () => void;
    onImported: () => void;
}) {
    const [file, setFile] = useState<File | null>(null);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<RosterImportResult | null>(null);
    const [inputKey, setInputKey] = useState(0);

    const handleUpload = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        if (!file) {
            setError("Choose an Excel file (.xlsx or .xls) first.");
            return;
        }
        if (!/\.(xlsx|xls)$/i.test(file.name)) {
            setError("Only Excel files (.xlsx or .xls) are supported.");
            return;
        }

        const body = new FormData();
        body.append("file", file);

        setUploading(true);
        try {
            const res = await fetch(`/api/admin/programs/${encodeURIComponent(program.code)}/roster`, {
                method: "POST",
                body,
            });
            if (!res.ok) {
                setError(await readError(res, "Failed to import the roster."));
                return;
            }
            const data: RosterImportResult = await res.json();
            setResult(data);
            setFile(null);
            setInputKey(k => k + 1);
            onImported();
        } catch (err) {
            console.error(err);
            setError("Network error. Please check your connection and try again.");
        } finally {
            setUploading(false);
        }
    };

    return (
        <Modal
            title="Upload Roster"
            subtitle={`${program.code} · ${program.name}`}
            onClose={onClose}
            busy={uploading}
            footer={
                <>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={uploading}
                        className="px-5 py-2.5 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all focus:outline-none"
                    >
                        {result ? "Done" : "Cancel"}
                    </button>
                    <button
                        type="submit"
                        form="roster-form"
                        disabled={uploading || !file}
                        className="flex items-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-all shadow-md shadow-indigo-200 focus:outline-none disabled:opacity-60"
                    >
                        {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                        {uploading ? "Importing..." : "Import Roster"}
                    </button>
                </>
            }
        >
            <form id="roster-form" onSubmit={handleUpload} className="space-y-5">
                <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-100 text-sm text-gray-700 space-y-2">
                    <p className="font-bold text-gray-900 flex items-center gap-2">
                        <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                        Expected format
                    </p>
                    <ul className="list-disc pl-5 space-y-1 text-xs text-gray-600">
                        <li>First sheet of the workbook; the first row is the header row.</li>
                        <li>
                            Required columns: <strong>Roll Number</strong> and <strong>Name</strong>. Optional:{" "}
                            <strong>Email</strong>, <strong>Branch</strong>, <strong>Year</strong>, <strong>Batch</strong>.
                        </li>
                        <li>A Google Form responses export works as-is; extra columns are ignored.</li>
                        <li>Re-uploading updates existing students and adds new ones. Nobody is removed.</li>
                    </ul>
                </div>

                {error && <ErrorBanner message={error} />}

                <div className="space-y-1.5">
                    <label htmlFor="roster-file" className="text-sm font-bold text-gray-700">Excel file</label>
                    <input
                        key={inputKey}
                        id="roster-file"
                        type="file"
                        accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                        onChange={e => {
                            setFile(e.target.files?.[0] || null);
                            setError(null);
                        }}
                        disabled={uploading}
                        className="block w-full text-sm text-gray-600 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-sm file:font-bold file:bg-indigo-50 file:text-indigo-600 hover:file:bg-indigo-100 file:cursor-pointer"
                    />
                    <p className="text-xs text-gray-400">
                        Current roster: {result?.rosterSize ?? program.rosterSize} student
                        {(result?.rosterSize ?? program.rosterSize) === 1 ? "" : "s"}.
                    </p>
                </div>

                {result && (
                    <div className="space-y-4" aria-live="polite">
                        <div className="flex items-center gap-2 text-sm font-bold text-emerald-700">
                            <CircleCheck className="w-4 h-4" />
                            Roster imported
                        </div>
                        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            {[
                                { label: "Rows read", value: result.rowsRead },
                                { label: "Unique students", value: result.uniqueStudents },
                                { label: "Saved", value: result.saved },
                                { label: "Roster size", value: result.rosterSize },
                            ].map(s => (
                                <div key={s.label} className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                                    <dt className="text-xs font-bold text-gray-500 uppercase tracking-wide">{s.label}</dt>
                                    <dd className="text-lg font-black text-gray-900 mt-0.5">{s.value}</dd>
                                </div>
                            ))}
                        </dl>

                        {result.skippedRows.length > 0 && (
                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-100 text-sm text-amber-800">
                                <p className="font-bold flex items-center gap-1.5">
                                    <TriangleAlert className="w-4 h-4" />
                                    {result.skippedRows.length} row{result.skippedRows.length === 1 ? "" : "s"} skipped (missing roll number or name)
                                </p>
                                <p className="text-xs mt-1">
                                    Excel row{result.skippedRows.length === 1 ? "" : "s"}: {result.skippedRows.join(", ")}
                                </p>
                            </div>
                        )}

                        {result.unusualRollNumbers.length > 0 && (
                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-100 text-sm text-amber-800">
                                <p className="font-bold flex items-center gap-1.5">
                                    <TriangleAlert className="w-4 h-4" />
                                    {result.unusualRollNumbers.length} roll number{result.unusualRollNumbers.length === 1 ? "" : "s"} don&apos;t match the roll number format
                                </p>
                                <p className="text-xs mt-1">These were imported anyway. Check them for typos.</p>
                                <ul className="mt-2 flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                                    {result.unusualRollNumbers.map(r => (
                                        <li key={r} className="px-2 py-0.5 rounded-md bg-white border border-amber-200 font-mono text-xs">{r}</li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </div>
                )}
            </form>
        </Modal>
    );
}

/* ------------------------------------------------------------------ */
/* Registrations                                                       */
/* ------------------------------------------------------------------ */

function RegistrationsModal({ program, onClose }: { program: ProgramAdmin; onClose: () => void }) {
    const [rows, setRows] = useState<ProgramRegistration[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState("");

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch(`/api/admin/programs/${encodeURIComponent(program.code)}/registrations`, { cache: "no-store" });
            if (!res.ok) {
                setError(await readError(res, "Failed to load registrations."));
                return;
            }
            const data = await res.json();
            setRows(Array.isArray(data) ? data : []);
        } catch (err) {
            console.error(err);
            setError("Network error. Please check your connection and try again.");
        } finally {
            setLoading(false);
        }
    }, [program.code]);

    useEffect(() => {
        load();
    }, [load]);

    const filtered = useMemo(() => {
        const q = query.trim().toUpperCase();
        if (!q) return rows;
        return rows.filter(r =>
            [r.rollNumber, r.rosterName, r.enteredName].some(v => (v || "").toUpperCase().includes(q))
        );
    }, [rows, query]);

    return (
        <Modal
            title="Registrations"
            subtitle={`${program.code} · ${program.name}`}
            onClose={onClose}
            maxWidth="max-w-4xl"
        >
            <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="relative flex-1">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            type="search"
                            value={query}
                            onChange={e => setQuery(e.target.value)}
                            aria-label="Search registrations"
                            placeholder="Search roll number or name..."
                            className={`${inputClass} pl-9`}
                        />
                    </div>
                    <button
                        type="button"
                        onClick={load}
                        disabled={loading}
                        className="flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all disabled:opacity-60"
                    >
                        <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
                        Refresh
                    </button>
                </div>

                {error && <ErrorBanner message={error} />}

                {loading ? (
                    <div className="flex items-center justify-center h-40">
                        <Loader2 className="w-6 h-6 text-indigo-600 animate-spin" />
                    </div>
                ) : !error && rows.length === 0 ? (
                    <div className="text-center py-12 text-sm text-gray-500">
                        <Users className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                        No students have registered for this program yet.
                    </div>
                ) : !error ? (
                    <>
                        <p className="text-xs text-gray-500">
                            {filtered.length === rows.length
                                ? `${rows.length} registered student${rows.length === 1 ? "" : "s"}`
                                : `${filtered.length} of ${rows.length} shown`}
                        </p>
                        <div className="overflow-x-auto border border-gray-100 rounded-2xl">
                            <table className="w-full text-sm">
                                <thead className="bg-gray-50 text-left">
                                    <tr>
                                        <th scope="col" className="px-4 py-3 text-xs font-bold text-gray-500 uppercase tracking-wide">Roll number</th>
                                        <th scope="col" className="px-4 py-3 text-xs font-bold text-gray-500 uppercase tracking-wide">Roster name</th>
                                        <th scope="col" className="px-4 py-3 text-xs font-bold text-gray-500 uppercase tracking-wide">Entered name</th>
                                        <th scope="col" className="px-4 py-3 text-xs font-bold text-gray-500 uppercase tracking-wide">Registered at</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {filtered.map(r => (
                                        <tr key={`${r.rollNumber}-${r.userId}`} className="hover:bg-gray-50/60">
                                            <td className="px-4 py-3 font-mono text-gray-900 whitespace-nowrap">{r.rollNumber}</td>
                                            <td className="px-4 py-3 text-gray-700">{r.rosterName}</td>
                                            <td className="px-4 py-3 text-gray-700">{r.enteredName}</td>
                                            <td className="px-4 py-3 text-gray-500 whitespace-nowrap">{formatDate(r.registeredAt, true)}</td>
                                        </tr>
                                    ))}
                                    {filtered.length === 0 && (
                                        <tr>
                                            <td colSpan={4} className="px-4 py-8 text-center text-gray-500">No registrations match your search.</td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </>
                ) : null}
            </div>
        </Modal>
    );
}

/* ------------------------------------------------------------------ */
/* Coordinators                                                        */
/* ------------------------------------------------------------------ */

const COORDINATOR_EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function toCoordinatorList(data: unknown): ProgramCoordinator[] {
    const list = Array.isArray(data) ? (data as ProgramCoordinator[]) : [];
    return list.filter(c => typeof c?.email === "string").sort((a, b) => a.email.localeCompare(b.email));
}

function CoordinatorsModal({ program, onClose }: { program: ProgramAdmin; onClose: () => void }) {
    const [coordinators, setCoordinators] = useState<ProgramCoordinator[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [email, setEmail] = useState("");
    const [emailError, setEmailError] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const [removing, setRemoving] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const baseUrl = `/api/admin/programs/${encodeURIComponent(program.code)}/coordinators`;

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const res = await fetch(baseUrl, { cache: "no-store" });
            if (!res.ok) {
                setLoadError(await readError(res, "Failed to load coordinators."));
                return;
            }
            setCoordinators(toCoordinatorList(await res.json()));
        } catch (err) {
            console.error(err);
            setLoadError("Network error. Please check your connection and try again.");
        } finally {
            setLoading(false);
        }
    }, [baseUrl]);

    useEffect(() => {
        load();
    }, [load]);

    const validateEmail = (value: string): string | null => {
        const v = value.trim();
        if (!v) return "Enter an email address.";
        if (v.length > 255 || !COORDINATOR_EMAIL_PATTERN.test(v)) return "Enter a valid email address, e.g. tpo@college.ac.in.";
        return null;
    };

    const handleAdd = async (e: React.FormEvent) => {
        e.preventDefault();
        setActionError(null);
        setNotice(null);
        const problem = validateEmail(email);
        setEmailError(problem);
        if (problem) return;

        const normalized = email.trim().toLowerCase();
        setAdding(true);
        try {
            const res = await fetch(baseUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: normalized }),
            });
            if (!res.ok) {
                setActionError(await readError(res, "Failed to add the coordinator."));
                return;
            }
            setCoordinators(toCoordinatorList(await res.json()));
            setEmail("");
            setNotice(`${normalized} can now view this hall's reports after signing in with that verified email.`);
        } catch (err) {
            console.error(err);
            setActionError("Network error. Please check your connection and try again.");
        } finally {
            setAdding(false);
        }
    };

    const handleRemove = async (target: string) => {
        if (!window.confirm(`Remove ${target}? They will no longer see this hall's reports.`)) return;
        setActionError(null);
        setNotice(null);
        setRemoving(target);
        try {
            const res = await fetch(`${baseUrl}?email=${encodeURIComponent(target)}`, { method: "DELETE" });
            if (!res.ok) {
                setActionError(await readError(res, "Failed to remove the coordinator."));
                return;
            }
            setCoordinators(toCoordinatorList(await res.json()));
        } catch (err) {
            console.error(err);
            setActionError("Network error. Please check your connection and try again.");
        } finally {
            setRemoving(null);
        }
    };

    const busy = adding || removing !== null;

    return (
        <Modal title="Coordinators" subtitle={`${program.code} · ${program.name}`} onClose={onClose} busy={busy}>
            <div className="space-y-5">
                <p className="text-sm text-gray-600">
                    Coordinators (for example the college TPO) can view this hall&apos;s roster, registrations and results, and
                    download Excel reports. They sign in to the portal with this email (it must be verified on their account)
                    and open <strong>Hall Reports</strong>. They can&apos;t change anything.
                </p>

                <form onSubmit={handleAdd} noValidate className="space-y-1.5">
                    <label htmlFor="coordinator-email" className="text-sm font-bold text-gray-700">Add coordinator email</label>
                    <div className="flex flex-col sm:flex-row gap-2">
                        <input
                            id="coordinator-email"
                            type="email"
                            value={email}
                            maxLength={255}
                            onChange={e => {
                                setEmail(e.target.value);
                                if (emailError) setEmailError(validateEmail(e.target.value));
                            }}
                            aria-invalid={!!emailError}
                            aria-describedby="coordinator-email-help"
                            placeholder="tpo@college.ac.in"
                            autoComplete="off"
                            disabled={adding}
                            className={`${inputClass} ${emailError ? "border-rose-300" : ""}`}
                        />
                        <button
                            type="submit"
                            disabled={busy}
                            className="flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 transition-all shadow-md shadow-indigo-200 disabled:opacity-60 whitespace-nowrap"
                        >
                            {adding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                            {adding ? "Adding..." : "Add"}
                        </button>
                    </div>
                    <p id="coordinator-email-help" className={`text-xs ${emailError ? "text-rose-600" : "text-gray-400"}`}>
                        {emailError || "Saved in lowercase. Adding an email that is already listed does nothing."}
                    </p>
                </form>

                {actionError && <ErrorBanner message={actionError} />}
                {notice && (
                    <p role="status" className="flex items-start gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-100 text-sm text-emerald-700">
                        <CircleCheck className="w-4 h-4 mt-0.5 flex-shrink-0" />
                        {notice}
                    </p>
                )}

                {loading ? (
                    <div className="flex items-center justify-center h-24">
                        <Loader2 className="w-6 h-6 text-indigo-600 animate-spin" />
                    </div>
                ) : loadError ? (
                    <div className="space-y-3">
                        <ErrorBanner message={loadError} />
                        <button
                            type="button"
                            onClick={load}
                            className="flex items-center gap-2 px-4 py-2 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all"
                        >
                            <RefreshCw className="w-4 h-4" />
                            Try again
                        </button>
                    </div>
                ) : coordinators.length === 0 ? (
                    <p className="text-center py-6 text-sm text-gray-500">No coordinators yet.</p>
                ) : (
                    <ul className="divide-y divide-gray-100 border border-gray-100 rounded-2xl" aria-label="Coordinators">
                        {coordinators.map(c => (
                            <li key={c.email} className="flex items-center justify-between gap-3 px-4 py-3">
                                <div className="min-w-0">
                                    <p className="text-sm font-medium text-gray-900 truncate" title={c.email}>{c.email}</p>
                                    <p className="text-xs text-gray-400">Added {formatDate(c.addedAt, true)}</p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => handleRemove(c.email)}
                                    disabled={busy}
                                    aria-label={`Remove coordinator ${c.email}`}
                                    title="Remove"
                                    className="p-2 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all disabled:opacity-50"
                                >
                                    {removing === c.email ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </Modal>
    );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

type ModalState =
    | { kind: "form"; program: ProgramAdmin | null }
    | { kind: "roster"; program: ProgramAdmin }
    | { kind: "registrations"; program: ProgramAdmin }
    | { kind: "coordinators"; program: ProgramAdmin }
    | null;

export default function AdminPrograms() {
    const [programs, setPrograms] = useState<ProgramAdmin[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [toggleError, setToggleError] = useState<string | null>(null);
    const [togglingCode, setTogglingCode] = useState<string | null>(null);
    const [modal, setModal] = useState<ModalState>(null);

    const fetchPrograms = useCallback(async () => {
        try {
            const res = await fetch("/api/admin/programs", { cache: "no-store" });
            if (!res.ok) {
                setError(await readError(res, "Failed to load programs."));
                return;
            }
            const data = await res.json();
            setPrograms(Array.isArray(data) ? data : []);
            setError(null);
        } catch (err) {
            console.error("Failed to fetch programs:", err);
            setError("Network error. Please check your connection and try again.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchPrograms();
    }, [fetchPrograms]);

    const closeModal = useCallback(() => setModal(null), []);

    const handleToggleActive = async (p: ProgramAdmin) => {
        setToggleError(null);
        setTogglingCode(p.code);
        try {
            const res = await fetch("/api/admin/programs", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(toUpsert(p, { active: !p.active })),
            });
            if (!res.ok) {
                setToggleError(`${p.code}: ${await readError(res, "Failed to update the program.")}`);
                return;
            }
            await fetchPrograms();
        } catch (err) {
            console.error(err);
            setToggleError("Network error. Please check your connection and try again.");
        } finally {
            setTogglingCode(null);
        }
    };

    return (
        <div className="space-y-8">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Exam Programs</h1>
                    <p className="text-sm text-gray-500 mt-0.5">
                        Roster-gated exam folders. Only students on a program&apos;s roster can register and take its exams.
                    </p>
                </div>
                <button
                    onClick={() => setModal({ kind: "form", program: null })}
                    className="flex items-center justify-center gap-2 px-5 py-2.5 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all shadow-sm shadow-indigo-200"
                >
                    <Plus className="w-5 h-5" />
                    New Program
                </button>
            </div>

            {/* Help */}
            <div className="flex items-start gap-3 p-4 rounded-2xl bg-indigo-50/60 border border-indigo-100">
                <Info className="w-5 h-5 text-indigo-600 flex-shrink-0 mt-0.5" />
                <div className="text-sm text-gray-700 space-y-1">
                    <p className="font-bold text-gray-900">Adding exams to a program</p>
                    <p>
                        To add exams to a program, create an assessment on the{" "}
                        <Link href="/admin/assessments" className="font-bold text-indigo-600 hover:underline">Assessments</Link>{" "}
                        page and set <strong>Target College</strong> to the program code (e.g. <code className="font-mono">ITCA</code>).
                        Those exams only appear inside the program&apos;s folder for registered students.
                    </p>
                </div>
            </div>

            {toggleError && <ErrorBanner message={toggleError} />}

            {loading ? (
                <div className="flex items-center justify-center h-64">
                    <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
                </div>
            ) : error ? (
                <div className="space-y-3">
                    <ErrorBanner message={error} />
                    <button
                        type="button"
                        onClick={() => {
                            setLoading(true);
                            fetchPrograms();
                        }}
                        className="flex items-center gap-2 px-4 py-2 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-xl hover:bg-gray-50 transition-all"
                    >
                        <RefreshCw className="w-4 h-4" />
                        Try again
                    </button>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                    {programs.map(p => (
                        <div
                            key={p.code}
                            className="bg-white border border-gray-100 rounded-2xl p-6 hover:border-indigo-200 hover:shadow-md transition-all group relative overflow-hidden shadow-sm flex flex-col"
                        >
                            <div className={`absolute top-0 left-0 w-1 h-full rounded-l-2xl ${p.active ? "bg-indigo-600" : "bg-gray-300"}`} />

                            <div className="flex items-start justify-between gap-3">
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="bg-indigo-50 p-2.5 rounded-xl flex-shrink-0">
                                        <FolderLock className="w-5 h-5 text-indigo-600" />
                                    </div>
                                    <span className="font-mono text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-1 rounded-lg truncate">
                                        {p.code}
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={p.active}
                                    aria-label={`${p.active ? "Deactivate" : "Activate"} ${p.name}`}
                                    title={p.active ? "Active — click to hide from students" : "Inactive — click to show to students"}
                                    disabled={togglingCode === p.code}
                                    onClick={() => handleToggleActive(p)}
                                    className={`flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide px-2.5 py-1 rounded-full border transition-all disabled:opacity-60
                                        ${p.active
                                            ? "bg-emerald-50 text-emerald-600 border-emerald-100 hover:bg-emerald-100"
                                            : "bg-gray-50 text-gray-500 border-gray-200 hover:bg-gray-100"}`}
                                >
                                    {togglingCode === p.code ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                        <span className={`w-1.5 h-1.5 rounded-full ${p.active ? "bg-emerald-500" : "bg-gray-400"}`} />
                                    )}
                                    {p.active ? "Active" : "Inactive"}
                                </button>
                            </div>

                            <div className="mt-4 flex-1">
                                <h3 className="text-base font-bold text-gray-900 group-hover:text-indigo-600 transition-colors tracking-tight line-clamp-2" title={p.name}>
                                    {p.name}
                                </h3>
                                {p.description && (
                                    <p className="text-xs text-gray-500 mt-2 line-clamp-2" title={p.description}>{p.description}</p>
                                )}
                                {p.rollPattern && (
                                    <p className="text-xs text-gray-400 mt-2 truncate" title={p.rollPattern}>
                                        Format: <code className="font-mono text-gray-600">{p.rollPattern}</code>
                                    </p>
                                )}
                            </div>

                            <div className="mt-5 pt-4 border-t border-gray-50 grid grid-cols-2 gap-3">
                                <div>
                                    <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Roster</p>
                                    <p className="text-lg font-black text-gray-900">{p.rosterSize}</p>
                                </div>
                                <div>
                                    <p className="text-xs font-bold text-gray-400 uppercase tracking-wide">Registered</p>
                                    <p className="text-lg font-black text-gray-900">
                                        {p.registered}
                                        {p.rosterSize > 0 && (
                                            <span className="text-xs font-medium text-gray-400 ml-1">
                                                ({Math.round((p.registered / p.rosterSize) * 100)}%)
                                            </span>
                                        )}
                                    </p>
                                </div>
                                <div className="col-span-2 flex items-center gap-1.5 text-xs font-medium text-gray-500">
                                    <Calendar className="w-3.5 h-3.5 text-gray-400" />
                                    Created {formatDate(p.createdAt)}
                                </div>
                            </div>

                            <div className="mt-5 pt-4 border-t border-gray-100 flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setModal({ kind: "form", program: p })}
                                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-gray-600 bg-gray-50 hover:bg-indigo-50 hover:text-indigo-600 rounded-lg transition-all"
                                >
                                    <Pencil className="w-3.5 h-3.5" />
                                    Edit
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setModal({ kind: "roster", program: p })}
                                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-gray-600 bg-gray-50 hover:bg-indigo-50 hover:text-indigo-600 rounded-lg transition-all"
                                >
                                    <Upload className="w-3.5 h-3.5" />
                                    Upload roster
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setModal({ kind: "registrations", program: p })}
                                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-gray-600 bg-gray-50 hover:bg-indigo-50 hover:text-indigo-600 rounded-lg transition-all"
                                >
                                    <Users className="w-3.5 h-3.5" />
                                    Registrations
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setModal({ kind: "coordinators", program: p })}
                                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-gray-600 bg-gray-50 hover:bg-indigo-50 hover:text-indigo-600 rounded-lg transition-all"
                                >
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    Coordinators
                                </button>
                                <Link
                                    href={`/coordinator/${encodeURIComponent(p.code)}`}
                                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-all"
                                >
                                    <BarChart2 className="w-3.5 h-3.5" />
                                    Open reports
                                </Link>
                            </div>
                        </div>
                    ))}

                    <button
                        onClick={() => setModal({ kind: "form", program: null })}
                        className="border-2 border-dashed border-gray-200 rounded-2xl flex flex-col items-center justify-center p-8 gap-4 hover:border-indigo-300 hover:bg-indigo-50/50 transition-all group min-h-[300px]"
                    >
                        <div className="w-14 h-14 rounded-full bg-gray-50 flex items-center justify-center group-hover:scale-110 group-hover:bg-indigo-100 group-hover:shadow-lg group-hover:shadow-indigo-100 transition-all">
                            <Plus className="w-6 h-6 text-gray-400 group-hover:text-indigo-600 transition-colors" />
                        </div>
                        <p className="text-sm font-bold text-gray-400 group-hover:text-indigo-600 transition-colors">
                            {programs.length === 0 ? "Create your first program" : "Create New Program"}
                        </p>
                    </button>
                </div>
            )}

            {modal?.kind === "form" && (
                <ProgramFormModal
                    editing={modal.program}
                    existingCodes={programs.map(p => p.code)}
                    onClose={closeModal}
                    onSaved={() => {
                        setModal(null);
                        fetchPrograms();
                    }}
                />
            )}
            {modal?.kind === "roster" && (
                <RosterModal program={modal.program} onClose={closeModal} onImported={fetchPrograms} />
            )}
            {modal?.kind === "registrations" && (
                <RegistrationsModal program={modal.program} onClose={closeModal} />
            )}
            {modal?.kind === "coordinators" && (
                <CoordinatorsModal program={modal.program} onClose={closeModal} />
            )}
        </div>
    );
}
