package com.rk.dashboard.service;

import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.RankAnalysisDTO;
import com.rk.dashboard.model.RankAnalysisDTO.SectionRankDTO;
import com.rk.dashboard.model.SectionResultDTO;
import com.rk.dashboard.repository.ExamRepository.PoolAttempt;
import com.rk.dashboard.repository.ExamRepository.PoolSectionRow;
import com.rk.dashboard.repository.ExamRepository.RankPool;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Pure rank-analysis maths: the student's own attempt against the other students' pool attempts. */
public final class RankAnalysis {

    private RankAnalysis() {}

    /**
     * @param questions            the exam's current questions (question order)
     * @param yourScore            the reported attempt's score
     * @param yourSections         the reported attempt's section results (correct per section)
     * @param yourAnswersAvailable whether the reported attempt has usable stored answers; if not, yourCorrect is 0
     *                             everywhere and the attempt is left out of section averages
     * @param others               one attempt per OTHER student (the reporting student is not in it)
     */
    public static RankAnalysisDTO compute(List<QuestionKey> questions, int yourScore,
                                          List<SectionResultDTO> yourSections, boolean yourAnswersAvailable,
                                          RankPool others) {
        List<Integer> scores = new ArrayList<>();
        scores.add(yourScore);
        for (PoolAttempt a : others.attempts()) scores.add(a.score());

        int n = scores.size();
        int higher = 0, lower = 0, top = Integer.MIN_VALUE;
        long sum = 0;
        for (int s : scores) {
            if (s > yourScore) higher++;
            if (s < yourScore) lower++;
            top = Math.max(top, s);
            sum += s;
        }
        int totalMarks = questions.size() * ExamResults.MARKS_PER_CORRECT;
        double average = (double) sum / n;
        return new RankAnalysisDTO(higher + 1, n, ProgramReports.round1(lower * 100.0 / n), yourScore, totalMarks,
                top, ProgramReports.round1(average),
                totalMarks == 0 ? 0.0 : ProgramReports.round1(average * 100.0 / totalMarks),
                sections(questions, yourSections, yourAnswersAvailable, others));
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
