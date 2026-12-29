export type CollegeLevel = "KMIT" | "CBIT" | "MGIT" | "ALL";

export interface DashboardStats {
    testsTaken: number;
    avgAccuracy: string;
    totalScore: number;
    rank: string;
    todayRight: number;
    todayWrong: number;
    todayAccuracy: string;
}

export interface Assessment {
    id: number;
    title: string;
    type: "ASSESSMENT" | "PRACTICE";
    date: string;
    duration: number;
    schedule: "Anytime" | string;
    status: Filter;
    image?: string;
    description: string;
    college: CollegeLevel;
    module: string;
    submodule: string;
    /** v4 (exam halls): when the exam opens, ISO-8601 with offset, e.g. "2026-12-30T15:15+05:30"; null/absent = no fixed time. */
    opensAt?: string | null;
    /** v4 (exam halls): staff testers may start the exam again after submitting. */
    canReattempt?: boolean;
}

export interface Question {
    id?: number;
    text: string;
    options: string[];
    correctAnswer: string;
    difficulty: "Easy" | "Medium" | "Hard";
    college: CollegeLevel;
    assessmentId?: number;
}

export interface AttemptResult {
    id: number;
    title: string;
    date: string;
    submittedAt: string;
    attempt: number;
    accuracy: string;
    score: number;
    rank: number;
}

export interface StudentStat {
    userId: string;
    fullName: string;
    email: string;
    college: CollegeLevel;
    testsTaken: number;
    totalScore: number;
    avgAccuracy: string;
    rank: string;
}

export interface ResultsData {
    stats: {
        totalScore: number;
        submittedTests: number;
        avgAccuracy: string;
        bestScore: number;
        rank: string;
        testsTaken: number;
    };
    achievements: Array<{
        label: string;
        status: string;
        color: string;
    }>;
    activityFeed: AttemptResult[];
}
export type Filter = "All" | "Upcoming" | "Not Attempted" | "Attempted";

export interface ExamQuestion {
    id: number;
    assessmentId: number;
    section: string;
    text: string;
    optionA: string;
    optionB: string;
    optionC: string;
    optionD: string;
    difficulty: string;
}

/** Per-exam rules (from GET /api/exam/{id}/info `settings`). */
export interface ExamSettings {
    /** Camera + microphone, face and phone detection. */
    cameraProctoring: boolean;
    /** Fullscreen, tab-switch and copy flags. */
    fullscreenLockdown: boolean;
    /** Navigation cooldown between questions; 0 = off. */
    minSecondsPerQuestion: number;
    /** Correct answer + solution shown after submit. */
    showSolutions: boolean;
    /** v4 scoring: marks for a correct answer (10 on older backends). */
    marksPerCorrect: number;
    /** v4 scoring: marks taken off for a wrong answer (0 = no negative marking, the default). */
    negativeMarksPerWrong: number;
}

/** GET /api/exam/{id}/info. `settings` is missing on older backends. */
export interface ExamInfo {
    id: number;
    title: string;
    duration: number;
    /** Set for program (exam hall) exams, which allow one attempt. */
    programCode: string | null;
    settings?: ExamSettings;
    /** v4: staff tester — may open the exam any time and attempt it again. */
    tester?: boolean;
    /** v4: when the exam opens (ISO-8601 with offset), or null. */
    opensAt?: string | null;
}

export interface QuestionResult {
    questionId: number;
    userAnswer: string | null;
    /** null when the exam doesn't show solutions. */
    correctAnswer: string | null;
    isCorrect: boolean;
    section?: string;
    /** Step-by-step solution; null when none was uploaded or solutions are hidden. */
    solution?: string | null;
}

export interface SectionResult {
    section: string;
    total: number;
    correct: number;
    wrong: number;
    unanswered: number;
    score: number;
}

/** One section in the rank analysis: your correct answers next to the class average and the topper. */
export interface RankSectionComparison {
    section: string;
    total: number;
    yourCorrect: number;
    averageCorrect: number;
    topCorrect: number;
}

/** One row of the live top-10 leaderboard (ties share a rank; `you` marks the viewer's own row). */
export interface TopStudent {
    rank: number;
    name: string;
    score: number;
    you: boolean;
}

/** Live standing among everyone who has submitted the exam so far (changes as more students submit). */
export interface RankAnalysis {
    rank: number;
    totalAttempted: number;
    percentile: number;
    /** Marks; may be fractional or negative with negative marking (e.g. 37.75). */
    yourScore: number;
    totalMarks: number;
    topScore: number;
    averageScore: number;
    averagePercentage: number;
    sections: RankSectionComparison[];
    /** v4: up to 10 best students, best first; [] on older backends. */
    topStudents: TopStudent[];
}

export interface ExamSubmitResponse {
    /** Marks; may be fractional or negative with negative marking (e.g. 37.75, -1.25). */
    score: number;
    rightAnswers: number;
    wrongAnswers: number;
    totalQuestions: number;
    percentage: string;
    results: QuestionResult[];
    // v3 fields; optional because older backends omit them.
    attemptId?: number;
    submittedAt?: string;
    unanswered?: number;
    showSolutions?: boolean;
    sections?: SectionResult[];
    /** Rank among students who have submitted; null/absent when unavailable (block is hidden). */
    rankAnalysis?: RankAnalysis | null;
    // v4 scoring fields; optional because older backends omit them (then: 10 per correct, no negatives).
    /** Questions × marksPerCorrect. */
    maxScore?: number;
    marksPerCorrect?: number;
    negativeMarksPerWrong?: number;
}

/** GET /api/exam/{id}/my-result: a stored attempt plus the questions to review it. */
export type MyExamResult = ExamSubmitResponse & {
    questions: ExamQuestion[];
    /** false for old attempts saved before answers were stored: no per-question review. */
    answersAvailable: boolean;
};
