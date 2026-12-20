package com.rk.dashboard.service;

import com.rk.dashboard.model.ProgramStudentRow;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** Pure-logic tests for exam programs (no Spring context, no database). */
class ProgramServiceTest {

    // ── Roll number normalisation ─────────────────────────────────────────
    @Test
    void normalizeRollRemovesWhitespaceAndUppercases() {
        assertEquals("22R91A0501", ProgramService.normalizeRoll(" 22r91a 0501 "));
        assertEquals("22R91A0501", ProgramService.normalizeRoll("22r9\t1a05 01\n"));
        assertEquals("", ProgramService.normalizeRoll("   "));
        assertEquals("", ProgramService.normalizeRoll(null));
    }

    @Test
    void cleanNameTrimsAndCollapsesSpaces() {
        assertEquals("Talari Venkata Sunny", ProgramService.cleanName("  Talari   Venkata\tSunny "));
        assertEquals("", ProgramService.cleanName(null));
    }

    // ── Name matching ─────────────────────────────────────────────────────
    private static void assertMatchBothWays(String a, String b) {
        assertTrue(ProgramService.namesMatch(a, b), a + " vs " + b);
        assertTrue(ProgramService.namesMatch(b, a), b + " vs " + a);
    }

    private static void assertNoMatchBothWays(String a, String b) {
        assertFalse(ProgramService.namesMatch(a, b), a + " vs " + b);
        assertFalse(ProgramService.namesMatch(b, a), b + " vs " + a);
    }

    @Test
    void exactNameMatches() {
        assertMatchBothWays("Talari Venkata Sunny", "Talari Venkata Sunny");
    }

    @Test
    void caseDotsAndExtraSpacesMatch() {
        assertMatchBothWays("talari  venkata   sunny", "TALARI VENKATA SUNNY");
        assertMatchBothWays("T. Venkata. Sunny", "T Venkata Sunny");
        assertMatchBothWays("T.V.Sunny", "TV Sunny");
    }

    @Test
    void reorderedNameMatches() {
        assertMatchBothWays("Sunny Talari Venkata", "Talari Venkata Sunny");
    }

    @Test
    void initialMatchesFullSurname() {
        assertMatchBothWays("T Venkata Sunny", "Talari Venkata Sunny");
        assertMatchBothWays("T. Venkata Sunny", "Talari Venkata Sunny");
    }

    @Test
    void droppedSurnameMatches() {
        assertMatchBothWays("Ravi Kumar", "Ravi Kumar Reddy");
    }

    @Test
    void singleFirstNameDoesNotMatchLongerName() {
        assertNoMatchBothWays("Ravi", "Ravi Kumar Reddy");
    }

    @Test
    void differentNameDoesNotMatch() {
        assertNoMatchBothWays("Suresh Babu", "Ravi Kumar Reddy");
        assertNoMatchBothWays("Ravi Kumar Naidu", "Ravi Kumar Reddy");
    }

    @Test
    void initialsOnlyDoNotMatch() {
        assertNoMatchBothWays("A B", "Anil Bhaskar");
        assertNoMatchBothWays("R K", "Ravi Kumar Reddy");
    }

    @Test
    void emptyNamesDoNotMatch() {
        assertFalse(ProgramService.namesMatch("", "Ravi Kumar"));
        assertFalse(ProgramService.namesMatch("...", "Ravi Kumar"));
        assertFalse(ProgramService.namesMatch(null, null));
    }

    // ── Program code ──────────────────────────────────────────────────────
    @Test
    void programCodeIsNormalisedAndValidated() {
        assertEquals("ITCA", ProgramService.validateProgramCode("  itca "));
        assertEquals("ITCA_2026-B", ProgramService.validateProgramCode("itca_2026-b"));
        assertTrue(ProgramService.isValidProgramCode("AB"));
        assertTrue(ProgramService.isValidProgramCode("A".repeat(30)));
        assertFalse(ProgramService.isValidProgramCode("A"));
        assertFalse(ProgramService.isValidProgramCode("A".repeat(31)));
        assertFalse(ProgramService.isValidProgramCode("IT CA"));
        assertFalse(ProgramService.isValidProgramCode("ITCA!"));
        assertFalse(ProgramService.isValidProgramCode("itca"));   // must already be normalised
        assertFalse(ProgramService.isValidProgramCode("ALL"));
    }

    @Test
    void invalidOrReservedProgramCodeIsRejected() {
        assertThrows(IllegalArgumentException.class, () -> ProgramService.validateProgramCode("all"));
        assertThrows(IllegalArgumentException.class, () -> ProgramService.validateProgramCode("x"));
        assertThrows(IllegalArgumentException.class, () -> ProgramService.validateProgramCode("IT CA"));
        assertThrows(IllegalArgumentException.class, () -> ProgramService.validateProgramCode(null));
    }

    // ── Roll number pattern ───────────────────────────────────────────────
    @Test
    void rollPatternValidation() {
        assertNull(ProgramService.validateRollPattern(null));
        assertNull(ProgramService.validateRollPattern("   "));
        assertEquals("\\d{2}[A-Z0-9]{8}", ProgramService.validateRollPattern("  \\d{2}[A-Z0-9]{8} "));
        assertThrows(IllegalArgumentException.class, () -> ProgramService.validateRollPattern("[A-Z"));
        assertThrows(IllegalArgumentException.class, () -> ProgramService.validateRollPattern("(\\d+"));
        assertThrows(IllegalArgumentException.class, () -> ProgramService.validateRollPattern("a".repeat(256)));
    }

    @Test
    void rollPatternMatchesWholeRollCaseInsensitively() {
        String pattern = "\\d{2}[A-Z]\\d{2}[A-Z]\\d{4}";
        assertTrue(ProgramService.matchesRollPattern(pattern, "22R91A0501"));
        assertTrue(ProgramService.matchesRollPattern("\\d{2}[a-z]\\d{2}[a-z]\\d{4}", "22R91A0501"));
        assertFalse(ProgramService.matchesRollPattern(pattern, "22R91A05011"));   // whole match only
        assertFalse(ProgramService.matchesRollPattern(pattern, "HELLO"));
        assertTrue(ProgramService.matchesRollPattern(null, "ANYTHING"));
        assertTrue(ProgramService.matchesRollPattern("", "ANYTHING"));
    }

    @Test
    void invalidRollMessageMentionsExampleOnlyWhenSet() {
        assertEquals("That doesn't look like a valid roll number.", ProgramService.invalidRollMessage(null));
        assertEquals("That doesn't look like a valid roll number. For example: 22R91A0501.",
                ProgramService.invalidRollMessage("22R91A0501"));
    }

    // ── Roster parsing ────────────────────────────────────────────────────
    @Test
    void headerClassificationOrder() {
        assertEquals(ProgramService.RosterColumn.ROLL, ProgramService.classifyHeader("Roll Number"));
        assertEquals(ProgramService.RosterColumn.NAME, ProgramService.classifyHeader("Name of the Student"));
        assertEquals(ProgramService.RosterColumn.EMAIL, ProgramService.classifyHeader("College Email"));
        assertEquals(ProgramService.RosterColumn.BATCH, ProgramService.classifyHeader("ITCA Batch Number"));
        assertEquals(ProgramService.RosterColumn.YEAR, ProgramService.classifyHeader("Year"));
        assertEquals(ProgramService.RosterColumn.BRANCH, ProgramService.classifyHeader("Branch"));
        assertNull(ProgramService.classifyHeader("Timestamp"));
    }

    @Test
    void parseRosterReadsRowsSkipsIncompleteAndKeepsLastDuplicate() throws IOException {
        try (Workbook wb = new XSSFWorkbook()) {
            Sheet sheet = wb.createSheet("Form Responses 1");
            row(sheet, 0, "Timestamp", "Name of the Student", "Roll Number", "College Email", "Branch", "Year", "ITCA Batch Number");
            row(sheet, 1, "t", "  Talari  Venkata Sunny ", "22r91a 0501", " Sunny@College.EDU ", "CSE", "3", "B1");
            row(sheet, 2, "t", "", "22R91A0502", "", "", "", "");              // no name -> skipped (Excel row 3)
            row(sheet, 3, "", "", "", "", "", "", "");                         // fully empty -> ignored
            row(sheet, 4, "t", "Ravi Kumar", "", "", "", "", "");              // no roll -> skipped (Excel row 5)
            row(sheet, 5, "t", "Talari V Sunny", "22R91A0501", "", "ECE", "", ""); // duplicate -> last wins
            Row numeric = sheet.createRow(6);
            numeric.createCell(1).setCellValue("Numeric Roll");
            numeric.createCell(2).setCellValue(12345);                          // numeric cell formatted as shown

            ProgramService.ParsedRoster parsed = ProgramService.parseRoster(wb);

            assertEquals(5, parsed.rowsRead());
            assertEquals(List.of(3, 5), parsed.skippedRows());
            assertEquals(2, parsed.students().size());
            ProgramStudentRow first = parsed.students().get(0);
            assertEquals("22R91A0501", first.rollNumber());
            assertEquals("Talari V Sunny", first.name());
            assertNull(first.email());
            assertEquals("ECE", first.branch());
            assertEquals("12345", parsed.students().get(1).rollNumber());
        }
    }

    @Test
    void parseRosterNormalisesEmail() throws IOException {
        try (Workbook wb = new XSSFWorkbook()) {
            Sheet sheet = wb.createSheet();
            row(sheet, 0, "Roll No", "Student Name", "Email");
            row(sheet, 1, "R1", "Ravi Kumar", " Ravi@College.EDU ");
            ProgramStudentRow s = ProgramService.parseRoster(wb).students().get(0);
            assertEquals("ravi@college.edu", s.email());
        }
    }

    @Test
    void parseRosterRequiresRollAndNameColumns() throws IOException {
        try (Workbook wb = new XSSFWorkbook()) {
            Sheet sheet = wb.createSheet();
            row(sheet, 0, "Student Name", "Email");
            row(sheet, 1, "Ravi Kumar", "r@x.com");
            ProgramException e = assertThrows(ProgramException.class, () -> ProgramService.parseRoster(wb));
            assertEquals(400, e.getStatus());
        }
    }

    private static void row(Sheet sheet, int index, String... values) {
        Row r = sheet.createRow(index);
        for (int i = 0; i < values.length; i++) r.createCell(i).setCellValue(values[i]);
    }
}
