package com.rk.dashboard.model;

/** Section-wise result of one attempt (score = 10 marks per correct answer). */
public record SectionResultDTO(
    String section,
    int total,
    int correct,
    int wrong,
    int unanswered,
    int score
) {}
