// Shared types for Exam Programs: roster-gated exam folders (e.g. ITCA) created by admins.
// A program's exams are assessments whose target college equals the program code.

/** Program as a student sees it in the folder list. */
export interface ProgramSummary {
    code: string;
    name: string;
    description: string | null;
    rollExample: string | null;
    registered: boolean;
    /** True while the student is "inside" the exam hall (entered and not yet left). */
    hallOpen: boolean;
}

/** The signed-in student's registration and hall session in one program. */
export interface ProgramStatus {
    programCode: string;
    registered: boolean;
    rollNumber: string | null;
    name: string | null;
    registeredAt: string | null;
    hallOpen: boolean;
}

/** Machine-readable reasons the backend returns with some 4xx errors, next to `error`. */
export type ProgramErrorCode =
    | "EMAIL_VERIFICATION_REQUIRED" // enter: roll+name OK, but the roster's college email isn't verified on this account
    | "NO_EMAIL_ON_RECORD"          // enter: roster row has no email, student must contact the coordinator
    | "HALL_LOCKED"                 // exam list / info / questions: registered but not inside the hall
    | "ALREADY_SUBMITTED"           // program exam: one attempt only
    | "EXAM_NOT_OPEN";              // v4 program exam: info / questions / submit before its opening time

export interface ProgramErrorBody {
    error: string;
    code?: ProgramErrorCode;
    /** Only with EMAIL_VERIFICATION_REQUIRED, e.g. "25*******9@gprec.ac.in". */
    maskedEmail?: string;
}

/** A person allowed to view one program's reports. */
export interface ProgramCoordinator {
    email: string;
    addedAt: string | null;
}

/** One exam (assessment) of a program, for the reports screen. */
export interface ProgramExam {
    id: number;
    title: string;
    date: string | null;
    duration: number;
    questionCount: number;
    attempts: number;
}

/** One roster student's result in one program exam (first attempt counts). */
export interface ProgramResultRow {
    rollNumber: string;
    name: string;
    branch: string | null;
    batch: string | null;
    email: string | null;
    registered: boolean;
    attempted: boolean;
    score: number | null;
    rightAnswers: number | null;
    wrongAnswers: number | null;
    unanswered: number | null;
    totalQuestions: number;
    /** 0–100, one decimal; null when not attempted. */
    percentage: number | null;
    submittedAt: string | null;
    attempts: number;
    /** v3: correct answers per section (empty when not attempted or no stored answers). Absent on older backends. */
    sections?: ProgramRowSection[];
}

/** v3: one student's marks in one section of the exam. */
export interface ProgramRowSection {
    section: string;
    correct: number;
    total: number;
}

/** v3: how the students who attempted the exam answered one question (first attempts with stored answers). */
export interface ProgramQuestionStat {
    questionId: number;
    /** 1-based question number in exam order. */
    number: number;
    section: string;
    /** First 120 characters of the question. */
    text: string;
    correctAnswer: string | null;
    /** Students who chose an option for this question. */
    attempted: number;
    correct: number;
    /** Correct answers as % of students who attempted the exam, one decimal. */
    correctPercent: number;
    optionCounts: { A: number; B: number; C: number; D: number; skipped: number };
}

export interface ProgramResults {
    assessment: {
        id: number; title: string; date: string | null; duration: number; questionCount: number;
        /** v4 (optional): marks the exam is out of (questions × marks per correct answer). */
        maxScore?: number;
    };
    summary: {
        rosterSize: number;
        registered: number;
        attempted: number;
        averagePercentage: number | null;
        highestScore: number | null;
        /** v3 (optional on older backends). */
        lowestScore?: number | null;
        /** v3: attempted students with percentage >= 40. */
        passCount?: number;
    };
    rows: ProgramResultRow[];
    /** v3: the exam's sections in question order. */
    sectionNames?: string[];
    /** v3: per-question analysis. */
    questionStats?: ProgramQuestionStat[];
}

/** Program as an admin manages it. */
export interface ProgramAdmin {
    code: string;
    name: string;
    description: string | null;
    rollPattern: string | null;
    rollExample: string | null;
    active: boolean;
    rosterSize: number;
    registered: number;
    createdAt: string | null;
}

export interface ProgramUpsertRequest {
    code: string;
    name: string;
    description?: string | null;
    rollPattern?: string | null;
    rollExample?: string | null;
    active?: boolean;
}

export interface RosterImportResult {
    rowsRead: number;
    uniqueStudents: number;
    saved: number;
    skippedRows: number[];
    unusualRollNumbers: string[];
    rosterSize: number;
}

export interface ProgramRegistration {
    rollNumber: string;
    rosterName: string;
    enteredName: string;
    userId: string;
    registeredAt: string | null;
}

/** Program codes are uppercase letters, digits, '_' or '-', 2–30 chars. */
export const PROGRAM_CODE_PATTERN = /^[A-Z0-9_-]{2,30}$/;

export function isValidProgramCode(code: string): boolean {
    return PROGRAM_CODE_PATTERN.test(code);
}
