// Shared formatting for exam marks, scoring rules and opening times (v4).
// Scores can be fractional or negative with negative marking (e.g. +1 / −0.25 per question).

const MINUS = "\u2212";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Defaults of exams without their own scoring (and of older backends): 10 per correct, no negatives. */
export const DEFAULT_MARKS_PER_CORRECT = 10;
export const DEFAULT_NEGATIVE_MARKS_PER_WRONG = 0;

export interface Scoring {
    marksPerCorrect: number;
    negativeMarksPerWrong: number;
}

/** Marks with at most 2 decimals, trailing zeros dropped and a real minus sign: 40, 37.75, −1.25. */
export function formatMarks(value: number | null | undefined): string {
    if (typeof value !== "number" || !Number.isFinite(value)) return "—";
    const rounded = Math.round(value * 100) / 100;
    const text = String(Number(Math.abs(rounded).toFixed(2)));
    return rounded < 0 ? `${MINUS}${text}` : text;
}

/** Like formatMarks but with a sign on non-zero values: +40, −2.25, 0. */
export function formatSignedMarks(value: number): string {
    const rounded = Math.round(value * 100) / 100;
    if (rounded > 0) return `+${formatMarks(rounded)}`;
    return formatMarks(rounded);
}

/** "mark" for exactly 1, otherwise "marks" (0.25 marks, 10 marks). */
export function marksWord(value: number): string {
    return Math.abs(value) === 1 ? "mark" : "marks";
}

function finite(v: unknown): number | null {
    return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Scoring from any object carrying marksPerCorrect / negativeMarksPerWrong; defaults when missing or invalid. */
export function normalizeScoring(raw: unknown): Scoring {
    const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const mpc = finite(r.marksPerCorrect);
    const neg = finite(r.negativeMarksPerWrong);
    return {
        marksPerCorrect: mpc !== null && mpc > 0 ? mpc : DEFAULT_MARKS_PER_CORRECT,
        negativeMarksPerWrong: neg !== null && neg >= 0 ? neg : DEFAULT_NEGATIVE_MARKS_PER_WRONG,
    };
}

/** Instruction line, e.g. "Each correct answer: +1 mark. Each wrong answer: −0.25 marks. Unanswered: 0." */
export function scoringRuleText({ marksPerCorrect, negativeMarksPerWrong }: Scoring): string {
    const correct = `Each correct answer: +${formatMarks(marksPerCorrect)} ${marksWord(marksPerCorrect)}.`;
    if (negativeMarksPerWrong > 0) {
        return `${correct} Each wrong answer: ${MINUS}${formatMarks(negativeMarksPerWrong)} ${marksWord(negativeMarksPerWrong)}. Unanswered: 0.`;
    }
    return `${correct} No negative marking.`;
}

// ── Opening times ────────────────────────────────────────────────────────

/** A parsed opensAt: the instant plus the wall-clock parts in the exam's own offset (shown as given, not converted). */
export interface OpeningTime {
    epochMs: number;
    year: number;
    month: number; // 1-12
    day: number;
    hour: number;
    minute: number;
    offsetMinutes: number;
    /** false when the exam opens at midnight, i.e. it has a date but no start time. */
    hasTime: boolean;
}

const ISO_WITH_OFFSET = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

export function parseOpensAt(iso: string | null | undefined): OpeningTime | null {
    if (typeof iso !== "string") return null;
    const m = ISO_WITH_OFFSET.exec(iso.trim());
    if (!m) return null;
    const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    const hour = Number(m[4]), minute = Number(m[5]), second = m[6] ? Number(m[6]) : 0;
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
    const off = m[7];
    let offsetMinutes: number;
    let epochMs: number;
    if (!off) {
        // No offset: the device's local time.
        epochMs = new Date(year, month - 1, day, hour, minute, second).getTime();
        offsetMinutes = -new Date(epochMs).getTimezoneOffset();
    } else {
        if (off === "Z") offsetMinutes = 0;
        else {
            const digits = off.slice(1).replace(":", "");
            const sign = off[0] === "-" ? -1 : 1;
            offsetMinutes = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
        }
        epochMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
    }
    if (!Number.isFinite(epochMs)) return null;
    return { epochMs, year, month, day, hour, minute, offsetMinutes, hasTime: hour !== 0 || minute !== 0 };
}

function pad2(n: number): string {
    return String(n).padStart(2, "0");
}

/** "3:15 PM" */
export function formatClock(hour: number, minute: number): string {
    return `${hour % 12 || 12}:${pad2(minute)} ${hour < 12 ? "AM" : "PM"}`;
}

/** "30 Dec 2026" */
export function formatDay(year: number, month: number, day: number): string {
    return `${day} ${MONTHS[month - 1] ?? ""} ${year}`.trim();
}

/** "today at 3:15 PM", "tomorrow at 3:15 PM", "on 31 Dec 2026 at 3:15 PM" (no time part when it opens at midnight). */
export function describeOpening(o: OpeningTime, nowMs: number): string {
    const local = new Date(nowMs + o.offsetMinutes * 60_000);
    const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
    const diffDays = Math.round((Date.UTC(o.year, o.month - 1, o.day) - today) / 86_400_000);
    const dayText = diffDays === 0 ? "today" : diffDays === 1 ? "tomorrow" : `on ${formatDay(o.year, o.month, o.day)}`;
    return o.hasTime ? `${dayText} at ${formatClock(o.hour, o.minute)}` : dayText;
}

/** Card line: "30 Dec 2026 · 3:15 PM" (date only when it opens at midnight). */
export function formatOpening(o: OpeningTime): string {
    const day = formatDay(o.year, o.month, o.day);
    return o.hasTime ? `${day} · ${formatClock(o.hour, o.minute)}` : day;
}

/** "2h 05m", "12m 30s", "45s". */
export function formatCountdown(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}h ${pad2(m)}m`;
    if (m > 0) return `${m}m ${pad2(s)}s`;
    return `${s}s`;
}

/** "2026-12-30" → "30 Dec 2026"; anything else unchanged. */
export function formatExamDate(date: string | null | undefined): string | null {
    if (!date) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
    return m ? formatDay(Number(m[1]), Number(m[2]), Number(m[3])) : date;
}

/** A schedule that is a start time ("15:15", "3:15 PM") → "3:15 PM"; "Anytime" or anything else → null. */
export function scheduleTimeText(schedule: string | null | undefined): string | null {
    if (!schedule) return null;
    const m = /^\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])?\s*$/.exec(schedule);
    if (!m) return null;
    let hour = Number(m[1]);
    const minute = Number(m[2]);
    if (minute > 59) return null;
    if (m[3]) {
        if (hour < 1 || hour > 12) return null;
        const pm = m[3].toUpperCase() === "PM";
        hour = (hour % 12) + (pm ? 12 : 0);
    } else if (hour > 23) {
        return null;
    }
    return formatClock(hour, minute);
}
