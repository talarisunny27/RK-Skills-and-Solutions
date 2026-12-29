package com.rk.dashboard.model;

/** Correct answers of one student in one section of a program exam. */
public record SectionScoreDTO(
    String section,
    int correct,
    int total
) {}
