package com.rk.dashboard.service;

import com.rk.dashboard.repository.AssessmentRepository;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.repository.ExamRepository.ExamBasics;
import com.rk.dashboard.repository.ProgramRepository;
import com.rk.dashboard.repository.ProgramRepository.ExamRow;
import com.rk.dashboard.repository.ProgramRepository.ProgramRow;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

import java.time.LocalDate;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/** Program exams open on their date (India time): no info, questions or submit before that day. */
class ProgramExamDateGateTest {

    private static final int EXAM = 155;
    private static final int OPEN_EXAM = 7;
    private static final String CODE = "ITCA";
    private static final String USER = "user_1";

    private ProgramRepository programs;
    private ExamRepository exams;
    private ProgramService service;

    @BeforeEach
    void setUp() {
        programs = mock(ProgramRepository.class);
        exams = mock(ExamRepository.class);
        service = new ProgramService(programs, mock(AssessmentRepository.class), exams);
        when(exams.findExamBasics(EXAM)).thenReturn(Optional.of(new ExamBasics(EXAM, "Aptitude Live Mock Test 1", 60, CODE)));
        when(exams.findExamBasics(OPEN_EXAM)).thenReturn(Optional.of(new ExamBasics(OPEN_EXAM, "Practice", 30, "ALL")));
        when(programs.findProgram(CODE)).thenReturn(Optional.of(
                new ProgramRow(CODE, "ITCA · GPREC Kurnool Exam Hall", null, null, null, true, null)));
        when(programs.isRegistered(CODE, USER)).thenReturn(true);
        when(programs.isHallOpen(CODE, USER)).thenReturn(true);
    }

    private void examOn(String date) {
        when(programs.findProgramExam(CODE, EXAM)).thenReturn(Optional.of(new ExamRow(EXAM, "Aptitude Live Mock Test 1", date, 60)));
    }

    private static LocalDate today() {
        return LocalDate.now(ProgramReports.REPORT_ZONE);
    }

    private static void assertNotOpen(LocalDate opens, Executable call) {
        ProgramException e = assertThrows(ProgramException.class, call);
        assertEquals(403, e.getStatus());
        assertEquals(ProgramException.EXAM_NOT_OPEN, e.getCode());
        assertEquals("This exam opens on " + opens.format(ProgramService.EXAM_OPENS_FORMAT) + ".", e.getMessage());
    }

    @Test
    void futureDateBlocksInfoQuestionsAndSubmit() {
        LocalDate tomorrow = today().plusDays(1);
        examOn(tomorrow.toString());
        assertNotOpen(tomorrow, () -> service.checkExamAccess(EXAM, USER, "ALL"));
        assertNotOpen(tomorrow, () -> service.checkQuestionsAccess(EXAM, USER, "ALL"));
        assertNotOpen(tomorrow, () -> service.assertCanSubmit(EXAM, USER));
    }

    @Test
    void todayAndPastDatesAreOpen() {
        for (LocalDate day : new LocalDate[] { today(), today().minusDays(1) }) {
            examOn(day.toString());
            assertTrue(service.checkExamAccess(EXAM, USER, "ALL").isPresent());
            assertTrue(service.checkQuestionsAccess(EXAM, USER, "ALL").isPresent());
            assertEquals(CODE, service.assertCanSubmit(EXAM, USER));
        }
    }

    @Test
    void blankOrNonIsoDateDoesNotGate() {
        for (String date : new String[] { null, "", "  ", "Anytime", "30-12-2099", "2099/12/30" }) {
            examOn(date);
            assertTrue(service.checkQuestionsAccess(EXAM, USER, "ALL").isPresent(), "date " + date);
            assertEquals(CODE, service.assertCanSubmit(EXAM, USER), "date " + date);
        }
    }

    @Test
    void alreadySubmittedKeeps409AndCanStillReadInfo() {
        examOn(today().plusDays(1).toString());
        when(exams.hasAttempt(USER, EXAM)).thenReturn(true);
        ProgramException questions = assertThrows(ProgramException.class, () -> service.checkQuestionsAccess(EXAM, USER, "ALL"));
        assertEquals(409, questions.getStatus());
        ProgramException submit = assertThrows(ProgramException.class, () -> service.assertCanSubmit(EXAM, USER));
        assertEquals(409, submit.getStatus());
        assertTrue(service.checkExamAccess(EXAM, USER, "ALL").isPresent());
    }

    @Test
    void closedHallStillComesFirst() {
        examOn(today().plusDays(1).toString());
        when(programs.isHallOpen(CODE, USER)).thenReturn(false);
        ProgramException e = assertThrows(ProgramException.class, () -> service.checkQuestionsAccess(EXAM, USER, "ALL"));
        assertEquals(ProgramException.HALL_LOCKED, e.getCode());
    }

    @Test
    void nonProgramExamsIgnoreTheDate() {
        assertNull(service.assertCanSubmit(OPEN_EXAM, USER));
        assertTrue(service.checkQuestionsAccess(OPEN_EXAM, USER, "ALL").isPresent());
        verify(programs, never()).findProgramExam(anyString(), anyInt());
    }

    @Test
    void parseExamDateAcceptsOnlyIsoDays() {
        assertEquals(LocalDate.of(2026, 12, 30), ProgramService.parseExamDate("2026-12-30"));
        assertEquals(LocalDate.of(2026, 12, 30), ProgramService.parseExamDate(" 2026-12-30 "));
        assertNull(ProgramService.parseExamDate(null));
        assertNull(ProgramService.parseExamDate(""));
        assertNull(ProgramService.parseExamDate("Anytime"));
        assertNull(ProgramService.parseExamDate("2026-13-40"));
    }
}
