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
    /** maxScore = questionCount × marksPerCorrect; negativeMarksPerWrong is deducted per wrong answer (0 = none). */
    public record Assessment(int id, String title, String date, int duration, int questionCount, double maxScore,
                             double marksPerCorrect, double negativeMarksPerWrong) {
        /** With the default marking (10 per correct answer, no negative marking). */
        public Assessment(int id, String title, String date, int duration, int questionCount) {
            this(id, title, date, duration, questionCount, questionCount * 10.0, 10, 0);
        }
    }

    /**
     * averagePercentage is over attempted students (1 decimal); averagePercentage/highestScore/lowestScore are null
     * when nobody attempted. passCount = attempted students with percentage >= 40.
     */
    public record Summary(int rosterSize, int registered, int attempted, Double averagePercentage,
                          Double highestScore, Double lowestScore, int passCount) {}
}
