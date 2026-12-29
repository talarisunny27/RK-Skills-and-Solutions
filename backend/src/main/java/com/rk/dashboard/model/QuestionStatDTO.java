package com.rk.dashboard.model;

import java.util.Map;

/**
 * Per-question analysis over first attempts with stored answers. correctPercent is of the students counted
 * (1 decimal); optionCounts has keys A, B, C, D and skipped.
 */
public record QuestionStatDTO(
    int questionId,
    int number,
    String section,
    String text,
    String correctAnswer,
    int attempted,
    int correct,
    double correctPercent,
    Map<String, Integer> optionCounts
) {}
