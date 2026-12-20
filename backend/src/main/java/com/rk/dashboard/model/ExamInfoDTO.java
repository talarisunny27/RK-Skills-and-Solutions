package com.rk.dashboard.model;

/** Basic exam info for the exam page; programCode is null for non-program exams. */
public record ExamInfoDTO(
    int id,
    String title,
    int duration,
    String programCode
) {}
