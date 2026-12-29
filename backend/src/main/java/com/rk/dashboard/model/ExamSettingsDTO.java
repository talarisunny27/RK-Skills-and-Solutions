package com.rk.dashboard.model;

/**
 * Per-exam rules. Responses always carry every value (defaults applied). In a PUT body the first four are required
 * (boxed so a missing field can be told apart from false/0); the two scoring values are optional and keep their
 * stored value when omitted. Scoring: marks per correct answer (default 10) and marks deducted per wrong answer
 * (default 0); unanswered questions score 0.
 */
public record ExamSettingsDTO(
    Boolean cameraProctoring,
    Boolean fullscreenLockdown,
    Integer minSecondsPerQuestion,
    Boolean showSolutions,
    Double marksPerCorrect,
    Double negativeMarksPerWrong
) {
    /** The four v3 rules without scoring (scoring left unset). */
    public ExamSettingsDTO(Boolean cameraProctoring, Boolean fullscreenLockdown, Integer minSecondsPerQuestion,
                           Boolean showSolutions) {
        this(cameraProctoring, fullscreenLockdown, minSecondsPerQuestion, showSolutions, null, null);
    }
}
