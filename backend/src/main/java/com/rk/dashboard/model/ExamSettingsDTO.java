package com.rk.dashboard.model;

/**
 * Per-exam rules. Responses always carry all four values (defaults applied); in a PUT body all four are required
 * (boxed so a missing field can be told apart from false/0).
 */
public record ExamSettingsDTO(
    Boolean cameraProctoring,
    Boolean fullscreenLockdown,
    Integer minSecondsPerQuestion,
    Boolean showSolutions
) {}
