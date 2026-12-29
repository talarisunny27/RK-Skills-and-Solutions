package com.rk.dashboard.service;

import com.rk.dashboard.model.ExamSettingsDTO;
import com.rk.dashboard.model.MyExamResultDTO;
import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.RankAnalysisDTO;
import com.rk.dashboard.model.RankAnalysisDTO.SectionRankDTO;
import com.rk.dashboard.model.SectionResultDTO;
import com.rk.dashboard.model.SubmitAttemptRequest;
import com.rk.dashboard.model.SubmitAttemptResponse;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.repository.ExamRepository.AttemptRecord;
import com.rk.dashboard.repository.ExamRepository.ExamBasics;
import com.rk.dashboard.repository.ExamRepository.PoolAttempt;
import com.rk.dashboard.repository.ExamRepository.PoolSectionRow;
import com.rk.dashboard.repository.ExamRepository.RankPool;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/** Rank analysis maths (pure) and its wiring into submit / my-result (mocked repositories). */
class RankAnalysisTest {

    private static final int PROGRAM_EXAM = 7;
    private static final int OPEN_EXAM = 8;

    /** 5 questions: Quant ×3, Verbal ×1, blank → General ×1. Total marks 50. */
    private static final List<QuestionKey> QUESTIONS = List.of(
            new QuestionKey(101, "Quant", "q1", "A", null),
            new QuestionKey(102, "Verbal", "q2", "B", null),
            new QuestionKey(103, "Quant", "q3", "C", null),
            new QuestionKey(104, " ", "q4", "D", null),
            new QuestionKey(105, "Quant", "q5", "A", null));

    private static List<SectionResultDTO> yourSections(int quant, int verbal, int general) {
        return List.of(new SectionResultDTO("Quant", 3, quant, 0, 0, quant * 10),
                new SectionResultDTO("Verbal", 1, verbal, 0, 0, verbal * 10),
                new SectionResultDTO("General", 1, general, 0, 0, general * 10));
    }

    private static RankPool pool(List<PoolAttempt> attempts, PoolSectionRow... rows) {
        return new RankPool(attempts, List.of(rows));
    }

    // ── Pure maths ────────────────────────────────────────────────────────
    @Test
    void competitionRankWithTiesPercentileAndAverages() {
        // Pool scores: you 30, others 50, 30, 30, 10 → n = 5, higher 1, lower 1.
        RankPool others = pool(List.of(new PoolAttempt(1, 50), new PoolAttempt(2, 30),
                new PoolAttempt(3, 30), new PoolAttempt(4, 10)));

        RankAnalysisDTO r = RankAnalysis.compute(QUESTIONS, 30, yourSections(2, 1, 0), true, others);

        assertEquals(2, r.rank());               // 1 + one strictly higher; ties share the rank
        assertEquals(5, r.totalAttempted());
        assertEquals(20.0, r.percentile());       // 1 lower / 5
        assertEquals(30, r.yourScore());
        assertEquals(50, r.totalMarks());
        assertEquals(50, r.topScore());
        assertEquals(30.0, r.averageScore());     // 150 / 5
        assertEquals(60.0, r.averagePercentage());
    }

    @Test
    void tiedStudentsGetTheSameRankAndTheNextRankSkips() {
        RankPool others = pool(List.of(new PoolAttempt(1, 40), new PoolAttempt(2, 40), new PoolAttempt(3, 20)));
        assertEquals(1, RankAnalysis.compute(QUESTIONS, 40, List.of(), true, others).rank());
        assertEquals(3, RankAnalysis.compute(QUESTIONS, 20, List.of(), true, others).rank());   // 1, 1, 3
        assertEquals(3, RankAnalysis.compute(QUESTIONS, 30, List.of(), true, others).rank());
        assertEquals(75.0, RankAnalysis.compute(QUESTIONS, 50, List.of(), true, others).percentile());
    }

    @Test
    void aloneInThePoolIsRankOneWithZeroPercentile() {
        RankAnalysisDTO r = RankAnalysis.compute(QUESTIONS, 20, yourSections(2, 0, 0), true, pool(List.of()));
        assertEquals(1, r.rank());
        assertEquals(1, r.totalAttempted());
        assertEquals(0.0, r.percentile());
        assertEquals(20, r.topScore());
        assertEquals(20.0, r.averageScore());
        assertEquals(40.0, r.averagePercentage());
    }

    @Test
    void decimalsAreRoundedHalfUpToOne() {
        // scores 10, 0, 0 → average 3.333.. → 3.3; percentile 2/3 → 66.7; avg% 6.666.. → 6.7
        RankPool others = pool(List.of(new PoolAttempt(1, 0), new PoolAttempt(2, 0)));
        RankAnalysisDTO r = RankAnalysis.compute(QUESTIONS, 10, List.of(), true, others);
        assertEquals(66.7, r.percentile());
        assertEquals(3.3, r.averageScore());
        assertEquals(6.7, r.averagePercentage());
    }

    @Test
    void examWithoutQuestionsHasZeroTotalMarksAndPercentage() {
        RankAnalysisDTO r = RankAnalysis.compute(List.of(), 0, List.of(), false, pool(List.of(new PoolAttempt(1, 0))));
        assertEquals(0, r.totalMarks());
        assertEquals(0.0, r.averagePercentage());
        assertEquals(List.of(), r.sections());
    }

    @Test
    void sectionAveragesUseStoredAnswersInQuestionOrderAndNormaliseSections() {
        RankPool others = pool(
                List.of(new PoolAttempt(1, 40), new PoolAttempt(2, 10), new PoolAttempt(3, 30)),
                // attempt 1: raw sections are merged after trimming; blank → General
                new PoolSectionRow(1, "Quant", 2), new PoolSectionRow(1, "Quant ", 1),
                new PoolSectionRow(1, "", 1),
                // attempt 2: only Verbal rows (Quant/General count as 0 for it)
                new PoolSectionRow(2, "Verbal", 1));
        // attempt 3 has no stored answers → left out of section averages, still in score stats

        RankAnalysisDTO r = RankAnalysis.compute(QUESTIONS, 20, yourSections(1, 0, 1), true, others);

        assertEquals(4, r.totalAttempted());
        assertEquals(List.of(
                new SectionRankDTO("Quant", 3, 1, 1.3, 3),      // (1 + 3 + 0) / 3
                new SectionRankDTO("Verbal", 1, 0, 0.3, 1),     // (0 + 0 + 1) / 3
                new SectionRankDTO("General", 1, 1, 0.7, 1)),   // (1 + 1 + 0) / 3
                r.sections());
    }

    @Test
    void ownAttemptWithoutStoredAnswersHasZeroCorrectAndIsLeftOutOfAverages() {
        RankPool others = pool(List.of(new PoolAttempt(1, 30)),
                new PoolSectionRow(1, "Quant", 2), new PoolSectionRow(1, "Verbal", 1));

        RankAnalysisDTO r = RankAnalysis.compute(QUESTIONS, 40, yourSections(3, 1, 0), false, others);

        assertEquals(1, r.rank());
        assertEquals(List.of(
                new SectionRankDTO("Quant", 3, 0, 2.0, 2),
                new SectionRankDTO("Verbal", 1, 0, 1.0, 1),
                new SectionRankDTO("General", 1, 0, 0.0, 0)), r.sections());
    }

    @Test
    void noStoredAnswersAnywhereGivesZeroSectionStats() {
        RankAnalysisDTO r = RankAnalysis.compute(QUESTIONS, 10, yourSections(1, 0, 0), false,
                pool(List.of(new PoolAttempt(1, 20))));
        assertTrue(r.sections().stream().allMatch(s -> s.yourCorrect() == 0 && s.averageCorrect() == 0.0
                && s.topCorrect() == 0));
        assertEquals(List.of(3, 1, 1), r.sections().stream().map(SectionRankDTO::total).toList());
    }

    @Test
    void sectionRowsOfAttemptsOutsideThePoolAreIgnored() {
        RankPool others = pool(List.of(new PoolAttempt(1, 10)),
                new PoolSectionRow(1, "Quant", 1), new PoolSectionRow(99, "Quant", 3));
        RankAnalysisDTO r = RankAnalysis.compute(QUESTIONS, 10, yourSections(1, 0, 0), true, others);
        assertEquals(new SectionRankDTO("Quant", 3, 1, 1.0, 1), r.sections().get(0));
    }

    // ── Wiring into the service ───────────────────────────────────────────
    private ExamRepository exams;
    private ProgramService programs;
    private ExamService service;

    @BeforeEach
    void setUp() {
        exams = mock(ExamRepository.class);
        programs = mock(ProgramService.class);
        service = new ExamService(exams, programs);
        when(exams.findExamBasics(PROGRAM_EXAM)).thenReturn(Optional.of(new ExamBasics(PROGRAM_EXAM, "Mock", 60, "GPREC")));
        when(exams.findExamBasics(OPEN_EXAM)).thenReturn(Optional.of(new ExamBasics(OPEN_EXAM, "Practice", 30, "ALL")));
        when(programs.isProgramExamCollege("GPREC")).thenReturn(true);
        when(programs.isProgramExamCollege("ALL")).thenReturn(false);
        when(exams.findSettings(anyInt())).thenReturn(Optional.empty());
        when(exams.findQuestionKeys(anyInt())).thenReturn(QUESTIONS);
    }

    private static SubmitAttemptRequest answers(String userId) {
        // 101 A ✓, 102 C ✗, 103 C ✓, 104 –, 105 A ✓ → 30 marks; Quant 3, Verbal 0, General 0
        return new SubmitAttemptRequest(userId, Map.of(101, "A", 102, "C", 103, "C", 105, "A"));
    }

    @Test
    void programSubmitRanksTheJustSavedAttemptAgainstFirstAttemptsEvenWithSolutionsHidden() {
        when(programs.assertCanSubmit(PROGRAM_EXAM, "u1")).thenReturn("GPREC");
        when(exams.insertAttempt("u1", PROGRAM_EXAM, 30, 3, 1)).thenReturn(new AttemptRecord(80, 30, 3, 1, "t"));
        when(exams.findRankPool(PROGRAM_EXAM, "u1", true)).thenReturn(pool(
                List.of(new PoolAttempt(5, 40), new PoolAttempt(6, 30), new PoolAttempt(7, 0)),
                new PoolSectionRow(5, "Quant", 3), new PoolSectionRow(5, "Verbal", 1)));

        SubmitAttemptResponse r = service.submit(PROGRAM_EXAM, answers("u1"));

        verify(exams).findRankPool(PROGRAM_EXAM, "u1", true);   // first attempts, own user excluded
        assertFalse(r.showSolutions());
        RankAnalysisDTO a = r.rankAnalysis();
        assertNotNull(a);
        assertEquals(2, a.rank());
        assertEquals(4, a.totalAttempted());
        assertEquals(25.0, a.percentile());
        assertEquals(30, a.yourScore());
        assertEquals(50, a.totalMarks());
        assertEquals(40, a.topScore());
        assertEquals(25.0, a.averageScore());
        assertEquals(50.0, a.averagePercentage());
        // own attempt (stored answers) + attempt 5; attempts 6 and 7 had none
        assertEquals(new SectionRankDTO("Quant", 3, 3, 3.0, 3), a.sections().get(0));
        assertEquals(new SectionRankDTO("Verbal", 1, 0, 0.5, 1), a.sections().get(1));
    }

    @Test
    void openExamSubmitUsesLatestAttempts() {
        when(programs.assertCanSubmit(OPEN_EXAM, "u1")).thenReturn(null);
        when(exams.insertAttempt(anyString(), anyInt(), anyInt(), anyInt(), anyInt()))
                .thenReturn(new AttemptRecord(81, 30, 3, 1, "t"));
        when(exams.findRankPool(OPEN_EXAM, "u1", false)).thenReturn(pool(List.of()));

        SubmitAttemptResponse r = service.submit(OPEN_EXAM, answers("u1"));

        verify(exams).findRankPool(OPEN_EXAM, "u1", false);
        assertEquals(1, r.rankAnalysis().rank());
        assertEquals(1, r.rankAnalysis().totalAttempted());
    }

    @Test
    void submitStillSucceedsWithNullRankAnalysisWhenItFails() {
        when(programs.assertCanSubmit(OPEN_EXAM, "u1")).thenReturn(null);
        when(exams.insertAttempt(anyString(), anyInt(), anyInt(), anyInt(), anyInt()))
                .thenReturn(new AttemptRecord(82, 30, 3, 1, "t"));
        when(exams.findRankPool(anyInt(), any(), anyBoolean())).thenThrow(new RuntimeException("db down"));

        SubmitAttemptResponse r = service.submit(OPEN_EXAM, answers("u1"));

        assertNull(r.rankAnalysis());
        assertEquals(30, r.score());
        assertEquals(82, r.attemptId());
        verify(exams).insertAttemptAnswers(eq(82), any());
    }

    @Test
    void myResultOfProgramExamRanksTheFirstAttempt() {
        when(exams.findAttempt("u1", PROGRAM_EXAM, true)).thenReturn(Optional.of(new AttemptRecord(60, 30, 3, 1, "t")));
        when(exams.findAttemptAnswers(60)).thenReturn(Map.of(101, "A", 103, "C", 105, "A", 102, "C"));
        when(exams.findRankPool(PROGRAM_EXAM, "u1", true)).thenReturn(pool(List.of(new PoolAttempt(61, 50))));

        MyExamResultDTO r = service.myResult(PROGRAM_EXAM, "u1");

        verify(exams).findRankPool(PROGRAM_EXAM, "u1", true);
        assertFalse(r.showSolutions());
        assertEquals(2, r.rankAnalysis().rank());
        assertEquals(30, r.rankAnalysis().yourScore());
        assertEquals(3, r.rankAnalysis().sections().get(0).yourCorrect());
        // attempt 61 has no stored answers → only the own attempt counts in the section average
        assertEquals(3.0, r.rankAnalysis().sections().get(0).averageCorrect());
        assertEquals(2, r.rankAnalysis().totalAttempted());
    }

    @Test
    void myResultOfOldAttemptWithoutStoredAnswersUsesItsScoreAndZeroSections() {
        when(exams.findAttempt("u1", OPEN_EXAM, false)).thenReturn(Optional.of(new AttemptRecord(70, 40, 4, 0, "t")));
        when(exams.findAttemptAnswers(70)).thenReturn(Map.of());
        when(exams.findRankPool(OPEN_EXAM, "u1", false)).thenReturn(pool(List.of(new PoolAttempt(71, 20)),
                new PoolSectionRow(71, "Quant", 2)));

        MyExamResultDTO r = service.myResult(OPEN_EXAM, "u1");

        RankAnalysisDTO a = r.rankAnalysis();
        assertEquals(40, a.yourScore());
        assertEquals(1, a.rank());
        assertEquals(50.0, a.percentile());
        assertEquals(new SectionRankDTO("Quant", 3, 0, 2.0, 2), a.sections().get(0));
    }

    @Test
    void myResultReturnsNullRankAnalysisWhenItFails() {
        when(exams.findSettings(OPEN_EXAM)).thenReturn(Optional.of(new ExamSettingsDTO(true, true, 5, true)));
        when(exams.findAttempt("u1", OPEN_EXAM, false)).thenReturn(Optional.of(new AttemptRecord(70, 10, 1, 0, "t")));
        when(exams.findAttemptAnswers(70)).thenReturn(Map.of(101, "A"));
        when(exams.findRankPool(anyInt(), any(), anyBoolean())).thenThrow(new IllegalStateException("boom"));

        MyExamResultDTO r = service.myResult(OPEN_EXAM, "u1");

        assertNull(r.rankAnalysis());
        assertEquals(10, r.score());
    }
}
