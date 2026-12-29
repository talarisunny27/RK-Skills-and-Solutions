package com.rk.dashboard.model;

/** One question of a submitted attempt. correctAnswer and solution are null when solutions aren't shown. */
public record QuestionResultDTO(
    int questionId,
    String userAnswer,
    String correctAnswer,
    boolean isCorrect,
    String section,
    String solution
) {}
