package com.rk.dashboard.model;

import java.util.List;

/**
 * Live rank analysis of one attempt among all students who attempted the exam (one attempt per student: program
 * exams → each student's first attempt, others → each student's latest). Holds no other student's identity.
 *
 * @param rank              competition rank: 1 + students with a strictly higher score
 * @param totalAttempted    students in the pool, including this student
 * @param percentile        students with a strictly lower score / totalAttempted × 100, one decimal
 * @param totalMarks        question count × 10
 * @param averageScore      mean score of the pool, one decimal
 * @param averagePercentage mean of score / totalMarks × 100, one decimal
 * @param sections          per section, in question order of first appearance
 */
public record RankAnalysisDTO(
    int rank,
    int totalAttempted,
    double percentile,
    int yourScore,
    int totalMarks,
    int topScore,
    double averageScore,
    double averagePercentage,
    List<SectionRankDTO> sections
) {
    /**
     * One section: its question count, this attempt's correct answers and the pool's average / top correct answers
     * (over attempts with stored answers only; 0 when there are none).
     */
    public record SectionRankDTO(String section, int total, int yourCorrect, double averageCorrect, int topCorrect) {}
}
