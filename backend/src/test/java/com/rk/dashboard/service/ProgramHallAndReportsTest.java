package com.rk.dashboard.service;

import com.rk.dashboard.model.ProgramResultRowDTO;
import com.rk.dashboard.model.ProgramResultsDTO;
import com.rk.dashboard.model.ProgramStudentRow;
import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.QuestionStatDTO;
import com.rk.dashboard.model.SectionScoreDTO;
import com.rk.dashboard.model.QuestionResultDTO;
import com.rk.dashboard.model.SubmitAttemptResponse;
import com.rk.dashboard.repository.ProgramRepository.AttemptRow;
import com.rk.dashboard.repository.ProgramRepository.RosterStatusRow;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/** Pure-logic tests for exam halls v2: verified email, aliases, coordinators, results maths and reports. */
class ProgramHallAndReportsTest {

    // ── Email masking ─────────────────────────────────────────────────────
    @Test
    void maskEmailKeepsFirstTwoAndLastCharOfLocalPart() {
        assertEquals("25*******4@gprec.ac.in", ProgramService.maskEmail("259xa01234@gprec.ac.in"));
        assertEquals("ra*i@college.edu", ProgramService.maskEmail("ravi@college.edu"));
        assertEquals("ab*d@x.com", ProgramService.maskEmail(" abcd@x.com "));
    }

    @Test
    void maskEmailShortLocalPartKeepsOnlyFirstChar() {
        assertEquals("a**@x.com", ProgramService.maskEmail("abc@x.com"));
        assertEquals("a*@x.com", ProgramService.maskEmail("ab@x.com"));
        assertEquals("a@x.com", ProgramService.maskEmail("a@x.com"));
        assertNull(ProgramService.maskEmail(null));
    }

    // ── Verified email matching ───────────────────────────────────────────
    @Test
    void verifiedEmailMatchIgnoresCaseAndWhitespace() {
        assertEquals("259xa01234@gprec.ac.in", ProgramService.matchVerifiedEmail(" 259XA01234@gprec.ac.in ",
                List.of("someone@gmail.com", "  259xa01234@GPREC.AC.IN ")));
        assertEquals("r@x.com", ProgramService.matchVerifiedEmail("r@x.com", Arrays.asList(null, "R@X.COM")));
    }

    @Test
    void verifiedEmailMissingDoesNotMatch() {
        assertNull(ProgramService.matchVerifiedEmail("259xa01234@gprec.ac.in", List.of("someone@gmail.com")));
        assertNull(ProgramService.matchVerifiedEmail("259xa01234@gprec.ac.in", List.of()));
        assertNull(ProgramService.matchVerifiedEmail("259xa01234@gprec.ac.in", null));
        assertNull(ProgramService.matchVerifiedEmail("  ", List.of("  ")));
        assertNull(ProgramService.matchVerifiedEmail(null, List.of("a@b.com")));
    }

    // ── Alias-aware name matching ─────────────────────────────────────────
    @Test
    void nameMatchesRosterNameOrAnyAlias() {
        List<String> aliases = List.of("Talari Venkata Sunny", "T V Sunny");
        assertTrue(ProgramService.namesMatchAny("Sunny Talari", "Sunny Talari", aliases));
        assertTrue(ProgramService.namesMatchAny("Talari Venkata Sunny", "TALARI SUNNY", aliases));
        assertTrue(ProgramService.namesMatchAny("venkata sunny", "TALARI SUNNY", aliases));
        assertFalse(ProgramService.namesMatchAny("Ravi Kumar", "TALARI SUNNY", aliases));
        assertFalse(ProgramService.namesMatchAny("Ravi Kumar", "TALARI SUNNY", null));
        assertTrue(ProgramService.namesMatchAny("Talari Sunny", "TALARI SUNNY", null));
    }

    @Test
    void renamedStudentsRecordsOnlyRealSpellingChanges() {
        Map<String, String> stored = new LinkedHashMap<>();
        stored.put("R1", "Talari Venkata Sunny");
        stored.put("R2", "Ravi Kumar");
        stored.put("R3", "Anil  Bhaskar");
        List<ProgramStudentRow> imported = List.of(
                student("R1", "T Venkata Sunny"),     // changed -> alias of old name
                student("R2", "RAVI KUMAR"),          // same apart from case -> no alias
                student("R3", "Anil Bhaskar"),        // same apart from spacing -> no alias
                student("R4", "New Student"));        // new roll -> no alias
        assertEquals(Map.of("R1", "Talari Venkata Sunny"), ProgramService.renamedStudents(stored, imported));
    }

    // ── Coordinator email validation ──────────────────────────────────────
    @Test
    void coordinatorEmailIsTrimmedAndLowercased() {
        assertEquals("atpo@gprec.ac.in", ProgramService.normalizeCoordinatorEmail("  ATPO@GPREC.ac.in "));
    }

    @Test
    void invalidCoordinatorEmailIsRejectedWith400() {
        for (String bad : Arrays.asList(null, "", "   ", "atpo", "atpo@gprec", "a b@x.com", "a@@x.com", "@x.com",
                "a@x.", "a".repeat(250) + "@x.com")) {
            ProgramException e = assertThrows(ProgramException.class,
                    () -> ProgramService.normalizeCoordinatorEmail(bad), String.valueOf(bad));
            assertEquals(400, e.getStatus());
        }
    }

    // ── Error body ────────────────────────────────────────────────────────
    @Test
    void errorBodyOmitsNullFields() {
        assertEquals(Map.of("error", "x"), new ProgramException(403, "x").toBody());
        assertEquals(Map.of("error", "x", "code", "HALL_LOCKED"), new ProgramException(403, "x", "HALL_LOCKED").toBody());
        assertEquals(Map.of("error", "x", "code", "EMAIL_VERIFICATION_REQUIRED", "maskedEmail", "a*@x.com"),
                new ProgramException(403, "x", "EMAIL_VERIFICATION_REQUIRED", "a*@x.com").toBody());
        ProgramException locked = ProgramService.hallLocked();
        assertEquals(403, locked.getStatus());
        assertEquals(ProgramException.HALL_LOCKED, locked.getCode());
        ProgramException submitted = ProgramService.alreadySubmitted();
        assertEquals(409, submitted.getStatus());
        assertEquals(ProgramException.ALREADY_SUBMITTED, submitted.getCode());
    }

    @Test
    void visibleResultsHideAnswerKeyAndSolutionWhenSolutionsAreOff() {
        List<QuestionResultDTO> results = List.of(
                new QuestionResultDTO(1, "A", "A", true, "Quant", "Because."),
                new QuestionResultDTO(2, "B", "C", false, "Quant", null),
                new QuestionResultDTO(3, null, "D", false, "Verbal", "Step 1\nStep 2"));
        List<QuestionResultDTO> hidden = ExamResults.visibleResults(results, false);
        assertEquals(3, hidden.size());
        assertTrue(hidden.stream().allMatch(q -> q.correctAnswer() == null && q.solution() == null));
        assertEquals("B", hidden.get(1).userAnswer());
        assertEquals("Verbal", hidden.get(2).section());
        assertTrue(hidden.get(0).isCorrect());
        assertEquals(results, ExamResults.visibleResults(results, true));
    }

    // ── Results maths ─────────────────────────────────────────────────────
    @Test
    void percentageRoundsToOneDecimal() {
        assertEquals(66.7, ProgramReports.percentage(2, 3));
        assertEquals(33.3, ProgramReports.percentage(1, 3));
        assertEquals(12.5, ProgramReports.percentage(1, 8));
        assertEquals(100.0, ProgramReports.percentage(50, 50));
        assertEquals(0.0, ProgramReports.percentage(0, 50));
        assertEquals(0.0, ProgramReports.percentage(3, 0));
        assertEquals(86.0, ProgramReports.percentage(43, 50));
        assertEquals(0.2, ProgramReports.round1(0.15));
    }

    @Test
    void unansweredIsTotalMinusRightMinusWrongAndNeverNegative() {
        assertEquals(10, ProgramReports.unanswered(50, 30, 10));
        assertEquals(0, ProgramReports.unanswered(50, 40, 10));
        assertEquals(0, ProgramReports.unanswered(40, 40, 10));
    }

    @Test
    void resultRowsUseFirstAttemptOfRegisteredStudents() {
        List<ProgramStudentRow> roster = List.of(student("R1", "Anil"), student("R2", "Bala"), student("R3", "Chitra"),
                student("R4", "Divya"));
        Set<String> registered = Set.of("R1", "R2", "R3");
        List<AttemptRow> attempts = new ArrayList<>(List.of(
                new AttemptRow(9, "R1", 200, 20, 5, "2026-12-21T10:30+05:30"),
                new AttemptRow(3, "R1", 300, 30, 10, "2026-12-21T10:00+05:30"),    // first attempt (lowest id)
                new AttemptRow(5, "R2", 450, 45, 5, "2026-12-21T10:05+05:30"),
                new AttemptRow(7, "R4", 500, 50, 0, "2026-12-21T10:05+05:30"))); // R4 not registered: ignored

        List<ProgramResultRowDTO> rows = ProgramReports.buildRows(roster, registered, attempts, 50);

        assertEquals(List.of("R1", "R2", "R3", "R4"), rows.stream().map(ProgramResultRowDTO::rollNumber).toList());
        ProgramResultRowDTO r1 = rows.get(0);
        assertTrue(r1.registered());
        assertTrue(r1.attempted());
        assertEquals(300, r1.score());
        assertEquals(30, r1.rightAnswers());
        assertEquals(10, r1.wrongAnswers());
        assertEquals(10, r1.unanswered());
        assertEquals(50, r1.totalQuestions());
        assertEquals(60.0, r1.percentage());
        assertEquals("2026-12-21T10:00+05:30", r1.submittedAt());
        assertEquals(2, r1.attempts());

        ProgramResultRowDTO r3 = rows.get(2);
        assertTrue(r3.registered());
        assertFalse(r3.attempted());
        assertNull(r3.score());
        assertNull(r3.percentage());
        assertNull(r3.unanswered());
        assertEquals(0, r3.attempts());

        ProgramResultRowDTO r4 = rows.get(3);
        assertFalse(r4.registered());
        assertFalse(r4.attempted());
        assertEquals(0, r4.attempts());

        ProgramResultsDTO.Summary s = ProgramReports.summarize(rows);
        assertEquals(4, s.rosterSize());
        assertEquals(3, s.registered());
        assertEquals(2, s.attempted());
        assertEquals(75.0, s.averagePercentage());   // (60.0 + 90.0) / 2
        assertEquals(450, s.highestScore());
    }

    @Test
    void summaryOfNobodyAttemptedHasNullAverageAndHighest() {
        List<ProgramResultRowDTO> rows = ProgramReports.buildRows(List.of(student("R1", "Anil")), Set.of(), List.of(), 10);
        ProgramResultsDTO.Summary s = ProgramReports.summarize(rows);
        assertEquals(1, s.rosterSize());
        assertEquals(0, s.registered());
        assertEquals(0, s.attempted());
        assertNull(s.averagePercentage());
        assertNull(s.highestScore());
    }

    @Test
    void groupStatsPerBranch() {
        List<ProgramStudentRow> roster = List.of(
                new ProgramStudentRow("R1", "A", null, "CSE", null, "B1"),
                new ProgramStudentRow("R2", "B", null, "cse", null, "B1"),
                new ProgramStudentRow("R3", "C", null, null, null, "B2"));
        List<ProgramResultRowDTO> rows = ProgramReports.buildRows(roster, Set.of("R1", "R2", "R3"),
                List.of(new AttemptRow(1, "R1", 80, 8, 2, null)), 10);
        List<ProgramReports.GroupStats> byBranch = ProgramReports.groupStats(rows, ProgramResultRowDTO::branch);
        assertEquals(2, byBranch.size());
        assertEquals(new ProgramReports.GroupStats("(not set)", 1, 0, null), byBranch.get(0));
        assertEquals(new ProgramReports.GroupStats("CSE", 2, 1, 80.0), byBranch.get(1));
    }

    @Test
    void formatTimeShowsIst() {
        assertEquals("21-12-2026 10:00", ProgramReports.formatTime("2026-12-21T04:30Z"));
        assertEquals("21-12-2026 10:00", ProgramReports.formatTime("2026-12-21T10:00+05:30"));
        assertEquals("", ProgramReports.formatTime(null));
        assertEquals("garbage", ProgramReports.formatTime("garbage"));
    }

    // ── Workbooks ─────────────────────────────────────────────────────────
    @Test
    void resultsWorkbookHasResultsAndSummarySheets() throws IOException {
        List<ProgramResultRowDTO> rows = ProgramReports.buildRows(
                List.of(student("R1", "Anil"), student("R2", "Bala")), Set.of("R1"),
                List.of(new AttemptRow(1, "R1", 400, 40, 5, "2026-12-21T10:00+05:30")), 50);
        ProgramResultsDTO results = new ProgramResultsDTO(
                new ProgramResultsDTO.Assessment(7, "Aptitude Mock Test 1", "2026-12-21", 60, 50),
                ProgramReports.summarize(rows), rows, List.of(), List.of());

        byte[] bytes = ProgramReports.resultsWorkbook("ITCA, GPREC Exam Hall", results, OffsetDateTime.now());

        try (Workbook wb = new XSSFWorkbook(new ByteArrayInputStream(bytes))) {
            Sheet sheet = wb.getSheet("Results");
            assertNotNull(sheet);
            assertNotNull(wb.getSheet("Summary"));
            assertTrue(sheet.getRow(0).getCell(0).getStringCellValue().contains("Aptitude Mock Test 1"));
            Row header = sheet.getRow(3);
            for (int c = 0; c < ProgramReports.RESULT_HEADERS.size(); c++) {
                assertEquals(ProgramReports.RESULT_HEADERS.get(c), header.getCell(c).getStringCellValue());
            }
            assertTrue(wb.getFontAt(header.getCell(0).getCellStyle().getFontIndex()).getBold());
            Row first = sheet.getRow(4);
            assertEquals(1, first.getCell(0).getNumericCellValue());   // rank
            assertEquals("R1", first.getCell(2).getStringCellValue());
            assertEquals(400, first.getCell(9).getNumericCellValue());
            assertEquals(5, first.getCell(12).getNumericCellValue());   // unanswered
            assertEquals(80.0, first.getCell(14).getNumericCellValue());
            assertEquals("21-12-2026 10:00", first.getCell(15).getStringCellValue());
            assertEquals("No", sheet.getRow(5).getCell(7).getStringCellValue());
            assertEquals(org.apache.poi.ss.usermodel.CellType.BLANK, sheet.getRow(5).getCell(0).getCellType());
            assertEquals(4, sheet.getPaneInformation().getHorizontalSplitPosition());
        }
    }

    @Test
    void studentsWorkbookListsRoster() throws IOException {
        byte[] bytes = ProgramReports.studentsWorkbook(List.of(
                new RosterStatusRow("R1", "Anil", "CSE", "B1", "r1@gprec.ac.in", true, "2026-12-21T10:00+05:30", true),
                new RosterStatusRow("R2", "Bala", null, null, null, false, null, false)));
        try (Workbook wb = new XSSFWorkbook(new ByteArrayInputStream(bytes))) {
            Sheet sheet = wb.getSheet("Students");
            assertNotNull(sheet);
            for (int c = 0; c < ProgramReports.STUDENT_HEADERS.size(); c++) {
                assertEquals(ProgramReports.STUDENT_HEADERS.get(c), sheet.getRow(0).getCell(c).getStringCellValue());
            }
            assertEquals("Yes", sheet.getRow(1).getCell(7).getStringCellValue());
            assertEquals("No", sheet.getRow(2).getCell(5).getStringCellValue());
            assertEquals(2, sheet.getLastRowNum());
        }
    }

    // ── v3: sections, question analysis, ranks ────────────────────────────
    private static final List<QuestionKey> KEYS = List.of(
            new QuestionKey(1, "Quant", "Q1 " + "x".repeat(200), "A", null),
            new QuestionKey(2, "Quant", "Q2", "B", null),
            new QuestionKey(3, "Verbal", "Q3", "C", null));

    private static Map<Integer, String> answers(String q1, String q2, String q3) {
        Map<Integer, String> m = new LinkedHashMap<>();
        m.put(1, q1);
        m.put(2, q2);
        m.put(3, q3);
        return m;
    }

    private static List<ProgramResultRowDTO> sectionRows() {
        List<ProgramStudentRow> roster = List.of(student("R1", "Anil"), student("R2", "Bala"), student("R3", "Chitra"),
                student("R4", "Divya"));
        List<AttemptRow> attempts = List.of(
                new AttemptRow(10, "R1", 30, 3, 0, null),
                new AttemptRow(11, "R2", 10, 1, 1, null),
                new AttemptRow(12, "R3", 30, 3, 0, null),      // old attempt: no stored answers
                new AttemptRow(13, "R2", 30, 3, 0, null));     // R2's second attempt: not counted
        Map<Integer, Map<Integer, String>> stored = Map.of(
                10, answers("A", "B", "C"),
                11, answers("A", null, "D"),
                13, answers("A", "B", "C"));
        return ProgramReports.buildRows(roster, Set.of("R1", "R2", "R3"), attempts, 3, KEYS, stored);
    }

    @Test
    void rowsCarrySectionScoresFromTheFirstAttempt() {
        List<ProgramResultRowDTO> rows = sectionRows();
        assertEquals(List.of(new SectionScoreDTO("Quant", 2, 2), new SectionScoreDTO("Verbal", 1, 1)), rows.get(0).sections());
        assertEquals(List.of(new SectionScoreDTO("Quant", 1, 2), new SectionScoreDTO("Verbal", 0, 1)), rows.get(1).sections());
        assertEquals(List.of(), rows.get(2).sections());   // attempted, no stored answers
        assertEquals(List.of(), rows.get(3).sections());   // not attempted
        assertEquals(10, rows.get(1).score());
        assertEquals(2, rows.get(1).attempts());
    }

    @Test
    void summaryHasLowestScoreAndPassCount() {
        ProgramResultsDTO.Summary s = ProgramReports.summarize(sectionRows());
        assertEquals(30, s.highestScore());
        assertEquals(10, s.lowestScore());
        assertEquals(2, s.passCount());   // 100%, 33.3% (fail), 100%
        assertEquals(3, s.attempted());
    }

    @Test
    void denseRanksShareTiesAndSkipNonAttempted() {
        assertEquals(java.util.Arrays.asList(1, 2, 1, null), ProgramReports.denseRanks(sectionRows()));
    }

    @Test
    void questionStatsCountOptionsAndPercentOfStudents() {
        List<QuestionStatDTO> stats = ProgramReports.questionStats(KEYS,
                List.of(answers("A", "B", "C"), answers("A", null, "D"), answers("B", "B", null)));
        QuestionStatDTO q1 = stats.get(0);
        assertEquals(1, q1.number());
        assertEquals(120, q1.text().length());
        assertEquals("A", q1.correctAnswer());
        assertEquals(3, q1.attempted());
        assertEquals(2, q1.correct());
        assertEquals(66.7, q1.correctPercent());
        assertEquals(Map.of("A", 2, "B", 1, "C", 0, "D", 0, "skipped", 0), q1.optionCounts());
        QuestionStatDTO q3 = stats.get(2);
        assertEquals("Verbal", q3.section());
        assertEquals(2, q3.attempted());
        assertEquals(33.3, q3.correctPercent());
        assertEquals(1, q3.optionCounts().get("skipped"));
        assertEquals(0.0, ProgramReports.questionStats(KEYS, List.of()).get(0).correctPercent());
    }

    @Test
    void sectionSummaryAveragesOverStudentsWithStoredAnswers() {
        List<ProgramReports.SectionSummary> summary = ProgramReports.sectionSummary(List.of("Quant", "Verbal", "Logic"),
                Map.of("Quant", 2, "Verbal", 1), sectionRows());
        assertEquals(new ProgramReports.SectionSummary("Quant", 2, 1.5, 75.0, 2, 1), summary.get(0));
        assertEquals(new ProgramReports.SectionSummary("Verbal", 1, 0.5, 50.0, 1, 0), summary.get(1));
        assertEquals(new ProgramReports.SectionSummary("Logic", 0, null, null, null, null), summary.get(2));
    }

    @Test
    void resultsWorkbookHasRankSectionColumnsAndAnalysisSheets() throws IOException {
        List<ProgramResultRowDTO> rows = sectionRows();
        List<Map<Integer, String>> sets = List.of(answers("A", "B", "C"), answers("A", null, "D"));
        ProgramResultsDTO results = new ProgramResultsDTO(
                new ProgramResultsDTO.Assessment(7, "Aptitude Live Mock Test 1", "2026-12-21", 60, 3),
                ProgramReports.summarize(rows), rows, List.of("Quant", "Verbal"), ProgramReports.questionStats(KEYS, sets));

        byte[] bytes = ProgramReports.resultsWorkbook("ITCA, GPREC Exam Hall", results, OffsetDateTime.now());

        try (Workbook wb = new XSSFWorkbook(new ByteArrayInputStream(bytes))) {
            Sheet sheet = wb.getSheet("Results");
            Row header = sheet.getRow(3);
            int base = ProgramReports.RESULT_HEADERS.size();
            assertEquals("Rank", header.getCell(0).getStringCellValue());
            assertEquals("Roll Number", header.getCell(2).getStringCellValue());
            assertEquals("Quant (/2)", header.getCell(base).getStringCellValue());
            assertEquals("Verbal (/1)", header.getCell(base + 1).getStringCellValue());
            assertEquals(2, sheet.getRow(4).getCell(base).getNumericCellValue());          // R1 Quant
            assertEquals(0, sheet.getRow(5).getCell(base + 1).getNumericCellValue());      // R2 Verbal
            assertEquals(org.apache.poi.ss.usermodel.CellType.BLANK, sheet.getRow(7).getCell(base).getCellType()); // R4

            Sheet sections = wb.getSheet("Section Summary");
            assertNotNull(sections);
            assertEquals("Average %", sections.getRow(0).getCell(3).getStringCellValue());
            assertEquals("Quant", sections.getRow(1).getCell(0).getStringCellValue());
            assertEquals(75.0, sections.getRow(1).getCell(3).getNumericCellValue());
            assertEquals(1, sections.getPaneInformation().getHorizontalSplitPosition());

            Sheet questions = wb.getSheet("Question Analysis");
            assertNotNull(questions);
            assertEquals("Q No", questions.getRow(0).getCell(0).getStringCellValue());
            assertEquals("A", questions.getRow(1).getCell(3).getStringCellValue());
            assertEquals(100.0, questions.getRow(1).getCell(4).getNumericCellValue());
            assertEquals(1, questions.getRow(2).getCell(9).getNumericCellValue());          // Q2 skipped once
            assertNotNull(wb.getSheet("Summary"));
        }
    }

    private static ProgramStudentRow student(String roll, String name) {
        return new ProgramStudentRow(roll, name, null, null, null, null);
    }
}
