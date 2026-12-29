package com.rk.dashboard.model;

import java.util.List;

/** Results of one program exam: one row per roster student, ordered by roll number, plus analysis. */
public record ProgramResultsDTO(
    Assessment assessment,
    Summary summary,
    List<ProgramResultRowDTO> rows,
    List<String> sectionNames,
    List<QuestionStatDTO> questionStats
) {
    public record Assessment(int id, String title, String date, int duration, int questionCount) {}

    /**
     * averagePercentage is over attempted students (1 decimal); averagePercentage/highestScore/lowestScore are null
     * when nobody attempted. passCount = attempted students with percentage >= 40.
     */
    public record Summary(int rosterSize, int registered, int attempted, Double averagePercentage,
                          Integer highestScore, Integer lowestScore, int passCount) {}
}
