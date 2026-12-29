package com.rk.dashboard.model;

import java.util.List;

/** Result of a submitted attempt (also the base of GET my-result). */
public record SubmitAttemptResponse(
    int score,
    int rightAnswers,
    int wrongAnswers,
    int totalQuestions,
    String percentage,
    List<QuestionResultDTO> results,
    int attemptId,
    String submittedAt,
    int unanswered,
    boolean showSolutions,
    List<SectionResultDTO> sections
) {}
