package com.rk.dashboard.service;

import com.rk.dashboard.model.ExamSettingsDTO;
import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.QuestionResultDTO;
import com.rk.dashboard.model.SectionResultDTO;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Pure helpers for exams: settings defaults/validation, answer normalisation, grading and section results. */
public final class ExamResults {

    public static final int MAX_SECONDS_PER_QUESTION = 120;
    /** Upper bound for marks per correct answer and for negative marks per wrong answer. */
    public static final double MAX_MARKS = 100;
    static final String DEFAULT_SECTION = "General";

    private ExamResults() {}

    // ══ Settings ══════════════════════════════════════════════════════════

    /**
     * Effective settings: the stored values if any, else defaults (camera on, lockdown on, 5 s per question,
     * solutions shown except for program exams, 10 marks per correct answer, no negative marking — today's
     * behaviour for both kinds of exam).
     */
    public static ExamSettingsDTO effectiveSettings(ExamSettingsDTO stored, boolean programExam) {
        if (stored == null) {
            return new ExamSettingsDTO(true, true, 5, !programExam, Scoring.DEFAULT.marksPerCorrect(),
                    Scoring.DEFAULT.negativeMarksPerWrong());
        }
        return new ExamSettingsDTO(
                stored.cameraProctoring() == null || stored.cameraProctoring(),
                stored.fullscreenLockdown() == null || stored.fullscreenLockdown(),
                stored.minSecondsPerQuestion() == null ? 5 : stored.minSecondsPerQuestion(),
                stored.showSolutions() == null ? !programExam : stored.showSolutions(),
                stored.marksPerCorrect() == null ? Scoring.DEFAULT.marksPerCorrect() : stored.marksPerCorrect(),
                stored.negativeMarksPerWrong() == null ? Scoring.DEFAULT.negativeMarksPerWrong()
                        : stored.negativeMarksPerWrong());
    }

    /** The scoring of effective settings (see {@link #effectiveSettings}). */
    public static Scoring scoringOf(ExamSettingsDTO effective) {
        if (effective == null || effective.marksPerCorrect() == null || effective.negativeMarksPerWrong() == null) {
            return Scoring.DEFAULT;
        }
        return new Scoring(effective.marksPerCorrect(), effective.negativeMarksPerWrong());
    }

    /**
     * Validates a PUT body: the four rules required, minSecondsPerQuestion 0..120; scoring optional (marks per
     * correct above 0, negative marks 0 or more, both at most 100 with up to two decimals). Throws 400.
     */
    public static ExamSettingsDTO validateSettings(ExamSettingsDTO req) {
        if (req == null || req.cameraProctoring() == null || req.fullscreenLockdown() == null
                || req.minSecondsPerQuestion() == null || req.showSolutions() == null) {
            throw new ProgramException(400,
                    "cameraProctoring, fullscreenLockdown, minSecondsPerQuestion and showSolutions are all required.");
        }
        int s = req.minSecondsPerQuestion();
        if (s < 0 || s > MAX_SECONDS_PER_QUESTION) {
            throw new ProgramException(400, "Minimum seconds per question must be between 0 and "
                    + MAX_SECONDS_PER_QUESTION + ".");
        }
        Double mpc = req.marksPerCorrect(), neg = req.negativeMarksPerWrong();
        if (mpc != null && (!(mpc > 0) || mpc > MAX_MARKS || !twoDecimals(mpc))) {
            throw new ProgramException(400, "Marks per correct answer must be more than 0 and at most 100 (up to 2 decimals).");
        }
        if (neg != null && (!(neg >= 0) || neg > MAX_MARKS || !twoDecimals(neg))) {
            throw new ProgramException(400, "Negative marks per wrong answer must be 0 to 100 (up to 2 decimals).");
        }
        return req;
    }

    private static boolean twoDecimals(double v) {
        return Double.isFinite(v) && Math.abs(v * 100 - Math.rint(v * 100)) < 1e-6;
    }

    // ══ Answers and grading ═══════════════════════════════════════════════

    /** "a " → "A"; anything other than A-D → null (unanswered). */
    public static String normalizeAnswer(String raw) {
        if (raw == null) return null;
        String a = raw.trim().toUpperCase(Locale.ROOT);
        return a.length() == 1 && "ABCD".contains(a) ? a : null;
    }

    /** One entry per question of the exam, in question order: the normalised answer or null. Unknown ids are ignored. */
    public static Map<Integer, String> answersPerQuestion(List<QuestionKey> questions, Map<Integer, String> raw) {
        Map<Integer, String> out = new LinkedHashMap<>();
        for (QuestionKey q : questions) out.put(q.id(), raw == null ? null : normalizeAnswer(raw.get(q.id())));
        return out;
    }

    static String sectionOf(QuestionKey q) {
        return sectionName(q.section());
    }

    /** A question's section as shown: trimmed, blank or null → "General". */
    static String sectionName(String raw) {
        return raw == null || raw.isBlank() ? DEFAULT_SECTION : raw.trim();
    }

    /** Distinct sections in order of first appearance. */
    public static List<String> sectionNames(List<QuestionKey> questions) {
        List<String> names = new ArrayList<>();
        for (QuestionKey q : questions) {
            String s = sectionOf(q);
            if (!names.contains(s)) names.add(s);
        }
        return names;
    }

    static boolean isCorrect(QuestionKey q, String answer) {
        return answer != null && q.correctAnswer() != null && answer.equalsIgnoreCase(q.correctAnswer().trim());
    }

    /** Graded attempt with the real answer key in results (hide it with {@link #visibleResults}). */
    public record Graded(int right, int wrong, int unanswered, int total, List<QuestionResultDTO> results,
                         List<SectionResultDTO> sections, Scoring scoring) {
        public double score() {
            return scoring.score(right, wrong);
        }

        public double maxScore() {
            return scoring.maxScore(total);
        }
    }

    /** {@link #grade(List, Map, Scoring)} with the default scoring (10 per correct, no negatives). */
    public static Graded grade(List<QuestionKey> questions, Map<Integer, String> answers) {
        return grade(questions, answers, Scoring.DEFAULT);
    }

    /** Grades normalised answers (question id → A-D or null) against the key with the exam's scoring. */
    public static Graded grade(List<QuestionKey> questions, Map<Integer, String> answers, Scoring scoring) {
        int right = 0, wrong = 0, unanswered = 0;
        List<QuestionResultDTO> results = new ArrayList<>(questions.size());
        Map<String, int[]> sections = new LinkedHashMap<>();   // total, correct, wrong, unanswered
        for (QuestionKey q : questions) {
            String answer = answers == null ? null : normalizeAnswer(answers.get(q.id()));
            String section = sectionOf(q);
            int[] s = sections.computeIfAbsent(section, k -> new int[4]);
            s[0]++;
            boolean correct = isCorrect(q, answer);
            if (answer == null) {
                unanswered++;
                s[3]++;
            } else if (correct) {
                right++;
                s[1]++;
            } else {
                wrong++;
                s[2]++;
            }
            results.add(new QuestionResultDTO(q.id(), answer, keyOf(q), correct, section, q.solution()));
        }
        return new Graded(right, wrong, unanswered, questions.size(), results, sectionResults(sections, scoring), scoring);
    }

    /** {@link #ungraded(List, int, int, Scoring)} with the default scoring. */
    public static Graded ungraded(List<QuestionKey> questions, int right, int wrong) {
        return ungraded(questions, right, wrong, Scoring.DEFAULT);
    }

    /** Results of an attempt whose answers weren't stored: no user answers, sections hold totals only. */
    public static Graded ungraded(List<QuestionKey> questions, int right, int wrong, Scoring scoring) {
        List<QuestionResultDTO> results = new ArrayList<>(questions.size());
        Map<String, int[]> sections = new LinkedHashMap<>();
        for (QuestionKey q : questions) {
            String section = sectionOf(q);
            sections.computeIfAbsent(section, k -> new int[4])[0]++;
            results.add(new QuestionResultDTO(q.id(), null, keyOf(q), false, section, q.solution()));
        }
        int total = questions.size();
        return new Graded(right, wrong, Math.max(0, total - right - wrong), total, results,
                sectionResults(sections, scoring), scoring);
    }

    private static List<SectionResultDTO> sectionResults(Map<String, int[]> sections, Scoring scoring) {
        List<SectionResultDTO> out = new ArrayList<>();
        sections.forEach((name, s) -> out.add(new SectionResultDTO(name, s[0], s[1], s[2], s[3],
                scoring.score(s[1], s[2]))));
        return out;
    }

    private static String keyOf(QuestionKey q) {
        return q.correctAnswer() == null ? null : q.correctAnswer().trim().toUpperCase(Locale.ROOT);
    }

    /** With showSolutions=false every correctAnswer and solution is null; otherwise unchanged. */
    public static List<QuestionResultDTO> visibleResults(Collection<QuestionResultDTO> results, boolean showSolutions) {
        if (showSolutions) return List.copyOf(results);
        return results.stream()
                .map(r -> new QuestionResultDTO(r.questionId(), r.userAnswer(), null, r.isCorrect(), r.section(), null))
                .toList();
    }

    /** v1 percentage text: score / maxScore as a whole percent with a % sign (right / total with default scoring). */
    public static String percentageText(double score, double maxScore) {
        return maxScore > 0 ? Math.round(score / maxScore * 100) + "%" : "0%";
    }

    /** Solution cell text: trimmed (internal newlines kept), at most 4000 chars; null if blank. */
    public static String cleanSolution(String raw) {
        if (raw == null) return null;
        String s = raw.replace("\r\n", "\n").replace('\r', '\n').trim();
        if (s.isEmpty()) return null;
        return s.length() > 4000 ? s.substring(0, 4000) : s;
    }
}
