package com.rk.dashboard.service;

/**
 * Marks of one exam: per correct answer, and deducted per wrong answer (unanswered = 0). Scores are rounded to
 * two decimals (quarter marks and the like stay exact) and may be negative.
 */
public record Scoring(double marksPerCorrect, double negativeMarksPerWrong) {

    /** Today's behaviour for exams without a scoring row: 10 marks per correct answer, no negative marking. */
    public static final Scoring DEFAULT = new Scoring(10, 0);

    public double score(int right, int wrong) {
        return round2(right * marksPerCorrect - wrong * negativeMarksPerWrong);
    }

    public double maxScore(int totalQuestions) {
        return round2(totalQuestions * marksPerCorrect);
    }

    /** score / maxScore × 100, or 0 when there are no marks. */
    public double percentage(double score, int totalQuestions) {
        double max = maxScore(totalQuestions);
        return max <= 0 ? 0 : score * 100.0 / max;
    }

    static double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }
}
