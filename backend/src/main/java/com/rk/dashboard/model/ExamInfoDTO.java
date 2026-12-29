package com.rk.dashboard.model;

/** Basic exam info for the exam page; programCode is null for non-program exams; settings are the effective rules. */
public record ExamInfoDTO(
    int id,
    String title,
    int duration,
    String programCode,
    ExamSettingsDTO settings
) {}
