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

    public static final int MARKS_PER_CORRECT = 10;
    public static final int MAX_SECONDS_PER_QUESTION = 120;
    static final String DEFAULT_SECTION = "General";

    private ExamResults() {}

    // ══ Settings ══════════════════════════════════════════════════════════

    /**
     * Effective settings: the stored row if any, else defaults (camera on, lockdown on, 5 s per question,
     * solutions shown except for program exams — today's behaviour for both kinds of exam).
     */
    public static ExamSettingsDTO effectiveSettings(ExamSettingsDTO stored, boolean programExam) {
        if (stored == null) return new ExamSettingsDTO(true, true, 5, !programExam);
        return new ExamSettingsDTO(
                stored.cameraProctoring() == null || stored.cameraProctoring(),
                stored.fullscreenLockdown() == null || stored.fullscreenLockdown(),
                stored.minSecondsPerQuestion() == null ? 5 : stored.minSecondsPerQuestion(),
                stored.showSolutions() == null ? !programExam : stored.showSolutions());
    }

    /** Validates a PUT body: all four fields required, minSecondsPerQuestion 0..120. Throws 400. */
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
        return req;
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
                         List<SectionResultDTO> sections) {
        public int score() {
            return right * MARKS_PER_CORRECT;
        }
    }

    /** Grades normalised answers (question id → A-D or null) against the key; 10 marks per correct, no negatives. */
    public static Graded grade(List<QuestionKey> questions, Map<Integer, String> answers) {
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
        return new Graded(right, wrong, unanswered, questions.size(), results, sectionResults(sections));
    }

    /** Results of an attempt whose answers weren't stored: no user answers, sections hold totals only. */
    public static Graded ungraded(List<QuestionKey> questions, int right, int wrong) {
        List<QuestionResultDTO> results = new ArrayList<>(questions.size());
        Map<String, int[]> sections = new LinkedHashMap<>();
        for (QuestionKey q : questions) {
            String section = sectionOf(q);
            sections.computeIfAbsent(section, k -> new int[4])[0]++;
            results.add(new QuestionResultDTO(q.id(), null, keyOf(q), false, section, q.solution()));
        }
        int total = questions.size();
        return new Graded(right, wrong, Math.max(0, total - right - wrong), total, results, sectionResults(sections));
    }

    private static List<SectionResultDTO> sectionResults(Map<String, int[]> sections) {
        List<SectionResultDTO> out = new ArrayList<>();
        sections.forEach((name, s) -> out.add(new SectionResultDTO(name, s[0], s[1], s[2], s[3], s[1] * MARKS_PER_CORRECT)));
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

    /** v1 percentage text: whole percent with a % sign. */
    public static String percentageText(int right, int total) {
        return total > 0 ? Math.round((double) right / total * 100) + "%" : "0%";
    }

    /** Solution cell text: trimmed (internal newlines kept), at most 4000 chars; null if blank. */
    public static String cleanSolution(String raw) {
        if (raw == null) return null;
        String s = raw.replace("\r\n", "\n").replace('\r', '\n').trim();
        if (s.isEmpty()) return null;
        return s.length() > 4000 ? s.substring(0, 4000) : s;
    }
}
