package com.rk.dashboard.model;

/** Exam program as a student sees it in the folder list. */
public record ProgramSummaryDTO(
    String code,
    String name,
    String description,
    String rollExample,
    boolean registered
) {}
