package com.rk.dashboard.model;

/** Internal: a question with its answer key and optional solution — never serialised to students as is. */
public record QuestionKey(
    int id,
    String section,
    String text,
    String correctAnswer,
    String solution
) {}
