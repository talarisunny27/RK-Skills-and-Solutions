package com.rk.dashboard.model;

import java.util.List;

/**
 * Result of a submitted attempt (also the base of GET my-result). rankAnalysis is null if it couldn't be computed.
 * score = right × marksPerCorrect − wrong × negativeMarksPerWrong (two decimals, may be negative); maxScore =
 * questions × marksPerCorrect; percentage = score / maxScore as whole percent text.
 */
public record SubmitAttemptResponse(
    double score,
    int rightAnswers,
    int wrongAnswers,
    int totalQuestions,
    String percentage,
    List<QuestionResultDTO> results,
    int attemptId,
    String submittedAt,
    int unanswered,
    boolean showSolutions,
    List<SectionResultDTO> sections,
    RankAnalysisDTO rankAnalysis,
    double maxScore,
    double marksPerCorrect,
    double negativeMarksPerWrong
) {}
