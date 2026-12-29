package com.rk.dashboard.service;

import com.rk.dashboard.model.ExamSettingsDTO;
import com.rk.dashboard.model.ProgramResultRowDTO;
import com.rk.dashboard.model.ProgramResultsDTO;
import com.rk.dashboard.model.ProgramStudentRow;
import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.repository.AssessmentRepository;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.repository.ProgramRepository;
import com.rk.dashboard.repository.ProgramRepository.AttemptRow;
import com.rk.dashboard.repository.ProgramRepository.ExamRow;
import com.rk.dashboard.repository.ProgramRepository.ProgramRow;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** Coordinator results use the exam's marking and leave staff testers out of every row, count and statistic. */
class ProgramResultsScoringTest {

    private static final String CODE = "ITCA";
    private static final int EXAM = 155;
    private static final List<QuestionKey> KEYS = List.of(
            new QuestionKey(1, "Quant", "q1", "A", null),
            new QuestionKey(2, "Quant", "q2", "B", null),
            new QuestionKey(3, "Verbal", "q3", "C", null),
            new QuestionKey(4, "Verbal", "q4", "D", null));

    private ProgramRepository programs;
    private ExamRepository exams;
    private ProgramService service;

    @BeforeEach
    void setUp() {
        programs = mock(ProgramRepository.class);
        exams = mock(ExamRepository.class);
        service = new ProgramService(programs, mock(AssessmentRepository.class), exams);
        when(programs.findProgram(CODE)).thenReturn(Optional.of(
                new ProgramRow(CODE, "ITCA · GPREC Kurnool Exam Hall", null, null, null, true, null)));
        when(programs.findProgramExam(CODE, EXAM)).thenReturn(Optional.of(
                new ExamRow(EXAM, "Aptitude Live Mock Test 1", "2026-12-30", 75, "3:15 PM")));
        when(exams.findQuestionKeys(EXAM)).thenReturn(KEYS);
        when(exams.findSettings(EXAM)).thenReturn(Optional.of(new ExamSettingsDTO(false, true, 0, true, 1.0, 0.25)));
        when(programs.listRoster(CODE)).thenReturn(List.of(row("R1"), row("R2"), row("R3"), row("STAFF1")));
        when(programs.registeredRolls(CODE)).thenReturn(Set.of("R1", "R2", "STAFF1"));
        when(programs.testerRolls(CODE)).thenReturn(Set.of("STAFF1"));
        when(programs.listAttemptsOfRegistered(CODE, EXAM)).thenReturn(List.of(
                new AttemptRow(10, "R1", 3, 3, 1, "2026-12-30T15:20+05:30"),        // 3 − 0.25 = 2.75
                new AttemptRow(11, "STAFF1", 4, 4, 0, "2026-12-30T15:21+05:30"),    // tester: left out
                new AttemptRow(12, "R2", 0, 1, 3, "2026-12-30T15:22+05:30")));      // 1 − 0.75 = 0.25
        when(programs.findAnswersForAttempts(any())).thenReturn(Map.of());
    }

    private static ProgramStudentRow row(String roll) {
        return new ProgramStudentRow(roll, "Name " + roll, null, null, null, null);
    }

    @Test
    void resultsCarryTheMarkingAndLeaveTestersOut() {
        ProgramResultsDTO r = service.getResults(CODE, EXAM);

        assertEquals(new ProgramResultsDTO.Assessment(EXAM, "Aptitude Live Mock Test 1", "2026-12-30", 75, 4,
                4.0, 1.0, 0.25), r.assessment());
        assertEquals(List.of("R1", "R2", "R3"), r.rows().stream().map(ProgramResultRowDTO::rollNumber).toList());
        assertEquals(3, r.summary().rosterSize());
        assertEquals(2, r.summary().registered());
        assertEquals(2, r.summary().attempted());
        assertEquals(2.75, r.summary().highestScore());
        assertEquals(0.25, r.summary().lowestScore());
        assertEquals(2.75, r.rows().get(0).score());
        assertEquals(0.25, r.rows().get(1).score());
        assertNull(r.rows().get(2).score());
    }

    @Test
    void excelShowsTheMarking() throws IOException {
        byte[] bytes = service.resultsReport(CODE, EXAM).content();
        try (Workbook wb = new XSSFWorkbook(new ByteArrayInputStream(bytes))) {
            String info = wb.getSheetAt(0).getRow(1).getCell(0).getStringCellValue();
            assertTrue(info.contains("Marking: +1 per correct, -0.25 per wrong (max 4)"), info);
            Sheet summary = wb.getSheet("Summary");
            boolean found = false;
            for (int i = 0; i <= summary.getLastRowNum(); i++) {
                if (summary.getRow(i) != null && "Maximum marks".equals(summary.getRow(i).getCell(0).getStringCellValue())) {
                    assertEquals(4.0, summary.getRow(i).getCell(1).getNumericCellValue());
                    found = true;
                }
            }
            assertTrue(found, "Summary sheet has Maximum marks");
        }
        assertEquals("+10 per correct, no negative marking (max 500)",
                ProgramReports.markingText(new ProgramResultsDTO.Assessment(1, "t", null, 60, 50)));
    }

    @Test
    void defaultMarkingWhenTheExamHasNoScoringRow() {
        when(exams.findSettings(EXAM)).thenReturn(Optional.empty());
        ProgramResultsDTO r = service.getResults(CODE, EXAM);
        assertEquals(40.0, r.assessment().maxScore());
        assertEquals(30.0, r.rows().get(0).score());   // 3 right × 10, wrong answers cost nothing
        verify(programs, atLeastOnce()).testerRolls(CODE);
    }
}
