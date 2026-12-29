package com.rk.dashboard.service;

import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.RankAnalysisDTO;
import com.rk.dashboard.model.RankAnalysisDTO.SectionRankDTO;
import com.rk.dashboard.model.RankAnalysisDTO.TopStudentDTO;
import com.rk.dashboard.model.SectionResultDTO;
import com.rk.dashboard.repository.ExamRepository.PoolAttempt;
import com.rk.dashboard.repository.ExamRepository.PoolSectionRow;
import com.rk.dashboard.repository.ExamRepository.RankPool;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Pure rank-analysis maths: the student's own attempt against the other students' pool attempts, plus the top 10. */
public final class RankAnalysis {

    private RankAnalysis() {}

    /** Up to this many rows in {@link RankAnalysisDTO#topStudents()}. */
    static final int TOP_STUDENTS = 10;

    /** The viewer's own entry: its attempt id (orders ties by submission), score and display name. */
    public record You(int attemptId, double score, String name) {}

    private record Entry(int attemptId, double score, String name, boolean you) {}

    /**
     * @param questions            the exam's current questions (question order)
     * @param scoring              the exam's marks (pool scores are computed from right / wrong counts with it)
     * @param you                  the reported attempt (its score already computed with {@code scoring})
     * @param yourSections         the reported attempt's section results (correct per section)
     * @param yourAnswersAvailable whether the reported attempt has usable stored answers; if not, yourCorrect is 0
     *                             everywhere and the attempt is left out of section averages
     * @param others               one attempt per OTHER student (the reporting student is not in it)
     */
    public static RankAnalysisDTO compute(List<QuestionKey> questions, Scoring scoring, You you,
                                          List<SectionResultDTO> yourSections, boolean yourAnswersAvailable,
                                          RankPool others) {
        List<Entry> entries = new ArrayList<>();
        entries.add(new Entry(you.attemptId(), you.score(), you.name(), true));
        for (PoolAttempt a : others.attempts()) {
            entries.add(new Entry(a.attemptId(), scoring.score(a.right(), a.wrong()), a.name(), false));
        }

        int n = entries.size();
        int higher = 0, lower = 0;
        double top = Double.NEGATIVE_INFINITY, sum = 0;
        for (Entry e : entries) {
            if (e.score() > you.score()) higher++;
            if (e.score() < you.score()) lower++;
            top = Math.max(top, e.score());
            sum += e.score();
        }
        double totalMarks = scoring.maxScore(questions.size());
        double average = sum / n;
        return new RankAnalysisDTO(higher + 1, n, ProgramReports.round1(lower * 100.0 / n), you.score(), totalMarks,
                top, Scoring.round2(average),
                totalMarks <= 0 ? 0.0 : ProgramReports.round1(average * 100.0 / totalMarks),
                sections(questions, yourSections, yourAnswersAvailable, others), topStudents(entries));
    }

    /** Best first; within a tie, earlier submission (lower attempt id) first; tied scores share the rank. */
    private static List<TopStudentDTO> topStudents(List<Entry> entries) {
        List<Entry> sorted = new ArrayList<>(entries);
        sorted.sort(Comparator.comparingDouble(Entry::score).reversed().thenComparingInt(Entry::attemptId));
        List<TopStudentDTO> out = new ArrayList<>(Math.min(TOP_STUDENTS, sorted.size()));
        for (int i = 0; i < sorted.size() && i < TOP_STUDENTS; i++) {
            Entry e = sorted.get(i);
            int rank = i > 0 && Double.compare(e.score(), sorted.get(i - 1).score()) == 0 ? out.get(i - 1).rank() : i + 1;
            String name = e.name() == null || e.name().isBlank() ? (e.you() ? "You" : "Student") : e.name().trim();
            out.add(new TopStudentDTO(rank, name, e.score(), e.you()));
        }
        return out;
    }

    static List<SectionRankDTO> sections(List<QuestionKey> questions, List<SectionResultDTO> yourSections,
                                         boolean yourAnswersAvailable, RankPool others) {
        Map<String, Integer> totals = new LinkedHashMap<>();
        for (QuestionKey q : questions) totals.merge(ExamResults.sectionOf(q), 1, Integer::sum);

        Map<String, Integer> yours = new HashMap<>();
        if (yourAnswersAvailable && yourSections != null) {
            for (SectionResultDTO s : yourSections) yours.merge(s.section(), s.correct(), Integer::sum);
        }

        // attempt id → normalised section → correct; only pool attempts with stored answers have an entry
        // (rows of attempts outside the pool, e.g. from a submit between the two queries, are ignored).
        Set<Integer> inPool = new HashSet<>();
        for (PoolAttempt a : others.attempts()) inPool.add(a.attemptId());
        Map<Integer, Map<String, Integer>> pool = new LinkedHashMap<>();
        for (PoolSectionRow r : others.sections()) {
            if (!inPool.contains(r.attemptId())) continue;
            pool.computeIfAbsent(r.attemptId(), k -> new HashMap<>())
                .merge(ExamResults.sectionName(r.section()), r.correct(), Integer::sum);
        }

        List<SectionRankDTO> out = new ArrayList<>(totals.size());
        totals.forEach((name, total) -> {
            int yourCorrect = yours.getOrDefault(name, 0);
            int count = 0, sum = 0, top = 0;
            if (yourAnswersAvailable) {
                count++;
                sum += yourCorrect;
                top = yourCorrect;
            }
            for (Map<String, Integer> attempt : pool.values()) {
                int c = attempt.getOrDefault(name, 0);
                count++;
                sum += c;
                top = Math.max(top, c);
            }
            out.add(new SectionRankDTO(name, total, yourCorrect,
                    count == 0 ? 0.0 : ProgramReports.round1((double) sum / count), top));
        });
        return out;
    }
}
