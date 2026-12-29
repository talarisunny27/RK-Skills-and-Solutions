package com.rk.dashboard.model;

/**
 * Basic exam info for the exam page; programCode is null for non-program exams; settings are the effective rules.
 * tester: the user has testing access to this program exam (any time, attempts again). opensAt: when a program
 * exam opens (ISO-8601 with offset), null when it has no date or isn't a program exam.
 */
public record ExamInfoDTO(
    int id,
    String title,
    int duration,
    String programCode,
    ExamSettingsDTO settings,
    boolean tester,
    String opensAt
) {}
