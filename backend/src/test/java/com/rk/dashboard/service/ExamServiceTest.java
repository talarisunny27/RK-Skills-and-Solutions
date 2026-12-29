package com.rk.dashboard.service;

import com.rk.dashboard.model.ExamSettingsDTO;
import com.rk.dashboard.model.MyExamResultDTO;
import com.rk.dashboard.model.QuestionDTO;
import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.QuestionRow;
import com.rk.dashboard.model.SectionResultDTO;
import com.rk.dashboard.model.SubmitAttemptRequest;
import com.rk.dashboard.model.SubmitAttemptResponse;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.repository.ExamRepository.AttemptRecord;
import com.rk.dashboard.repository.ExamRepository.ExamBasics;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;

import java.io.IOException;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

/** Exam settings, submit with stored answers, my-result and the Solution column, with mocked repositories. */
class ExamServiceTest {

    private static final int PROGRAM_EXAM = 7;
    private static final int OPEN_EXAM = 8;

    private ExamRepository exams;
    private ProgramService programs;
    private ExamService service;

    private static final List<QuestionKey> QUESTIONS = List.of(
            new QuestionKey(101, "Quant", "2+2?", "A", "Add them."),
            new QuestionKey(102, "Quant", "3+3?", "B", null),
            new QuestionKey(103, "Verbal", "Synonym?", "C", "Step 1\nStep 2"),
            new QuestionKey(104, " ", "Odd one?", "D", null));   // blank section -> General

    @BeforeEach
    void setUp() {
        exams = mock(ExamRepository.class);
        programs = mock(ProgramService.class);
        service = new ExamService(exams, programs);
        when(exams.findExamBasics(PROGRAM_EXAM)).thenReturn(Optional.of(new ExamBasics(PROGRAM_EXAM, "Aptitude Live Mock Test 1", 60, "GPREC")));
        when(exams.findExamBasics(OPEN_EXAM)).thenReturn(Optional.of(new ExamBasics(OPEN_EXAM, "Practice", 30, "ALL")));
        when(programs.isProgramExamCollege("GPREC")).thenReturn(true);
        when(programs.isProgramExamCollege("ALL")).thenReturn(false);
        when(exams.findSettings(anyInt())).thenReturn(Optional.empty());
        when(exams.findQuestionKeys(anyInt())).thenReturn(QUESTIONS);
        when(exams.findRankPool(anyInt(), any(), anyBoolean(), any())).thenReturn(new ExamRepository.RankPool(List.of(), List.of()));
    }

    // ── Settings ──────────────────────────────────────────────────────────
    @Test
    void defaultsHideSolutionsOnlyForProgramExams() {
        // default scoring: 10 marks per correct answer, no negative marking
        assertEquals(new ExamSettingsDTO(true, true, 5, false, 10.0, 0.0), service.getSettings(PROGRAM_EXAM));
        assertEquals(new ExamSettingsDTO(true, true, 5, true, 10.0, 0.0), service.getSettings(OPEN_EXAM));
        assertEquals(new ExamSettingsDTO(true, true, 5, false, 10.0, 0.0), ExamResults.effectiveSettings(null, true));
        assertEquals(new ExamSettingsDTO(true, true, 5, true, 10.0, 0.0), ExamResults.effectiveSettings(null, false));
        assertEquals(Scoring.DEFAULT, ExamResults.scoringOf(ExamResults.effectiveSettings(null, true)));
    }

    @Test
    void storedSettingsWin() {
        ExamSettingsDTO stored = new ExamSettingsDTO(false, false, 0, true);
        when(exams.findSettings(PROGRAM_EXAM)).thenReturn(Optional.of(stored));
        assertEquals(new ExamSettingsDTO(false, false, 0, true, 10.0, 0.0), service.getSettings(PROGRAM_EXAM));

        ExamSettingsDTO scored = new ExamSettingsDTO(false, true, 0, true, 1.0, 0.25);
        when(exams.findSettings(PROGRAM_EXAM)).thenReturn(Optional.of(scored));
        assertEquals(scored, service.getSettings(PROGRAM_EXAM));
        assertEquals(new Scoring(1, 0.25), ExamResults.scoringOf(scored));
    }

    @Test
    void settingsOfUnknownExamAre404() {
        when(exams.findExamBasics(99)).thenReturn(Optional.empty());
        assertEquals(404, assertThrows(ProgramException.class, () -> service.getSettings(99)).getStatus());
        assertEquals(404, assertThrows(ProgramException.class,
                () -> service.updateSettings(99, new ExamSettingsDTO(true, true, 5, true))).getStatus());
    }

    @Test
    void putValidatesAllFieldsAndTheSecondsRange() {
        for (ExamSettingsDTO bad : List.of(
                new ExamSettingsDTO(true, true, -1, true),
                new ExamSettingsDTO(true, true, 121, true),
                new ExamSettingsDTO(null, true, 5, true),
                new ExamSettingsDTO(true, null, 5, true),
                new ExamSettingsDTO(true, true, null, true),
                new ExamSettingsDTO(true, true, 5, null))) {
            ProgramException e = assertThrows(ProgramException.class, () -> service.updateSettings(PROGRAM_EXAM, bad));
            assertEquals(400, e.getStatus(), bad.toString());
        }
        assertEquals(400, assertThrows(ProgramException.class, () -> service.updateSettings(PROGRAM_EXAM, null)).getStatus());
        verify(exams, never()).upsertSettings(anyInt(), any());
    }

    @Test
    void putSavesAndReturnsEffectiveSettings() {
        ExamSettingsDTO wanted = new ExamSettingsDTO(false, true, 0, true);
        when(exams.findSettings(PROGRAM_EXAM)).thenReturn(Optional.of(wanted));   // as stored by the upsert
        assertEquals(new ExamSettingsDTO(false, true, 0, true, 10.0, 0.0), service.updateSettings(PROGRAM_EXAM, wanted));
        verify(exams).upsertSettings(PROGRAM_EXAM, wanted);
        service.updateSettings(PROGRAM_EXAM, new ExamSettingsDTO(true, true, 120, false));   // 120 is allowed
        verify(exams).upsertSettings(PROGRAM_EXAM, new ExamSettingsDTO(true, true, 120, false));
    }

    @Test
    void putValidatesOptionalScoring() {
        for (ExamSettingsDTO bad : List.of(
                new ExamSettingsDTO(false, true, 0, true, 0.0, 0.25),
                new ExamSettingsDTO(false, true, 0, true, -1.0, 0.0),
                new ExamSettingsDTO(false, true, 0, true, 101.0, 0.0),
                new ExamSettingsDTO(false, true, 0, true, 0.333, 0.0),
                new ExamSettingsDTO(false, true, 0, true, Double.NaN, 0.0),
                new ExamSettingsDTO(false, true, 0, true, 1.0, -0.25),
                new ExamSettingsDTO(false, true, 0, true, 1.0, 100.5),
                new ExamSettingsDTO(false, true, 0, true, 1.0, 0.125),
                new ExamSettingsDTO(false, true, 0, true, null, Double.POSITIVE_INFINITY))) {
            ProgramException e = assertThrows(ProgramException.class, () -> service.updateSettings(PROGRAM_EXAM, bad));
            assertEquals(400, e.getStatus(), bad.toString());
        }
        verify(exams, never()).upsertSettings(anyInt(), any());

        ExamSettingsDTO exam155 = new ExamSettingsDTO(false, true, 0, true, 1.0, 0.25);
        when(exams.findSettings(PROGRAM_EXAM)).thenReturn(Optional.of(exam155));
        assertEquals(exam155, service.updateSettings(PROGRAM_EXAM, exam155));
        verify(exams).upsertSettings(PROGRAM_EXAM, exam155);
        service.updateSettings(PROGRAM_EXAM, new ExamSettingsDTO(false, true, 0, true, null, 0.0));   // one field only
        verify(exams).upsertSettings(PROGRAM_EXAM, new ExamSettingsDTO(false, true, 0, true, null, 0.0));
    }

    @Test
    void scoringRoundsToTwoDecimalsAndCanGoNegative() {
        Scoring s = new Scoring(1, 0.25);
        assertEquals(37.75, s.score(40, 9));
        assertEquals(-2.5, s.score(0, 10));
        assertEquals(50.0, s.maxScore(50));
        assertEquals(75.5, s.percentage(37.75, 50));
        assertEquals(0.66, new Scoring(0.33, 0.33).score(3, 1));   // 0.99 − 0.33
        assertEquals(0.3, new Scoring(0.1, 0).score(3, 0));        // 0.30000000000000004 without rounding
        assertEquals(300.0, Scoring.DEFAULT.score(30, 7));
    }

    // ── Submit ────────────────────────────────────────────────────────────
    private static SubmitAttemptRequest answers(String userId) {
        Map<Integer, String> a = new HashMap<>();
        a.put(101, "a");      // correct (case-insensitive)
        a.put(102, "C");      // wrong
        a.put(103, " c ");    // correct
        a.put(104, "E");      // not A-D -> unanswered
        a.put(999, "A");      // not in this exam -> ignored
        return new SubmitAttemptRequest(userId, a);
    }

    @Test
    void submitStoresOneAnswerRowPerQuestionAndReturnsSections() {
        when(programs.assertCanSubmit(OPEN_EXAM, "u1")).thenReturn(null);
        when(exams.insertAttempt("u1", OPEN_EXAM, 20, 2, 1)).thenReturn(new AttemptRecord(55, 20, 2, 1, "2026-12-21T10:00+05:30"));

        SubmitAttemptResponse r = service.submit(OPEN_EXAM, answers("u1"));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<Integer, String>> stored = ArgumentCaptor.forClass(Map.class);
        verify(exams).insertAttemptAnswers(eq(55), stored.capture());
        Map<Integer, String> expected = new LinkedHashMap<>();
        expected.put(101, "A");
        expected.put(102, "C");
        expected.put(103, "C");
        expected.put(104, null);
        assertEquals(expected, stored.getValue());
        assertEquals(List.of(101, 102, 103, 104), List.copyOf(stored.getValue().keySet()));

        assertEquals(20, r.score());
        assertEquals(2, r.rightAnswers());
        assertEquals(1, r.wrongAnswers());
        assertEquals(1, r.unanswered());
        assertEquals(4, r.totalQuestions());
        assertEquals("50%", r.percentage());
        assertEquals(55, r.attemptId());
        assertEquals("2026-12-21T10:00+05:30", r.submittedAt());
        assertTrue(r.showSolutions());
        assertEquals(List.of(
                new SectionResultDTO("Quant", 2, 1, 1, 0, 10),
                new SectionResultDTO("Verbal", 1, 1, 0, 0, 10),
                new SectionResultDTO("General", 1, 0, 0, 1, 0)), r.sections());
        assertEquals("A", r.results().get(0).correctAnswer());
        assertEquals("Add them.", r.results().get(0).solution());
        assertEquals("Step 1\nStep 2", r.results().get(2).solution());
        assertNull(r.results().get(3).userAnswer());
        assertEquals("General", r.results().get(3).section());
    }

    @Test
    void programExamWithoutSettingsHidesAnswerKeyAndSolutions() {
        when(programs.assertCanSubmit(PROGRAM_EXAM, "u1")).thenReturn("GPREC");
        when(exams.insertAttempt(anyString(), anyInt(), anyInt(), anyInt(), anyInt()))
                .thenReturn(new AttemptRecord(56, 20, 2, 1, "2026-12-21T10:00+05:30"));

        SubmitAttemptResponse r = service.submit(PROGRAM_EXAM, answers("u1"));

        assertFalse(r.showSolutions());
        assertTrue(r.results().stream().allMatch(q -> q.correctAnswer() == null && q.solution() == null));
        assertEquals(20, r.score());
        assertTrue(r.results().get(0).isCorrect());
    }

    @Test
    void programExamWithShowSolutionsOnRevealsThem() {
        when(programs.assertCanSubmit(PROGRAM_EXAM, "u1")).thenReturn("GPREC");
        when(exams.findSettings(PROGRAM_EXAM)).thenReturn(Optional.of(new ExamSettingsDTO(false, false, 0, true)));
        when(exams.insertAttempt(anyString(), anyInt(), anyInt(), anyInt(), anyInt()))
                .thenReturn(new AttemptRecord(57, 20, 2, 1, "2026-12-21T10:00+05:30"));

        SubmitAttemptResponse r = service.submit(PROGRAM_EXAM, answers("u1"));

        assertTrue(r.showSolutions());
        assertEquals("C", r.results().get(2).correctAnswer());
        assertEquals("Step 1\nStep 2", r.results().get(2).solution());
    }

    @Test
    void secondProgramSubmitAfterTheLockIsAlreadySubmitted() {
        when(programs.assertCanSubmit(PROGRAM_EXAM, "u1")).thenReturn("GPREC");
        when(exams.hasAttempt("u1", PROGRAM_EXAM)).thenReturn(true);

        ProgramException e = assertThrows(ProgramException.class, () -> service.submit(PROGRAM_EXAM, answers("u1")));

        assertEquals(409, e.getStatus());
        assertEquals(ProgramException.ALREADY_SUBMITTED, e.getCode());
        InOrder order = inOrder(exams);
        order.verify(exams).ensureUserAndLock("u1");
        order.verify(exams).hasAttempt("u1", PROGRAM_EXAM);
        verify(exams, never()).insertAttempt(any(), anyInt(), anyInt(), anyInt(), anyInt());
    }

    @Test
    void submitWithoutUserIs401() {
        assertEquals(401, assertThrows(ProgramException.class,
                () -> service.submit(OPEN_EXAM, new SubmitAttemptRequest(" ", Map.of()))).getStatus());
        verify(exams, never()).ensureUserAndLock(any());
    }

    // ── My result ─────────────────────────────────────────────────────────
    @Test
    void myResultOfProgramExamUsesTheFirstAttemptAndStoredAnswers() {
        when(exams.findAttempt("u1", PROGRAM_EXAM, true)).thenReturn(Optional.of(new AttemptRecord(60, 20, 2, 1, "t1")));
        Map<Integer, String> stored = new LinkedHashMap<>();
        stored.put(101, "A");
        stored.put(102, "C");
        stored.put(103, "C");
        stored.put(104, null);
        when(exams.findAttemptAnswers(60)).thenReturn(stored);
        List<QuestionDTO> questionList = List.of(new QuestionDTO(101, PROGRAM_EXAM, "Quant", "2+2?", "1", "2", "3", "4", "Easy"));
        when(exams.getQuestionsForExam(PROGRAM_EXAM)).thenReturn(questionList);

        MyExamResultDTO r = service.myResult(PROGRAM_EXAM, "u1");

        verify(exams).findAttempt("u1", PROGRAM_EXAM, true);
        assertTrue(r.answersAvailable());
        assertEquals(60, r.attemptId());
        assertEquals(20, r.score());
        assertEquals(1, r.unanswered());
        assertEquals("C", r.results().get(1).userAnswer());
        assertFalse(r.showSolutions());
        assertNull(r.results().get(0).correctAnswer());
        assertEquals(questionList, r.questions());
        assertEquals(3, r.sections().size());
    }

    @Test
    void myResultOfOtherExamsUsesTheLatestAttempt() {
        when(exams.findAttempt("u1", OPEN_EXAM, false)).thenReturn(Optional.of(new AttemptRecord(70, 10, 1, 0, "t")));
        when(exams.findAttemptAnswers(70)).thenReturn(Map.of(101, "A"));

        MyExamResultDTO r = service.myResult(OPEN_EXAM, "u1");

        verify(exams).findAttempt("u1", OPEN_EXAM, false);
        assertTrue(r.showSolutions());
        assertEquals("A", r.results().get(0).correctAnswer());
    }

    @Test
    void myResultWithoutAttemptIs404() {
        when(exams.findAttempt(any(), anyInt(), anyBoolean())).thenReturn(Optional.empty());
        ProgramException e = assertThrows(ProgramException.class, () -> service.myResult(PROGRAM_EXAM, "u1"));
        assertEquals(404, e.getStatus());
        assertEquals(ExamService.NOT_SUBMITTED, e.getMessage());
    }

    @Test
    void oldAttemptWithoutStoredAnswersUsesAttemptScores() {
        when(exams.findAttempt("u1", PROGRAM_EXAM, true)).thenReturn(Optional.of(new AttemptRecord(61, 30, 3, 1, "t")));
        when(exams.findAttemptAnswers(61)).thenReturn(Map.of());

        MyExamResultDTO r = service.myResult(PROGRAM_EXAM, "u1");

        assertFalse(r.answersAvailable());
        assertEquals(30, r.score());
        assertEquals(3, r.rightAnswers());
        assertEquals(1, r.wrongAnswers());
        assertEquals(0, r.unanswered());
        assertEquals("75%", r.percentage());
        assertTrue(r.results().stream().allMatch(q -> q.userAnswer() == null && !q.isCorrect()));
        assertEquals(List.of(2, 1, 1), r.sections().stream().map(SectionResultDTO::total).toList());
        assertTrue(r.sections().stream().allMatch(s -> s.correct() == 0 && s.score() == 0));
    }

    @Test
    void answersForReplacedQuestionsDoNotCountAsAvailable() {
        assertFalse(ExamService.answersAvailable(QUESTIONS, Map.of(1, "A")));
        assertTrue(ExamService.answersAvailable(QUESTIONS, Map.of(104, "A")));
        assertFalse(ExamService.answersAvailable(QUESTIONS, null));
    }

    // ── Upload: Solution column ───────────────────────────────────────────
    @Test
    void excelSolutionColumnIsReadByHeader() throws IOException {
        try (Workbook wb = new XSSFWorkbook()) {
            Sheet sheet = wb.createSheet();
            row(sheet, 0, "Section", "Question", "Option A", "Option B", "Option C", "Option D", "Correct", "Difficulty", "  Answer   Explanation ");
            row(sheet, 1, "Quant", "6:4:3 equals?", "12:8:6", "1:2:3", "2:3:4", "3:4:6", "A", "Easy", "  Multiply each term by 2.\nSo 12:8:6.  ");
            row(sheet, 2, "Quant", "No solution here", "a", "b", "c", "d", "B", "", "   ");
            row(sheet, 3, "Quant", "Long", "a", "b", "c", "d", "C", "", "x".repeat(5000));

            List<QuestionRow> rows = new QuestionParserService().parseWorkbook(wb, 7);

            assertEquals(3, rows.size());
            assertEquals("Multiply each term by 2.\nSo 12:8:6.", rows.get(0).solution());
            assertEquals("Easy", rows.get(0).difficulty());
            assertNull(rows.get(1).solution());
            assertEquals("Medium", rows.get(1).difficulty());
            assertEquals(4000, rows.get(2).solution().length());
        }
    }

    @Test
    void solutionHeaderVariantsAndNoSolutionColumn() throws IOException {
        for (String header : List.of("Solution", "SOLUTIONS", "explanation", "Answer Explanation")) {
            try (Workbook wb = new XSSFWorkbook()) {
                Row h = wb.createSheet().createRow(0);
                h.createCell(3).setCellValue(header);
                assertEquals(3, QuestionParserService.solutionColumn(h), header);
            }
        }
        try (Workbook wb = new XSSFWorkbook()) {
            Sheet sheet = wb.createSheet();
            row(sheet, 0, "Section", "Question", "A", "B", "C", "D", "Correct", "Difficulty");
            row(sheet, 1, "Quant", "Q", "a", "b", "c", "d", "D", "Hard");
            List<QuestionRow> rows = new QuestionParserService().parseWorkbook(wb, 7);
            assertNull(rows.get(0).solution());
            assertEquals("D", rows.get(0).correctAnswer());
        }
        assertEquals(-1, QuestionParserService.solutionColumn(null));
    }

    private static void row(Sheet sheet, int index, String... values) {
        Row r = sheet.createRow(index);
        for (int i = 0; i < values.length; i++) r.createCell(i).setCellValue(values[i]);
    }
}
