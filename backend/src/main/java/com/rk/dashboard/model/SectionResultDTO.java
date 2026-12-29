package com.rk.dashboard.model;

/** Section-wise result of one attempt (score = correct × marks per correct − wrong × negative marks, two decimals). */
public record SectionResultDTO(
    String section,
    int total,
    int correct,
    int wrong,
    int unanswered,
    double score
) {}
