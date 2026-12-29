package com.rk.dashboard.service;

import com.rk.dashboard.model.AssessmentDTO;
import com.rk.dashboard.model.ExamInfoDTO;
import com.rk.dashboard.model.ProgramAssessmentDTO;
import com.rk.dashboard.repository.AssessmentRepository;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.repository.ExamRepository.ExamBasics;
import com.rk.dashboard.repository.ProgramRepository;
import com.rk.dashboard.repository.ProgramRepository.ExamRow;
import com.rk.dashboard.repository.ProgramRepository.ProgramRow;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

import java.time.Clock;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/** Program exams open at their date + start time (India time); testers skip that and the one-attempt rule. */
class ProgramExamDateGateTest {

    private static final int EXAM = 155;
    private static final int OPEN_EXAM = 7;
    private static final String CODE = "ITCA";
    private static final String USER = "user_1";
    private static final String TODAY = "2026-12-30";
    private static final String TOMORROW = "2026-12-31";
    private static final String YESTERDAY = "2026-12-29";

    private ProgramRepository programs;
    private ExamRepository exams;
    private AssessmentRepository assessments;
    private ProgramService service;

    @BeforeEach
    void setUp() {
        programs = mock(ProgramRepository.class);
        exams = mock(ExamRepository.class);
        assessments = mock(AssessmentRepository.class);
        service = new ProgramService(programs, assessments, exams);
        at(15, 14);
        when(exams.findExamBasics(EXAM)).thenReturn(Optional.of(new ExamBasics(EXAM, "Aptitude Live Mock Test 1", 75, CODE)));
        when(exams.findExamBasics(OPEN_EXAM)).thenReturn(Optional.of(new ExamBasics(OPEN_EXAM, "Practice", 30, "ALL")));
        when(programs.findProgram(CODE)).thenReturn(Optional.of(
                new ProgramRow(CODE, "ITCA · GPREC Kurnool Exam Hall", null, null, null, true, null)));
        when(programs.isRegistered(CODE, USER)).thenReturn(true);
        when(programs.isHallOpen(CODE, USER)).thenReturn(true);
    }

    /** Sets the service clock to TODAY at hh:mm India time. */
    private void at(int hour, int minute) {
        ZonedDateTime now = ZonedDateTime.of(2026, 12, 30, hour, minute, 0, 0, ExamSchedule.ZONE);
        service.clock = Clock.fixed(now.toInstant(), ExamSchedule.ZONE);
    }

    private void examOn(String date, String schedule) {
        when(programs.findProgramExam(CODE, EXAM)).thenReturn(
                Optional.of(new ExamRow(EXAM, "Aptitude Live Mock Test 1", date, 75, schedule)));
    }

    private static void assertNotOpen(String message, Executable call) {
        ProgramException e = assertThrows(ProgramException.class, call);
        assertEquals(403, e.getStatus());
        assertEquals(ProgramException.EXAM_NOT_OPEN, e.getCode());
        assertEquals(message, e.getMessage());
    }

    @Test
    void futureDateBlocksInfoQuestionsAndSubmit() {
        examOn(TOMORROW, "Anytime");
        String message = "This exam opens on 31 Dec 2026.";
        assertNotOpen(message, () -> service.checkExamAccess(EXAM, USER, "ALL"));
        assertNotOpen(message, () -> service.checkQuestionsAccess(EXAM, USER, "ALL"));
        assertNotOpen(message, () -> service.assertCanSubmit(EXAM, USER));
    }

    @Test
    void startTimeTodayBlocksUntilThatMinute() {
        for (String schedule : new String[] { "15:15", "3:15 PM", "3:15pm", "03.15 p.m." }) {
            examOn(TODAY, schedule);
            at(15, 14);
            assertNotOpen("This exam opens today at 3:15 PM.", () -> service.checkQuestionsAccess(EXAM, USER, "ALL"));
            assertNotOpen("This exam opens today at 3:15 PM.", () -> service.assertCanSubmit(EXAM, USER));
            at(15, 15);
            assertTrue(service.checkQuestionsAccess(EXAM, USER, "ALL").isPresent(), schedule);
            assertEquals(CODE, service.assertCanSubmit(EXAM, USER), schedule);
        }
    }

    @Test
    void laterDayWithStartTimeSaysTheDayAndTime() {
        examOn(TOMORROW, "15:15");
        assertNotOpen("This exam opens on 31 Dec 2026 at 3:15 PM.", () -> service.checkExamAccess(EXAM, USER, "ALL"));
    }

    @Test
    void infoCarriesOpensAtAndTesterFlag() {
        examOn(TODAY, "15:15");
        at(16, 0);
        ExamInfoDTO info = service.checkExamAccess(EXAM, USER, "ALL").orElseThrow();
        assertEquals("2026-12-30T15:15+05:30", info.opensAt());
        assertFalse(info.tester());
        assertEquals(75, info.duration());
    }

    @Test
    void todayWithoutTimeAndPastDatesAreOpen() {
        for (String date : new String[] { TODAY, YESTERDAY }) {
            examOn(date, "Anytime");
            assertTrue(service.checkExamAccess(EXAM, USER, "ALL").isPresent());
            assertTrue(service.checkQuestionsAccess(EXAM, USER, "ALL").isPresent());
            assertEquals(CODE, service.assertCanSubmit(EXAM, USER));
        }
    }

    @Test
    void blankOrNonIsoDateDoesNotGate() {
        for (String date : new String[] { null, "", "  ", "Anytime", "30-12-2099", "2099/12/30" }) {
            examOn(date, "15:15");
            assertTrue(service.checkQuestionsAccess(EXAM, USER, "ALL").isPresent(), "date " + date);
            assertEquals(CODE, service.assertCanSubmit(EXAM, USER), "date " + date);
        }
    }

    @Test
    void alreadySubmittedKeeps409AndCanStillReadInfo() {
        examOn(TOMORROW, "15:15");
        when(exams.hasAttempt(USER, EXAM)).thenReturn(true);
        ProgramException questions = assertThrows(ProgramException.class, () -> service.checkQuestionsAccess(EXAM, USER, "ALL"));
        assertEquals(409, questions.getStatus());
        ProgramException submit = assertThrows(ProgramException.class, () -> service.assertCanSubmit(EXAM, USER));
        assertEquals(409, submit.getStatus());
        assertTrue(service.checkExamAccess(EXAM, USER, "ALL").isPresent());
    }

    @Test
    void closedHallStillComesFirst() {
        examOn(TOMORROW, "15:15");
        when(programs.isHallOpen(CODE, USER)).thenReturn(false);
        ProgramException e = assertThrows(ProgramException.class, () -> service.checkQuestionsAccess(EXAM, USER, "ALL"));
        assertEquals(ProgramException.HALL_LOCKED, e.getCode());
    }

    @Test
    void testersSkipTheOpeningTimeAndTheOneAttemptRule() {
        examOn(TOMORROW, "15:15");
        when(programs.isTester(CODE, USER)).thenReturn(true);
        when(exams.hasAttempt(USER, EXAM)).thenReturn(true);
        ExamInfoDTO info = service.checkExamAccess(EXAM, USER, "ALL").orElseThrow();
        assertTrue(info.tester());
        assertTrue(service.checkQuestionsAccess(EXAM, USER, "ALL").isPresent());
        assertEquals(CODE, service.assertCanSubmit(EXAM, USER));
        assertTrue(service.isTester(CODE, USER));
        assertFalse(service.isTester(null, USER));
    }

    @Test
    void testersStillNeedARegistrationAndAnOpenHall() {
        examOn(TOMORROW, "15:15");
        when(programs.isTester(CODE, USER)).thenReturn(true);
        when(programs.isHallOpen(CODE, USER)).thenReturn(false);
        assertEquals(ProgramException.HALL_LOCKED,
                assertThrows(ProgramException.class, () -> service.checkQuestionsAccess(EXAM, USER, "ALL")).getCode());
        when(programs.isRegistered(CODE, USER)).thenReturn(false);
        assertEquals(403, assertThrows(ProgramException.class, () -> service.assertCanSubmit(EXAM, USER)).getStatus());
    }

    @Test
    void nonProgramExamsIgnoreTheDate() {
        assertNull(service.assertCanSubmit(OPEN_EXAM, USER));
        assertTrue(service.checkQuestionsAccess(OPEN_EXAM, USER, "ALL").isPresent());
        verify(programs, never()).findProgramExam(anyString(), anyInt());
    }

    @Test
    void hallListShowsUpcomingUntilTheStartTimeAndNeverForTesters() {
        AssessmentDTO today = new AssessmentDTO(EXAM, "Aptitude Live Mock Test 1", "Exam", TODAY, 75, "15:15",
                "Not Attempted", "", null, CODE, null, null);
        AssessmentDTO done = new AssessmentDTO(9, "Older test", "Exam", YESTERDAY, 60, "Anytime",
                "Attempted", "", null, CODE, null, null);
        when(assessments.getAssessmentsForUserInCollege(USER, CODE)).thenReturn(List.of(today, done));

        List<ProgramAssessmentDTO> before = service.getProgramAssessments(CODE, USER);
        assertEquals("Upcoming", before.get(0).status());
        assertEquals("2026-12-30T15:15+05:30", before.get(0).opensAt());
        assertFalse(before.get(0).canReattempt());
        assertEquals("Attempted", before.get(1).status());

        at(15, 15);
        assertEquals("Not Attempted", service.getProgramAssessments(CODE, USER).get(0).status());

        at(9, 0);
        when(programs.isTester(CODE, USER)).thenReturn(true);
        List<ProgramAssessmentDTO> tester = service.getProgramAssessments(CODE, USER);
        assertEquals("Not Attempted", tester.get(0).status());
        assertTrue(tester.get(0).canReattempt());
        assertEquals("Attempted", tester.get(1).status());
        assertTrue(tester.get(1).canReattempt());
    }

    @Test
    void startTimesParseIn24And12HourForms() {
        assertEquals(LocalTime.of(15, 15), ExamSchedule.parseStartTime("15:15"));
        assertEquals(LocalTime.of(15, 15), ExamSchedule.parseStartTime(" 3:15 PM "));
        assertEquals(LocalTime.of(15, 15), ExamSchedule.parseStartTime("3:15pm"));
        assertEquals(LocalTime.of(9, 5), ExamSchedule.parseStartTime("9:05 am"));
        assertEquals(LocalTime.of(0, 30), ExamSchedule.parseStartTime("12:30 AM"));
        assertEquals(LocalTime.of(12, 30), ExamSchedule.parseStartTime("12:30 PM"));
        assertEquals(LocalTime.of(7, 0), ExamSchedule.parseStartTime("07.00"));
        for (String bad : new String[] { null, "", "Anytime", "25:00", "13:00 PM", "0:30 AM", "10:60", "3 PM" }) {
            assertNull(ExamSchedule.parseStartTime(bad), String.valueOf(bad));
        }
        assertEquals("2026-12-30T15:15+05:30", ExamSchedule.opensAtIso(TODAY, "3:15 PM"));
        assertEquals("2026-12-30T00:00+05:30", ExamSchedule.opensAtIso(TODAY, "Anytime"));
        assertNull(ExamSchedule.opensAtIso("Anytime", "15:15"));
        assertNull(ExamSchedule.parseDate("2026-13-40"));
    }
}
