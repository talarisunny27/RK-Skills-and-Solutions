package com.rk.dashboard.model;

import java.util.List;

/**
 * Live rank analysis of one attempt among all students who attempted the exam (one attempt per student: program
 * exams → each registered student's first attempt, testers left out; others → each student's latest).
 *
 * @param rank              competition rank: 1 + students with a strictly higher score
 * @param totalAttempted    students in the pool, including this student
 * @param percentile        students with a strictly lower score / totalAttempted × 100, one decimal
 * @param yourScore         this attempt's score (two decimals, may be negative)
 * @param totalMarks        question count × marks per correct answer
 * @param topScore          the best score in the pool
 * @param averageScore      mean score of the pool, two decimals
 * @param averagePercentage mean of score / totalMarks × 100, one decimal
 * @param sections          per section, in question order of first appearance
 * @param topStudents       up to 10 best entries of the pool (best first; ties share a rank and keep submission
 *                          order); the only other students' details here are their names and scores
 */
public record RankAnalysisDTO(
    int rank,
    int totalAttempted,
    double percentile,
    double yourScore,
    double totalMarks,
    double topScore,
    double averageScore,
    double averagePercentage,
    List<SectionRankDTO> sections,
    List<TopStudentDTO> topStudents
) {
    /**
     * One section: its question count, this attempt's correct answers and the pool's average / top correct answers
     * (over attempts with stored answers only; 0 when there are none).
     */
    public record SectionRankDTO(String section, int total, int yourCorrect, double averageCorrect, int topCorrect) {}

    /** One row of the top 10: competition rank, the student's name, score, and whether it is the viewer's row. */
    public record TopStudentDTO(int rank, String name, double score, boolean you) {}
}
