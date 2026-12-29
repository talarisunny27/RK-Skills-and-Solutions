package com.rk.dashboard.model;

/** Exam program as a student sees it in the folder list (hallOpen = registered and inside the exam hall). */
public record ProgramSummaryDTO(
    String code,
    String name,
    String description,
    String rollExample,
    boolean registered,
    boolean hallOpen
) {}
