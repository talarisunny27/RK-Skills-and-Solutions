package com.rk.dashboard.model;

import java.util.List;

/**
 * One roster student's result in one program exam (values from the first attempt; nulls when not attempted).
 * sections is empty when not attempted or the attempt has no stored answers.
 */
public record ProgramResultRowDTO(
    String rollNumber,
    String name,
    String branch,
    String batch,
    String email,
    boolean registered,
    boolean attempted,
    Integer score,
    Integer rightAnswers,
    Integer wrongAnswers,
    Integer unanswered,
    int totalQuestions,
    Double percentage,
    String submittedAt,
    int attempts,
    List<SectionScoreDTO> sections
) {}
