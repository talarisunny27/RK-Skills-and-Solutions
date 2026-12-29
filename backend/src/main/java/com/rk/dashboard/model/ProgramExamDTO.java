package com.rk.dashboard.model;

/** One exam (assessment) of a program for the reports screen; attempts = distinct users with an attempt. */
public record ProgramExamDTO(
    int id,
    String title,
    String date,
    int duration,
    int questionCount,
    int attempts
) {}
