"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useUser } from "@clerk/nextjs";
import { isClerkAPIResponseError } from "@clerk/nextjs/errors";
import PortalShell from "@/app/components/PortalShell";
import {
    OpeningTime,
    describeOpening,
    formatCountdown,
    formatExamDate,
    formatOpening,
    parseOpensAt,
    scheduleTimeText,
} from "@/app/lib/exam-format";
import {
    AlertCircle,
    ArrowLeft,
    CalendarDays,
    ChartColumn,
    CheckCircle2,
    ChevronLeft,
    ClipboardList,
    Clock,
    DoorOpen,
    FolderLock,
    FolderOpen,
    FolderX,
    Info,
    KeyRound,
    Loader2,
    Lock,
    LogOut,
    MailCheck,
    Play,
    Radio,
    RotateCw,
} from "lucide-react";
import { ProgramErrorBody, ProgramErrorCode, ProgramStatus, ProgramSummary } from "@/app/lib/programs";
import { Assessment } from "@/app/lib/types";

type Phase = "loading" | "notFound" | "error" | "ready";
type ExamState = "Live" | "Upcoming" | "Attempted";
/** Hall closed: "details" = roll number + name form, "verify" = college email verification. */
type EnterStep = "details" | "verify";
type VerifyStage = "email" | "code";

type ClerkUser = NonNullable<ReturnType<typeof useUser>["user"]>;
type ClerkEmailAddress = ClerkUser["emailAddresses"][number];

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function examState(exam: Assessment): ExamState {
    if (exam.status === "Attempted") return "Attempted";
    if (exam.status === "Upcoming") return "Upcoming";
    return "Live";
}

/** Live countdown on an upcoming exam once it opens within this window. */
const COUNTDOWN_WINDOW_MS = 12 * 60 * 60 * 1000;
/** After the opening time, if the server still says "Upcoming" (device clock ahead), ask again this often… */
const LATE_POLL_MS = 20 * 1000;
/** …for this long; after that the card just shows the opening time (manual refresh still works). */
const LATE_POLL_WINDOW_MS = 15 * 60 * 1000;
/** Longest single timer; far-off openings re-arm in steps (browsers overflow timers past ~24.8 days). */
const MAX_TIMER_MS = 6 * 60 * 60 * 1000;

/** Card line: "30 Dec 2026 · 3:15 PM" from opensAt; older backends: the date (+ the schedule's start time). */
function examWhenText(exam: Assessment, opening: OpeningTime | null): string {
    if (opening) return formatOpening(opening);
    const day = formatExamDate(exam.date);
    if (!day) return "Anytime";
    const time = scheduleTimeText(exam.schedule);
    return time ? `${day} · ${time}` : day;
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

interface ApiError {
    status: number;
    message: string;
    code?: ProgramErrorCode;
    maskedEmail?: string;
}

async function readError(res: Response, fallback: string): Promise<ApiError> {
    const data = (await res.json().catch(() => null)) as Partial<ProgramErrorBody> | null;
    return {
        status: res.status,
        message: typeof data?.error === "string" && data.error ? data.error : fallback,
        code: typeof data?.code === "string" ? data.code : undefined,
        maskedEmail: typeof data?.maskedEmail === "string" ? data.maskedEmail : undefined,
    };
}

/**
 * True when `email` fits the backend's mask (e.g. "25*******4@gprec.ac.in"): same domain, same local-part
 * length, and every unmasked character equal. Returns true when the mask can't be parsed, so a format
 * change on the server never locks students out.
 */
function fitsMask(email: string, mask: string | null): boolean {
    if (!mask) return true;
    const maskAt = mask.lastIndexOf("@");
    const emailAt = email.lastIndexOf("@");
    if (maskAt <= 0 || !mask.includes("*")) return true;
    if (emailAt <= 0) return false;
    const maskLocal = mask.slice(0, maskAt).toLowerCase();
    const maskDomain = mask.slice(maskAt + 1).toLowerCase();
    const local = email.slice(0, emailAt).toLowerCase();
    const domain = email.slice(emailAt + 1).toLowerCase();
    if (domain !== maskDomain || local.length !== maskLocal.length) return false;
    for (let i = 0; i < maskLocal.length; i++) {
        if (maskLocal[i] !== "*" && maskLocal[i] !== local[i]) return false;
    }
    return true;
}

/** Best guess for the college email: "<roll>@<domain of the mask>", used only if it fits the mask. */
function guessCollegeEmail(roll: string, mask: string | null): string {
    if (!mask || !roll) return "";
    const at = mask.lastIndexOf("@");
    if (at <= 0 || !mask.includes("*")) return "";
    const guess = `${roll.toLowerCase()}@${mask.slice(at + 1).toLowerCase()}`;
    return fitsMask(guess, mask) ? guess : "";
}

function describeClerkError(err: unknown, fallback: string): string {
    if (isClerkAPIResponseError(err)) {
        const first = err.errors?.[0];
        const clerkCode = first?.code ?? "";
        if (clerkCode === "form_identifier_exists") {
            return "This email is already used by another portal account. Sign in with that account, or contact your coordinator.";
        }
        if (clerkCode.includes("reverification")) {
            return "For your security, please sign out and sign in again, then verify your college email.";
        }
        if (err.status === 429 || clerkCode === "too_many_requests") {
            return "Too many attempts. Please wait a minute and try again.";
        }
        return first?.longMessage || first?.message || fallback;
    }
    return fallback;
}

const inputClass =
    "mt-1.5 w-full rounded-2xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-900 placeholder-gray-400 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-gray-50";
const primaryButtonClass =
    "flex w-full items-center justify-center gap-2 rounded-2xl bg-gray-950 px-4 py-3 text-sm font-black text-white shadow-sm transition-all hover:bg-black disabled:cursor-not-allowed disabled:opacity-70";
const secondaryButtonClass =
    "inline-flex items-center justify-center gap-1.5 rounded-2xl border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm transition-all hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60";

function ErrorAlert({ id, message }: { id: string; message: string }) {
    return (
        <div
            id={id}
            role="alert"
            className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
            <AlertCircle className="mt-0.5 w-4 h-4 flex-shrink-0" />
            <span>{message}</span>
        </div>
    );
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
    const encodedCode = encodeURIComponent(code);

    const { isLoaded: userLoaded, user } = useUser();

    const [phase, setPhase] = useState<Phase>("loading");
    const [pageError, setPageError] = useState<string | null>(null);
    const [program, setProgram] = useState<ProgramSummary | null>(null);
    const [status, setStatus] = useState<ProgramStatus | null>(null);

    const [exams, setExams] = useState<Assessment[]>([]);
    const [examsLoading, setExamsLoading] = useState(false);
    const [examsError, setExamsError] = useState<string | null>(null);

    // Hall closed: roll number + name.
    const [step, setStep] = useState<EnterStep>("details");
    const [rollNumber, setRollNumber] = useState("");
    const [fullName, setFullName] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [hallNotice, setHallNotice] = useState<string | null>(null);

    // Hall closed: verify the college email (Clerk email code).
    const [verifyStage, setVerifyStage] = useState<VerifyStage>("email");
    const [maskedEmail, setMaskedEmail] = useState<string | null>(null);
    const [collegeEmail, setCollegeEmail] = useState("");
    const [otp, setOtp] = useState("");
    const [sentTo, setSentTo] = useState<string | null>(null);
    const [sendingCode, setSendingCode] = useState(false);
    const [verifyingCode, setVerifyingCode] = useState(false);
    const [verifyError, setVerifyError] = useState<string | null>(null);
    const [verifyInfo, setVerifyInfo] = useState<string | null>(null);
    const emailResourceRef = useRef<ClerkEmailAddress | null>(null);
    const pendingEntryRef = useRef<{ roll: string; name: string } | null>(null);

    // Hall open: leave dialog.
    const [leaveOpen, setLeaveOpen] = useState(false);
    const [leaving, setLeaving] = useState(false);
    const [leaveError, setLeaveError] = useState<string | null>(null);

    const hallOpen = !!status?.registered && !!status?.hallOpen;

    const closeHallLocally = useCallback((notice: string | null) => {
        setStatus((s) => (s ? { ...s, hallOpen: false } : s));
        setExams([]);
        setExamsError(null);
        setStep("details");
        setHallNotice(notice);
    }, []);

    /** `silent` = background refresh (opening time reached): no skeleton, and a failure keeps the list shown. */
    const loadExams = useCallback(async (opts?: { silent?: boolean }) => {
        const silent = opts?.silent === true;
        if (!silent) {
            setExamsLoading(true);
            setExamsError(null);
        }
        try {
            const res = await fetch(`/api/programs/${encodedCode}/assessments`, { cache: "no-store" });
            if (!res.ok) {
                const err = await readError(res, "Failed to load exams.");
                // Not inside the hall (left in another tab, or never entered): back to the enter form.
                if (err.code === "HALL_LOCKED" || err.status === 403) {
                    closeHallLocally(err.message);
                    return;
                }
                throw new Error(err.message);
            }
            const data = await res.json();
            setExams(Array.isArray(data) ? data : []);
            if (silent) setExamsError(null);
        } catch (err: any) {
            if (!silent) setExamsError(err?.message || "Failed to load exams.");
        } finally {
            if (!silent) setExamsLoading(false);
        }
    }, [encodedCode, closeHallLocally]);

    // Opening times of the exams that aren't open yet.
    const upcomingOpenings = useMemo(
        () => exams
            .filter((e) => examState(e) === "Upcoming")
            .map((e) => parseOpensAt(e.opensAt))
            .filter((o): o is OpeningTime => o !== null)
            .map((o) => o.epochMs),
        [exams]
    );

    // Clock for "Opens today at …" and the countdown: every second within the countdown window, else every 30 s.
    const [now, setNow] = useState(() => Date.now());
    const countdownActive = upcomingOpenings.some((t) => t - now <= COUNTDOWN_WINDOW_MS && now - t < LATE_POLL_WINDOW_MS);
    useEffect(() => {
        if (!hallOpen || upcomingOpenings.length === 0) return;
        setNow(Date.now());
        const id = window.setInterval(() => setNow(Date.now()), countdownActive ? 1000 : 30_000);
        return () => window.clearInterval(id);
    }, [hallOpen, upcomingOpenings, countdownActive]);

    // When an opening time passes, reload the list quietly so "Start exam" appears without a manual refresh.
    // If the server still says "Upcoming" (this device's clock runs ahead), ask again every LATE_POLL_MS for a while.
    useEffect(() => {
        if (!hallOpen || upcomingOpenings.length === 0) return;
        let cancelled = false;
        let timer: number | undefined;
        const schedule = () => {
            const t = Date.now();
            const due = upcomingOpenings.some((o) => o <= t && t - o < LATE_POLL_WINDOW_MS);
            const future = upcomingOpenings.filter((o) => o > t);
            let delay: number;
            if (due) delay = LATE_POLL_MS;
            else if (future.length > 0) delay = Math.min(Math.min(...future) - t + 1500, MAX_TIMER_MS);
            else return;
            timer = window.setTimeout(async () => {
                if (cancelled) return;
                const at = Date.now();
                if (upcomingOpenings.some((o) => o <= at && at - o < LATE_POLL_WINDOW_MS)) {
                    await loadExams({ silent: true });
                }
                if (!cancelled) schedule();
            }, delay);
        };
        schedule();
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [hallOpen, upcomingOpenings, loadExams]);

    const loadProgram = useCallback(async () => {
        if (!code) return;
        setPhase("loading");
        setPageError(null);
        try {
            const [statusRes, programsRes] = await Promise.all([
                fetch(`/api/programs/${encodedCode}/status`, { cache: "no-store" }),
                fetch("/api/programs", { cache: "no-store" }).catch(() => null),
            ]);

            if (statusRes.status === 404 || statusRes.status === 400) {
                setPhase("notFound");
                return;
            }
            if (!statusRes.ok) throw new Error((await readError(statusRes, "Failed to load this exam hall.")).message);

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
            if (statusData.registered && statusData.rollNumber) {
                const roll = statusData.rollNumber;
                setRollNumber((prev) => prev || roll);
            }
            setPhase("ready");
            if (statusData.registered && statusData.hallOpen) loadExams();
        } catch (err: any) {
            setPageError(err?.message || "Failed to load this exam hall.");
            setPhase("error");
        }
    }, [code, encodedCode, loadExams]);

    useEffect(() => {
        loadProgram();
    }, [loadProgram]);

    const resetVerification = () => {
        setVerifyStage("email");
        setOtp("");
        setSentTo(null);
        setVerifyError(null);
        setVerifyInfo(null);
        emailResourceRef.current = null;
    };

    /** POST /enter. `fromVerify` = automatic retry right after the email was verified. */
    const enterHall = async (roll: string, name: string, fromVerify = false) => {
        setSubmitting(true);
        setFormError(null);
        try {
            const res = await fetch(`/api/programs/${encodedCode}/enter`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ rollNumber: roll, name }),
            });
            if (!res.ok) {
                const err = await readError(res, "Couldn't enter the exam hall. Check your details and try again.");
                if (err.code === "EMAIL_VERIFICATION_REQUIRED") {
                    pendingEntryRef.current = { roll, name };
                    const mask = err.maskedEmail ?? null;
                    setMaskedEmail(mask);
                    if (fromVerify) {
                        // Verified an address, but not the one on record for this roll number.
                        resetVerification();
                        setVerifyError(
                            `That email isn't the college email on record for ${roll}` +
                            (mask ? ` (${mask})` : "") +
                            ". Verify the email shown here."
                        );
                    } else {
                        resetVerification();
                        setCollegeEmail((prev) => (prev && fitsMask(prev, mask) ? prev : guessCollegeEmail(roll, mask)));
                    }
                    setStep("verify");
                    return;
                }
                // Any other failure (wrong details, NO_EMAIL_ON_RECORD, ...) is shown on the details form.
                setStep("details");
                setFormError(err.message);
                return;
            }
            const data: ProgramStatus = await res.json();
            setStatus(data);
            setStep("details");
            resetVerification();
            pendingEntryRef.current = null;
            setHallNotice(null);
            if (data.registered && data.hallOpen) {
                setFullName("");
                loadExams();
            } else {
                setFormError("Couldn't open the exam hall. Please try again.");
            }
        } catch {
            const message = "Couldn't reach the server. Check your connection and try again.";
            if (fromVerify) setVerifyError(message);
            else setFormError(message);
        } finally {
            setSubmitting(false);
        }
    };

    const handleEnter = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const roll = rollNumber.replace(/\s+/g, "").toUpperCase();
        const name = fullName.trim();
        if (!roll) {
            setFormError("Enter your college roll number.");
            return;
        }
        if (!name) {
            setFormError("Enter your full name.");
            return;
        }
        await enterHall(roll, name);
    };

    const retryPendingEntry = async () => {
        const pending = pendingEntryRef.current;
        if (pending) {
            await enterHall(pending.roll, pending.name, true);
        } else {
            setStep("details");
        }
    };

    const handleSendCode = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const email = collegeEmail.trim().toLowerCase();
        setVerifyInfo(null);
        if (!EMAIL_PATTERN.test(email)) {
            setVerifyError("Enter your full college email address.");
            return;
        }
        if (!fitsMask(email, maskedEmail)) {
            setVerifyError(
                `That isn't the college email on record for this roll number. It looks like ${maskedEmail}.`
            );
            return;
        }
        if (!userLoaded || !user) {
            setVerifyError("Your account is still loading. Please try again in a moment.");
            return;
        }

        setSendingCode(true);
        setVerifyError(null);
        try {
            // Fresh copy, so an address added in an earlier attempt is reused instead of created twice.
            const freshUser = await user.reload().catch(() => user);
            let address = freshUser.emailAddresses.find((a) => a.emailAddress.toLowerCase() === email);
            if (address?.verification?.status === "verified") {
                // Already verified on this account: just enter the hall again.
                await retryPendingEntry();
                return;
            }
            if (!address) address = await user.createEmailAddress({ email });
            await address.prepareVerification({ strategy: "email_code" });
            emailResourceRef.current = address;
            setSentTo(address.emailAddress);
            setOtp("");
            setVerifyStage("code");
        } catch (err) {
            setVerifyError(describeClerkError(err, "Couldn't send the code. Please try again."));
        } finally {
            setSendingCode(false);
        }
    };

    const handleResendCode = async () => {
        const address = emailResourceRef.current;
        if (!address) {
            setVerifyStage("email");
            return;
        }
        setSendingCode(true);
        setVerifyError(null);
        setVerifyInfo(null);
        try {
            await address.prepareVerification({ strategy: "email_code" });
            setOtp("");
            setVerifyInfo(`A new code is on its way to ${address.emailAddress}.`);
        } catch (err) {
            setVerifyError(describeClerkError(err, "Couldn't resend the code. Please try again."));
        } finally {
            setSendingCode(false);
        }
    };

    const handleVerifyCode = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const value = otp.replace(/\s+/g, "");
        setVerifyInfo(null);
        if (!/^\d{6}$/.test(value)) {
            setVerifyError("Enter the 6-digit code from the email.");
            return;
        }
        const address = emailResourceRef.current;
        if (!address) {
            setVerifyStage("email");
            return;
        }

        setVerifyingCode(true);
        setVerifyError(null);
        try {
            const updated = await address.attemptVerification({ code: value });
            if (updated.verification?.status !== "verified") {
                setVerifyError("That code didn't work. Check it, or resend a new code.");
                return;
            }
            emailResourceRef.current = updated;
            await user?.reload().catch(() => undefined);
            await retryPendingEntry();
        } catch (err) {
            setVerifyError(describeClerkError(err, "That code didn't work. Check it, or resend a new code."));
        } finally {
            setVerifyingCode(false);
        }
    };

    const handleLeave = async () => {
        setLeaving(true);
        setLeaveError(null);
        try {
            const res = await fetch(`/api/programs/${encodedCode}/leave`, { method: "POST" });
            if (!res.ok) {
                setLeaveError((await readError(res, "Couldn't leave the exam hall. Please try again.")).message);
                return;
            }
            const data: ProgramStatus = await res.json().catch(() => null);
            if (data) setStatus({ ...data, hallOpen: false });
            if (data?.rollNumber) setRollNumber(data.rollNumber);
            closeHallLocally("You've left the exam hall. Enter your roll number and name to come back in.");
            setFullName("");
            setFormError(null);
            setLeaveOpen(false);
        } catch {
            setLeaveError("Couldn't reach the server. Check your connection and try again.");
        } finally {
            setLeaving(false);
        }
    };

    // Escape closes the leave dialog (unless a leave request is in flight).
    useEffect(() => {
        if (!leaveOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !leaving) setLeaveOpen(false);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [leaveOpen, leaving]);

    const verifyBusy = sendingCode || verifyingCode || submitting;
    const programName = program?.name || code.toUpperCase();
    const backLink = (
        <Link
            href="/programs"
            className="inline-flex items-center gap-1.5 rounded-2xl border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50 transition-all"
        >
            <ChevronLeft className="w-4 h-4" />
            All exam halls
        </Link>
    );

    if (phase === "loading") {
        return (
            <PortalShell>
                <div className="flex flex-col items-center justify-center py-20 gap-4" aria-busy="true">
                    <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
                    <p className="text-sm font-medium text-gray-500 animate-pulse">Opening exam hall...</p>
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
                    <p className="text-gray-900 font-bold">Exam hall not found</p>
                    <p className="text-sm text-gray-500 max-w-xs">
                        This exam hall doesn&apos;t exist or isn&apos;t open right now.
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
                    <p className="text-gray-900 font-bold">Failed to load this exam hall</p>
                    <p className="text-sm text-gray-500 max-w-xs">{pageError}</p>
                    <div className="flex items-center gap-3">
                        {backLink}
                        <button
                            type="button"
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

    const detailsForm = (
        <section
            aria-labelledby="enter-hall-title"
            className="mx-auto max-w-xl rounded-[1.75rem] border border-gray-200 bg-white p-6 sm:p-8 shadow-sm"
        >
            <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
                    <KeyRound className="w-5 h-5" />
                </div>
                <div>
                    <h2 id="enter-hall-title" className="text-xl font-black text-gray-950">Enter the exam hall</h2>
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                        {status.registered ? "Welcome back" : "Roll number + name"}
                    </p>
                </div>
            </div>
            <p className="mt-4 text-sm text-gray-600">
                Enter your college roll number and your full name as in college records. Only you can enter with
                your roll number.
            </p>

            {hallNotice && (
                <div
                    role="status"
                    className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
                >
                    <Info className="mt-0.5 w-4 h-4 flex-shrink-0" />
                    <span>{hallNotice}</span>
                </div>
            )}

            <form onSubmit={handleEnter} className="mt-6 space-y-5" noValidate>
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
                        aria-describedby={formError ? "program-enter-error" : undefined}
                        className={`${inputClass} font-mono uppercase tracking-wide`}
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
                        aria-describedby={formError ? "program-enter-error" : undefined}
                        className={inputClass}
                    />
                </div>

                {formError && <ErrorAlert id="program-enter-error" message={formError} />}

                <button type="submit" disabled={submitting} className={primaryButtonClass}>
                    {submitting ? (
                        <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            Checking...
                        </>
                    ) : (
                        <>
                            <DoorOpen className="w-4 h-4" />
                            Enter hall
                        </>
                    )}
                </button>
            </form>
        </section>
    );

    const verifyCard = (
        <section
            aria-labelledby="verify-email-title"
            className="mx-auto max-w-xl rounded-[1.75rem] border border-gray-200 bg-white p-6 sm:p-8 shadow-sm"
        >
            <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
                    <MailCheck className="w-5 h-5" />
                </div>
                <div>
                    <h2 id="verify-email-title" className="text-xl font-black text-gray-950">Verify your college email</h2>
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">One-time step</p>
                </div>
            </div>
            <p className="mt-4 text-sm text-gray-600">
                To make sure nobody else can use your roll number, verify your college email once. We&apos;ll send a
                6-digit code to it.
            </p>
            {maskedEmail && (
                <p className="mt-3 rounded-2xl border border-gray-100 bg-gray-50 px-4 py-3 text-sm text-gray-600">
                    College email on record
                    {pendingEntryRef.current ? ` for ${pendingEntryRef.current.roll}` : ""}:{" "}
                    <span className="font-mono font-semibold text-gray-900">{maskedEmail}</span>
                </p>
            )}

            {verifyStage === "email" ? (
                <form onSubmit={handleSendCode} className="mt-6 space-y-5" noValidate>
                    <div>
                        <label htmlFor="program-college-email" className="block text-sm font-semibold text-gray-700">
                            College email
                        </label>
                        <input
                            id="program-college-email"
                            type="email"
                            inputMode="email"
                            value={collegeEmail}
                            onChange={(e) => setCollegeEmail(e.target.value)}
                            placeholder={maskedEmail || "you@college.edu"}
                            autoComplete="email"
                            spellCheck={false}
                            maxLength={255}
                            disabled={verifyBusy}
                            aria-invalid={verifyError ? true : undefined}
                            aria-describedby={verifyError ? "program-verify-error" : undefined}
                            className={inputClass}
                        />
                    </div>

                    {verifyError && <ErrorAlert id="program-verify-error" message={verifyError} />}

                    <button type="submit" disabled={verifyBusy || !userLoaded} className={primaryButtonClass}>
                        {verifyBusy ? (
                            <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                {submitting ? "Entering hall..." : "Sending code..."}
                            </>
                        ) : (
                            <>
                                <MailCheck className="w-4 h-4" />
                                Send code
                            </>
                        )}
                    </button>
                </form>
            ) : (
                <form onSubmit={handleVerifyCode} className="mt-6 space-y-5" noValidate>
                    <p className="text-sm text-gray-600" role="status">
                        We sent a 6-digit code to <span className="font-semibold text-gray-900">{sentTo}</span>. It
                        can take a minute to arrive; check your spam folder too.
                    </p>
                    <div>
                        <label htmlFor="program-email-code" className="block text-sm font-semibold text-gray-700">
                            6-digit code
                        </label>
                        <input
                            id="program-email-code"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={otp}
                            onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                            placeholder="123456"
                            autoComplete="one-time-code"
                            maxLength={6}
                            disabled={verifyBusy}
                            aria-invalid={verifyError ? true : undefined}
                            aria-describedby={verifyError ? "program-verify-error" : undefined}
                            className={`${inputClass} font-mono tracking-[0.4em]`}
                        />
                    </div>

                    {verifyError && <ErrorAlert id="program-verify-error" message={verifyError} />}
                    {verifyInfo && (
                        <p role="status" className="flex items-center gap-2 text-sm font-medium text-emerald-700">
                            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                            {verifyInfo}
                        </p>
                    )}

                    <button type="submit" disabled={verifyBusy} className={primaryButtonClass}>
                        {verifyingCode || submitting ? (
                            <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                {submitting ? "Entering hall..." : "Verifying..."}
                            </>
                        ) : (
                            <>
                                <Lock className="w-4 h-4" />
                                Verify &amp; enter hall
                            </>
                        )}
                    </button>
                    <div className="flex flex-wrap items-center justify-center gap-3">
                        <button
                            type="button"
                            onClick={handleResendCode}
                            disabled={verifyBusy}
                            className={secondaryButtonClass}
                        >
                            {sendingCode ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />}
                            {sendingCode ? "Sending..." : "Resend code"}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                resetVerification();
                            }}
                            disabled={verifyBusy}
                            className={secondaryButtonClass}
                        >
                            Use a different email
                        </button>
                    </div>
                </form>
            )}

            <div className="mt-6 border-t border-gray-100 pt-4">
                <button
                    type="button"
                    onClick={() => {
                        resetVerification();
                        setStep("details");
                    }}
                    disabled={verifyBusy}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-500 hover:text-gray-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                    <ArrowLeft className="w-4 h-4" />
                    Back to roll number
                </button>
            </div>
        </section>
    );

    const examsSection = (
        <section className="space-y-4" aria-labelledby="hall-exams-title">
            <div>
                <p className="text-xs font-black uppercase tracking-[0.24em] text-emerald-600">Exam hall</p>
                <h2 id="hall-exams-title" className="text-2xl font-black text-gray-950">Exams</h2>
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
                        type="button"
                        onClick={() => loadExams()}
                        className="px-6 py-2 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition-all"
                    >
                        Try Again
                    </button>
                </div>
            ) : exams.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-gray-200 bg-white py-20 text-gray-400 gap-3 text-center">
                    <ClipboardList className="w-12 h-12 opacity-30" />
                    <div>
                        <p className="text-base font-medium text-gray-600">No live exams in this hall yet</p>
                        <p className="text-sm">Check back when your coordinator schedules one.</p>
                    </div>
                </div>
            ) : (
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {exams.map((exam) => {
                        const state = examState(exam);
                        const style = stateStyles[state];
                        const opening = parseOpensAt(exam.opensAt);
                        const msToOpen = opening ? opening.epochMs - now : null;
                        const legacyDay = formatExamDate(exam.date);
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
                                        {examWhenText(exam, opening)}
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
                                        <div className="rounded-2xl bg-gray-50 px-4 py-3 text-center">
                                            <p className="flex items-center justify-center gap-2 text-sm font-semibold text-gray-600">
                                                <Lock className="w-4 h-4 flex-shrink-0" />
                                                {opening
                                                    ? `Opens ${describeOpening(opening, now)}`
                                                    : legacyDay ? `Opens on ${legacyDay}` : "Not open yet"}
                                            </p>
                                            {msToOpen !== null && msToOpen > 0 && msToOpen <= COUNTDOWN_WINDOW_MS && (
                                                <p className="mt-1 text-sm font-black tabular-nums text-blue-700">
                                                    Starts in {formatCountdown(msToOpen)}
                                                </p>
                                            )}
                                            {msToOpen !== null && msToOpen <= 0 && -msToOpen < LATE_POLL_WINDOW_MS && (
                                                <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700" role="status">
                                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                    Opening now…
                                                </p>
                                            )}
                                        </div>
                                    ) : (
                                        <div className="space-y-2">
                                            <p className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700">
                                                <CheckCircle2 className="w-4 h-4" />
                                                Submitted
                                            </p>
                                            <div className="flex flex-wrap gap-2">
                                                <Link
                                                    href={`/exam/${exam.id}?view=result`}
                                                    aria-label={`View your result for ${exam.title}`}
                                                    className="flex flex-1 basis-36 items-center justify-center gap-2 whitespace-nowrap rounded-2xl border border-emerald-200 bg-white px-4 py-3 text-sm font-black text-emerald-700 shadow-sm transition-all hover:bg-emerald-50"
                                                >
                                                    <ChartColumn className="w-4 h-4" />
                                                    View result
                                                </Link>
                                                {exam.canReattempt && (
                                                    <Link
                                                        href={`/exam/${exam.id}`}
                                                        aria-label={`Attempt ${exam.title} again`}
                                                        className="flex flex-1 basis-36 items-center justify-center gap-2 whitespace-nowrap rounded-2xl bg-gray-950 px-4 py-3 text-sm font-black text-white shadow-sm transition-all hover:bg-black hover:shadow-lg"
                                                    >
                                                        <RotateCw className="w-4 h-4" />
                                                        Attempt again
                                                    </Link>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </section>
    );

    return (
        <PortalShell>
            <div className="space-y-8">
                <div className={`relative overflow-hidden rounded-[2rem] border p-6 sm:p-8 shadow-xl ${
                    hallOpen
                        ? "border-emerald-200 bg-gradient-to-br from-emerald-100 via-teal-50 to-white shadow-emerald-200/60"
                        : "border-amber-200 bg-gradient-to-br from-amber-100 via-orange-50 to-white shadow-amber-200/60"
                }`}>
                    <div className="absolute -right-12 top-0 h-40 w-40 rounded-full bg-white/50 blur-3xl" />
                    <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
                        <div className="flex items-start gap-4">
                            <div className={`flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-3xl text-white shadow-lg ${
                                hallOpen
                                    ? "bg-gradient-to-br from-emerald-600 to-teal-400"
                                    : "bg-gradient-to-br from-amber-500 to-orange-400"
                            }`}>
                                {hallOpen ? <FolderOpen className="w-7 h-7" /> : <FolderLock className="w-7 h-7" />}
                            </div>
                            <div className="min-w-0">
                                <p className="text-xs font-black uppercase tracking-[0.24em] text-gray-500">
                                    Exam Hall · {status.programCode || code.toUpperCase()}
                                </p>
                                <h1 className="mt-1 text-2xl sm:text-3xl font-black tracking-tight text-gray-950">{programName}</h1>
                                {program?.description && (
                                    <p className="mt-2 max-w-xl text-sm text-gray-600">{program.description}</p>
                                )}
                                {hallOpen && (
                                    <p className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white/80 px-3 py-1 text-sm font-semibold text-emerald-700">
                                        <DoorOpen className="w-4 h-4" />
                                        Inside as {status.rollNumber}
                                        {status.name ? ` · ${status.name}` : ""}
                                    </p>
                                )}
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            {backLink}
                            {hallOpen && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setLeaveError(null);
                                        setLeaveOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1.5 rounded-2xl border border-rose-200 bg-white px-4 py-2 text-sm font-semibold text-rose-700 shadow-sm hover:bg-rose-50 transition-all"
                                >
                                    <LogOut className="w-4 h-4" />
                                    Leave exam hall
                                </button>
                            )}
                        </div>
                    </div>
                </div>

                {hallOpen ? examsSection : step === "verify" ? verifyCard : detailsForm}
            </div>

            {leaveOpen && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-gray-950/40 p-4"
                    onClick={() => {
                        if (!leaving) setLeaveOpen(false);
                    }}
                >
                    <div
                        role="alertdialog"
                        aria-modal="true"
                        aria-labelledby="leave-hall-title"
                        aria-describedby="leave-hall-description"
                        className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center gap-3">
                            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
                                <LogOut className="w-5 h-5" />
                            </div>
                            <h2 id="leave-hall-title" className="text-lg font-black text-gray-950">Leave the exam hall?</h2>
                        </div>
                        <p id="leave-hall-description" className="mt-4 text-sm text-gray-600">
                            You&apos;ll need your roll number and name to enter again. Exams you&apos;ve already
                            submitted stay submitted.
                        </p>
                        {leaveError && (
                            <div className="mt-4">
                                <ErrorAlert id="leave-hall-error" message={leaveError} />
                            </div>
                        )}
                        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                            <button
                                type="button"
                                autoFocus
                                onClick={() => setLeaveOpen(false)}
                                disabled={leaving}
                                className={secondaryButtonClass}
                            >
                                Stay in hall
                            </button>
                            <button
                                type="button"
                                onClick={handleLeave}
                                disabled={leaving}
                                className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-rose-600 px-4 py-2 text-sm font-black text-white shadow-sm transition-all hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-70"
                            >
                                {leaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
                                {leaving ? "Leaving..." : "Leave hall"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </PortalShell>
    );
}
