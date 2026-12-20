// Shared types for Exam Programs: roster-gated exam folders (e.g. ITCA) created by admins.
// A program's exams are assessments whose target college equals the program code.

/** Program as a student sees it in the folder list. */
export interface ProgramSummary {
    code: string;
    name: string;
    description: string | null;
    rollExample: string | null;
    registered: boolean;
}

/** The signed-in student's registration in one program. */
export interface ProgramStatus {
    programCode: string;
    registered: boolean;
    rollNumber: string | null;
    name: string | null;
    registeredAt: string | null;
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
