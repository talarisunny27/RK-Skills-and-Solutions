package com.rk.dashboard.service;

import com.rk.dashboard.model.AssessmentDTO;
import com.rk.dashboard.model.ExamInfoDTO;
import com.rk.dashboard.model.ProgramAdminDTO;
import com.rk.dashboard.model.ProgramRegisterRequest;
import com.rk.dashboard.model.ProgramRegistrationDTO;
import com.rk.dashboard.model.ProgramStatusDTO;
import com.rk.dashboard.model.ProgramStudentRow;
import com.rk.dashboard.model.ProgramSummaryDTO;
import com.rk.dashboard.model.ProgramUpsertRequest;
import com.rk.dashboard.model.RosterImportResult;
import com.rk.dashboard.repository.AssessmentRepository;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.repository.ExamRepository.ExamBasics;
import com.rk.dashboard.repository.ProgramRepository;
import com.rk.dashboard.repository.ProgramRepository.ProgramRow;
import com.rk.dashboard.repository.ProgramRepository.RegistrationRow;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.FormulaEvaluator;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;

/**
 * Exam programs: roster-gated folders of exams (e.g. ITCA). Nothing about a specific program is
 * hardcoded; programs, rosters and registrations all live in the database.
 * A program's exams are the assessments whose college equals the program code.
 */
@Service
public class ProgramService {

    private static final Logger logger = LoggerFactory.getLogger(ProgramService.class);

    static final Pattern CODE_PATTERN = Pattern.compile("^[A-Z0-9_-]{2,30}$");
    static final String RESERVED_CODE = "ALL";

    static final String GENERIC_MISMATCH = "We couldn't match this roll number and name with the registration list "
            + "for this program. Check both and try again, or contact your program coordinator.";
    static final String ROLL_TAKEN = "This roll number is already registered with another account. "
            + "Sign in with that account, or contact your program coordinator.";
    static final String PROGRAM_NOT_FOUND = "Program not found.";

    // Column limits from schema.sql
    private static final int MAX_ROLL = 30;
    private static final int MAX_NAME = 255;
    private static final int MAX_EMAIL = 255;
    private static final int MAX_BRANCH = 255;
    private static final int MAX_YEAR = 50;
    private static final int MAX_BATCH = 50;
    private static final int MAX_ROLL_PATTERN = 255;
    private static final int MAX_ROLL_EXAMPLE = 50;

    private static final Pattern WHITESPACE = Pattern.compile("[\\s\\u00A0\\u2007\\u202F]+");
    private static final Pattern NON_LETTERS = Pattern.compile("\\P{L}+");

    private final ProgramRepository programRepository;
    private final AssessmentRepository assessmentRepository;
    private final ExamRepository examRepository;

    public ProgramService(ProgramRepository programRepository,
                          AssessmentRepository assessmentRepository,
                          ExamRepository examRepository) {
        this.programRepository = programRepository;
        this.assessmentRepository = assessmentRepository;
        this.examRepository = examRepository;
    }

    // ══ Student ═══════════════════════════════════════════════════════════

    public List<ProgramSummaryDTO> listPrograms(String userId) {
        return programRepository.listActiveProgramsForUser(userId);
    }

    public ProgramStatusDTO getStatus(String rawCode, String userId) {
        ProgramRow program = requireActiveProgram(rawCode);
        if (isBlank(userId)) return ProgramStatusDTO.notRegistered(program.code());
        return programRepository.findRegistrationByUser(program.code(), userId)
                .map(r -> toStatus(program.code(), r))
                .orElse(ProgramStatusDTO.notRegistered(program.code()));
    }

    /** Registers the user in a program with their college roll number and name (see contract for the order of checks). */
    public ProgramStatusDTO register(String rawCode, ProgramRegisterRequest req) {
        String userId = req == null ? null : req.userId();
        if (isBlank(userId)) throw new ProgramException(401, "Sign in to register.");
        String roll = normalizeRoll(req.rollNumber());
        String name = cleanName(req.name());
        if (roll.isEmpty()) throw new ProgramException(400, "Enter your college roll number.");
        if (name.isEmpty()) throw new ProgramException(400, "Enter your name.");

        ProgramRow program = requireActiveProgram(rawCode);
        String code = program.code();

        Optional<RegistrationRow> mine = programRepository.findRegistrationByUser(code, userId);
        if (mine.isPresent()) return sameRollOrConflict(code, mine.get(), roll);

        ProgramStudentRow student = programRepository.findStudent(code, roll).orElse(null);
        if (student == null) {
            if (program.rollPattern() != null && !matchesRollPattern(program.rollPattern(), roll)) {
                throw new ProgramException(400, invalidRollMessage(program.rollExample()));
            }
            throw new ProgramException(403, GENERIC_MISMATCH);
        }
        if (!namesMatch(name, student.name())) throw new ProgramException(403, GENERIC_MISMATCH);

        if (programRepository.findRegistrationByRoll(code, roll).isPresent()) {
            throw new ProgramException(409, ROLL_TAKEN);
        }

        int inserted = programRepository.insertRegistration(code, roll, userId, truncate(name, MAX_NAME));
        RegistrationRow after = programRepository.findRegistrationByUser(code, userId)
                .orElseThrow(() -> new ProgramException(409, ROLL_TAKEN));
        if (inserted > 0) logger.info("Program {}: user {} registered with roll {}", code, userId, roll);
        return sameRollOrConflict(code, after, roll);
    }

    /** Exams of one program for a registered student, with per-user status. */
    public List<AssessmentDTO> getProgramAssessments(String rawCode, String userId) {
        ProgramRow program = requireActiveProgram(rawCode);
        if (!programRepository.isRegistered(program.code(), userId)) {
            throw new ProgramException(403, "Register for " + program.name() + " to see its exams.");
        }
        return assessmentRepository.getAssessmentsForUserInCollege(userId, program.code());
    }

    // ══ Exam access ═══════════════════════════════════════════════════════

    /**
     * Access check for reading an exam (questions / info). Program exams require a registration in
     * that program; other exams keep the college check. Returns empty if the assessment doesn't exist.
     *
     * @throws ProgramException  403 when the user isn't registered in the exam's program
     * @throws SecurityException when the college check fails (non-program exams)
     */
    public Optional<ExamInfoDTO> checkExamAccess(int assessmentId, String userId, String college) {
        Optional<ExamBasics> exam = examRepository.findExamBasics(assessmentId);
        if (exam.isEmpty()) return Optional.empty();
        ExamBasics e = exam.get();
        String programCode = assertProgramGate(e.college(), userId);
        if (programCode == null) ExamRepository.checkCollegeAccess(e.college(), college);
        return Optional.of(new ExamInfoDTO(e.id(), e.title(), e.duration(), programCode));
    }

    /** Access check for submitting: only the program gate (non-program submissions are unchanged). */
    public void assertCanSubmit(int assessmentId, String userId) {
        examRepository.findExamBasics(assessmentId).ifPresent(e -> assertProgramGate(e.college(), userId));
    }

    /** If the exam belongs to a program (active or not), requires a registration. Returns the program code or null. */
    private String assertProgramGate(String examCollege, String userId) {
        if (isBlank(examCollege)) return null;
        Optional<ProgramRow> program = programRepository.findProgram(examCollege);
        if (program.isEmpty()) return null;
        if (!programRepository.isRegistered(program.get().code(), userId)) {
            throw new ProgramException(403, "You need to register for " + program.get().name() + " before taking this exam.");
        }
        return program.get().code();
    }

    // ══ Admin ═════════════════════════════════════════════════════════════

    public List<ProgramAdminDTO> listAllForAdmin() {
        return programRepository.listProgramsForAdmin();
    }

    public ProgramAdminDTO upsertProgram(ProgramUpsertRequest req) {
        if (req == null) throw new IllegalArgumentException("Program details are required.");
        String code = validateProgramCode(req.code());
        String name = cleanName(req.name());
        if (name.isEmpty()) throw new IllegalArgumentException("Program name is required.");
        if (name.length() > MAX_NAME) throw new IllegalArgumentException("Program name must be at most " + MAX_NAME + " characters.");
        String description = blankToNull(req.description());
        String rollPattern = validateRollPattern(req.rollPattern());
        String rollExample = blankToNull(req.rollExample());
        if (rollExample != null && rollExample.length() > MAX_ROLL_EXAMPLE) {
            throw new IllegalArgumentException("Roll number example must be at most " + MAX_ROLL_EXAMPLE + " characters.");
        }
        if (rollPattern != null && rollExample != null && !matchesRollPattern(rollPattern, normalizeRoll(rollExample))) {
            throw new IllegalArgumentException("The roll number example doesn't match the roll number pattern.");
        }

        programRepository.upsertProgram(code, name, description, rollPattern, rollExample, req.active());
        logger.info("Program {} saved", code);
        return programRepository.findProgramForAdmin(code)
                .orElseThrow(() -> new IllegalStateException("Program " + code + " was not saved"));
    }

    public RosterImportResult importRoster(String rawCode, MultipartFile file) {
        ProgramRow program = requireProgram(rawCode);
        if (file == null || file.isEmpty()) throw new ProgramException(400, "Upload a non-empty .xlsx or .xls file.");

        ParsedRoster parsed;
        try (InputStream in = file.getInputStream(); Workbook wb = WorkbookFactory.create(in)) {
            parsed = parseRoster(wb);
        } catch (ProgramException e) {
            throw e;
        } catch (Exception e) {
            logger.warn("Program {}: roster parse failed: {}", program.code(), e.toString());
            throw new ProgramException(400, "Could not read the spreadsheet. Upload an Excel file (.xlsx or .xls).");
        }

        int saved = programRepository.upsertStudents(program.code(), parsed.students());
        List<String> unusual = new ArrayList<>();
        if (program.rollPattern() != null) {
            for (ProgramStudentRow s : parsed.students()) {
                if (!matchesRollPattern(program.rollPattern(), s.rollNumber())) unusual.add(s.rollNumber());
            }
        }
        int rosterSize = programRepository.countRoster(program.code());
        logger.info("Program {}: roster import read {} rows, saved {}, skipped {}, roster size {}",
                program.code(), parsed.rowsRead(), saved, parsed.skippedRows().size(), rosterSize);
        return new RosterImportResult(parsed.rowsRead(), parsed.students().size(), saved,
                parsed.skippedRows(), unusual, rosterSize);
    }

    public List<ProgramRegistrationDTO> listRegistrations(String rawCode) {
        ProgramRow program = requireProgram(rawCode);
        return programRepository.listRegistrations(program.code());
    }

    // ══ Internals ═════════════════════════════════════════════════════════

    private ProgramRow requireProgram(String rawCode) {
        String code = normalizeCode(rawCode);
        if (!isValidProgramCode(code)) throw new ProgramException(404, PROGRAM_NOT_FOUND);
        return programRepository.findProgram(code).orElseThrow(() -> new ProgramException(404, PROGRAM_NOT_FOUND));
    }

    private ProgramRow requireActiveProgram(String rawCode) {
        ProgramRow program = requireProgram(rawCode);
        if (!program.active()) throw new ProgramException(404, PROGRAM_NOT_FOUND);
        return program;
    }

    private static ProgramStatusDTO sameRollOrConflict(String code, RegistrationRow reg, String roll) {
        if (reg.rollNumber().equals(roll)) return toStatus(code, reg);
        throw new ProgramException(409, "This account is already registered for this program with roll number "
                + reg.rollNumber() + ".");
    }

    private static ProgramStatusDTO toStatus(String code, RegistrationRow reg) {
        return new ProgramStatusDTO(code, true, reg.rollNumber(), reg.enteredName(), reg.registeredAt());
    }

    static String invalidRollMessage(String rollExample) {
        String msg = "That doesn't look like a valid roll number.";
        return isBlank(rollExample) ? msg : msg + " For example: " + rollExample.trim() + ".";
    }

    // ══ Pure helpers (package-private for unit tests) ═════════════════════

    /** Trims and uppercases a program code. */
    static String normalizeCode(String code) {
        return code == null ? "" : code.trim().toUpperCase(Locale.ROOT);
    }

    /** True if an already-normalised code is well-formed and not reserved. */
    static boolean isValidProgramCode(String code) {
        return code != null && CODE_PATTERN.matcher(code).matches() && !RESERVED_CODE.equals(code);
    }

    /** Normalises and validates a program code for create/update. */
    static String validateProgramCode(String rawCode) {
        String code = normalizeCode(rawCode);
        if (RESERVED_CODE.equals(code)) {
            throw new IllegalArgumentException("\"ALL\" is reserved and can't be used as a program code.");
        }
        if (!isValidProgramCode(code)) {
            throw new IllegalArgumentException("Program code must be 2-30 characters: letters, digits, '_' or '-'.");
        }
        return code;
    }

    /** Roll number normalisation: remove all whitespace, uppercase. */
    static String normalizeRoll(String roll) {
        if (roll == null) return "";
        return WHITESPACE.matcher(roll).replaceAll("").toUpperCase(Locale.ROOT);
    }

    /** Trims and collapses runs of whitespace to single spaces. */
    static String cleanName(String name) {
        if (name == null) return "";
        return WHITESPACE.matcher(name).replaceAll(" ").trim();
    }

    /** Returns the trimmed pattern (null if blank) or throws IllegalArgumentException if it isn't a valid Java regex. */
    static String validateRollPattern(String pattern) {
        String p = blankToNull(pattern);
        if (p == null) return null;
        if (p.length() > MAX_ROLL_PATTERN) {
            throw new IllegalArgumentException("Roll number pattern must be at most " + MAX_ROLL_PATTERN + " characters.");
        }
        try {
            Pattern.compile(p);
        } catch (PatternSyntaxException e) {
            throw new IllegalArgumentException("Roll number pattern is not a valid regular expression: " + e.getDescription() + ".");
        }
        return p;
    }

    /** Whole-string, case-insensitive match of a normalised roll number. A pattern that doesn't compile matches everything. */
    static boolean matchesRollPattern(String pattern, String roll) {
        if (isBlank(pattern)) return true;
        try {
            return Pattern.compile(pattern.trim(), Pattern.CASE_INSENSITIVE).matcher(roll == null ? "" : roll).matches();
        } catch (PatternSyntaxException e) {
            return true;
        }
    }

    /** Name tokens: uppercase, non-letters become spaces, split. */
    static List<String> nameTokens(String name) {
        List<String> tokens = new ArrayList<>();
        if (name == null) return tokens;
        for (String t : NON_LETTERS.matcher(name.toUpperCase(Locale.ROOT)).replaceAll(" ").trim().split(" ")) {
            if (!t.isEmpty()) tokens.add(t);
        }
        return tokens;
    }

    /**
     * Lenient name match between what a student typed and the roster name: equal when concatenated,
     * same token set, or one side covers the other (see {@link #covers}).
     */
    static boolean namesMatch(String entered, String roster) {
        List<String> a = nameTokens(entered);
        List<String> b = nameTokens(roster);
        if (a.isEmpty() || b.isEmpty()) return false;
        if (String.join("", a).equals(String.join("", b))) return true;
        if (new HashSet<>(a).equals(new HashSet<>(b))) return true;
        return covers(a, b) || covers(b, a);
    }

    /**
     * True if {@code sub} has at least 2 tokens, every token of it is a full token of {@code full} or a
     * single-letter initial of some token of {@code full}, and at least one full-word match is 3+ letters.
     */
    static boolean covers(List<String> sub, List<String> full) {
        if (sub.size() < 2) return false;
        Set<String> fullSet = new HashSet<>(full);
        boolean strongMatch = false;
        for (String t : sub) {
            if (fullSet.contains(t)) {
                if (t.length() >= 3) strongMatch = true;
            } else if (t.length() == 1) {
                char initial = t.charAt(0);
                if (full.stream().noneMatch(f -> f.charAt(0) == initial)) return false;
            } else {
                return false;
            }
        }
        return strongMatch;
    }

    /** Result of reading a roster sheet. skippedRows are 1-based Excel row numbers. */
    record ParsedRoster(int rowsRead, List<ProgramStudentRow> students, List<Integer> skippedRows) {}

    enum RosterColumn { ROLL, EMAIL, BRANCH, BATCH, YEAR, NAME }

    /** Header text → column kind; checked in this order so e.g. "Roll Number" is not taken as a name. */
    static RosterColumn classifyHeader(String header) {
        String h = header == null ? "" : header.toLowerCase(Locale.ROOT);
        if (h.contains("roll")) return RosterColumn.ROLL;
        if (h.contains("mail")) return RosterColumn.EMAIL;
        if (h.contains("branch")) return RosterColumn.BRANCH;
        if (h.contains("batch")) return RosterColumn.BATCH;
        if (h.contains("year")) return RosterColumn.YEAR;
        if (h.contains("name")) return RosterColumn.NAME;
        return null;
    }

    /**
     * Reads the first sheet: first row = headers (first matching column wins per field), then one
     * student per row. Fully empty rows are ignored; rows without roll or name are reported as skipped;
     * for duplicate roll numbers the last row wins.
     */
    static ParsedRoster parseRoster(Workbook wb) {
        if (wb.getNumberOfSheets() == 0) throw new ProgramException(400, "The spreadsheet has no sheets.");
        Sheet sheet = wb.getSheetAt(0);
        DataFormatter formatter = new DataFormatter();
        FormulaEvaluator evaluator = wb.getCreationHelper().createFormulaEvaluator();

        Row header = sheet.getRow(sheet.getFirstRowNum());
        Map<RosterColumn, Integer> columns = new LinkedHashMap<>();
        if (header != null) {
            for (Cell cell : header) {
                RosterColumn kind = classifyHeader(cellText(cell, formatter, evaluator));
                if (kind != null) columns.putIfAbsent(kind, cell.getColumnIndex());
            }
        }
        if (!columns.containsKey(RosterColumn.ROLL) || !columns.containsKey(RosterColumn.NAME)) {
            throw new ProgramException(400,
                    "The first row must contain column headings, including a roll number column and a name column.");
        }

        int rowsRead = 0;
        List<Integer> skipped = new ArrayList<>();
        Map<String, ProgramStudentRow> byRoll = new LinkedHashMap<>();
        for (int i = header.getRowNum() + 1; i <= sheet.getLastRowNum(); i++) {
            Row row = sheet.getRow(i);
            if (row == null || isEmptyRow(row, formatter, evaluator)) continue;
            rowsRead++;
            String roll = normalizeRoll(column(row, columns.get(RosterColumn.ROLL), formatter, evaluator));
            String name = cleanName(column(row, columns.get(RosterColumn.NAME), formatter, evaluator));
            if (roll.isEmpty() || name.isEmpty() || roll.length() > MAX_ROLL) {
                skipped.add(i + 1);
                continue;
            }
            String email = blankToNull(column(row, columns.get(RosterColumn.EMAIL), formatter, evaluator));
            ProgramStudentRow student = new ProgramStudentRow(
                    roll,
                    truncate(name, MAX_NAME),
                    email == null ? null : truncate(email.toLowerCase(Locale.ROOT), MAX_EMAIL),
                    truncate(blankToNull(cleanName(column(row, columns.get(RosterColumn.BRANCH), formatter, evaluator))), MAX_BRANCH),
                    truncate(blankToNull(cleanName(column(row, columns.get(RosterColumn.YEAR), formatter, evaluator))), MAX_YEAR),
                    truncate(blankToNull(cleanName(column(row, columns.get(RosterColumn.BATCH), formatter, evaluator))), MAX_BATCH));
            byRoll.remove(roll);   // last row wins, and keeps its position
            byRoll.put(roll, student);
        }
        return new ParsedRoster(rowsRead, new ArrayList<>(byRoll.values()), skipped);
    }

    private static boolean isEmptyRow(Row row, DataFormatter formatter, FormulaEvaluator evaluator) {
        for (Cell cell : row) {
            if (!cellText(cell, formatter, evaluator).isBlank()) return false;
        }
        return true;
    }

    private static String column(Row row, Integer index, DataFormatter formatter, FormulaEvaluator evaluator) {
        if (index == null) return "";
        return cellText(row.getCell(index), formatter, evaluator);
    }

    private static String cellText(Cell cell, DataFormatter formatter, FormulaEvaluator evaluator) {
        if (cell == null) return "";
        try {
            return formatter.formatCellValue(cell, evaluator).trim();
        } catch (RuntimeException e) {
            return formatter.formatCellValue(cell).trim();
        }
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }

    private static String blankToNull(String s) {
        return isBlank(s) ? null : s.trim();
    }

    private static String truncate(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max);
    }
}
