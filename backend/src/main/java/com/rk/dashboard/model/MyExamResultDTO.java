package com.rk.dashboard.model;

import java.util.List;

/**
 * GET /api/v1/exam/{id}/my-result: the submit response shape plus the exam's questions (no answer key) and whether
 * the attempt's answers were stored (false for attempts made before answers were recorded). rankAnalysis is live
 * (recomputed on every call) and null if it couldn't be computed. Scores as in {@link SubmitAttemptResponse}.
 */
public record MyExamResultDTO(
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
    List<QuestionDTO> questions,
    boolean answersAvailable,
    RankAnalysisDTO rankAnalysis,
    double maxScore,
    double marksPerCorrect,
    double negativeMarksPerWrong
) {}
