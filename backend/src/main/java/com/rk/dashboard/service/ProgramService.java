package com.rk.dashboard.service;

import com.rk.dashboard.model.AssessmentDTO;
import com.rk.dashboard.model.ExamInfoDTO;
import com.rk.dashboard.model.ProgramAssessmentDTO;
import com.rk.dashboard.model.ProgramAdminDTO;
import com.rk.dashboard.model.ProgramCoordinatorDTO;
import com.rk.dashboard.model.ProgramExamDTO;
import com.rk.dashboard.model.ProgramRegisterRequest;
import com.rk.dashboard.model.ProgramRegistrationDTO;
import com.rk.dashboard.model.ProgramResultRowDTO;
import com.rk.dashboard.model.ProgramResultsDTO;
import com.rk.dashboard.model.ProgramStatusDTO;
import com.rk.dashboard.model.ProgramStudentRow;
import com.rk.dashboard.model.ProgramSummaryDTO;
import com.rk.dashboard.model.ProgramUpsertRequest;
import com.rk.dashboard.model.ExamSettingsDTO;
import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.RosterImportResult;
import com.rk.dashboard.repository.AssessmentRepository;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.repository.ExamRepository.ExamBasics;
import com.rk.dashboard.repository.ProgramRepository;
import com.rk.dashboard.repository.ProgramRepository.AttemptRow;
import com.rk.dashboard.repository.ProgramRepository.ExamRow;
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
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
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

    static final String GENERIC_MISMATCH = "This roll number isn't on the student list for this exam hall. "
            + "Check your roll number and try again, or contact your program coordinator.";
    static final String ROLL_TAKEN = "This roll number is already registered with another account. "
            + "Sign in with that account, or contact your program coordinator.";
    static final String PROGRAM_NOT_FOUND = "Program not found.";
    static final String NO_EMAIL_MESSAGE = "There is no college email on record for this roll number. "
            + "Contact your program coordinator.";
    static final String VERIFY_EMAIL_MESSAGE = "Verify your college email to enter this exam hall.";
    static final String HALL_LOCKED_MESSAGE = "Enter the exam hall with your roll number to continue.";
    static final String ALREADY_SUBMITTED_MESSAGE = "You have already submitted this exam.";
    static final String INVALID_EMAIL_MESSAGE = "Enter a valid email address.";
    static final String EXAM_NOT_IN_PROGRAM = "Exam not found in this program.";
    static final String NO_REGISTRATION_FOR_ROLL = "No registration found for this roll number.";

    static final Pattern EMAIL_PATTERN = Pattern.compile("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$");
    /** At most this many emails are looked up per coordinator request. */
    private static final int MAX_LOOKUP_EMAILS = 20;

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
    /** India time; replaced in tests. */
    Clock clock = Clock.system(ExamSchedule.ZONE);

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
                .map(r -> toStatus(program.code(), r, programRepository.isHallOpen(program.code(), userId)))
                .orElse(ProgramStatusDTO.notRegistered(program.code()));
    }

    /** v1 name of {@link #enter}: same body and behaviour. */
    public ProgramStatusDTO register(String rawCode, ProgramRegisterRequest req) {
        return enter(rawCode, req);
    }

    /**
     * Enters the exam hall with roll number + name, registering on first entry (see contract for the order
     * of checks). The roster's college email must be one of the account's VERIFIED emails, every time.
     */
    public ProgramStatusDTO enter(String rawCode, ProgramRegisterRequest req) {
        String userId = req == null ? null : req.userId();
        if (isBlank(userId)) throw new ProgramException(401, "Sign in to register.");
        String roll = normalizeRoll(req.rollNumber());
        String name = cleanName(req.name());
        if (roll.isEmpty()) throw new ProgramException(400, "Enter your college roll number.");
        if (name.isEmpty()) throw new ProgramException(400, "Enter your name.");

        ProgramRow program = requireActiveProgram(rawCode);
        String code = program.code();

        // 3. this account is registered with a different roll number
        Optional<RegistrationRow> mine = programRepository.findRegistrationByUser(code, userId);
        if (mine.isPresent() && !mine.get().rollNumber().equals(roll)) throw alreadyRegisteredWith(mine.get());

        // 4. roll number on the roster.
        // 5. (removed) The typed name is NOT checked against the roster: students mistype their names, and the
        //    verified college email below is what proves identity. The name is kept on the registration as typed.
        ProgramStudentRow student = programRepository.findStudent(code, roll).orElse(null);
        if (student == null) {
            if (program.rollPattern() != null && !matchesRollPattern(program.rollPattern(), roll)) {
                throw new ProgramException(400, invalidRollMessage(program.rollExample()));
            }
            throw new ProgramException(403, GENERIC_MISMATCH);
        }
        if (!namesMatch(name, student.name())
                && !namesMatchAny(name, student.name(), programRepository.findAliases(code, roll))) {
            logger.info("Program {}: roll {} entered with a name that differs from the roster (allowed)", code, roll);
        }

        // 7-8. the roster's college email must be verified on this account
        if (isBlank(student.email())) {
            throw new ProgramException(403, NO_EMAIL_MESSAGE, ProgramException.NO_EMAIL_ON_RECORD);
        }
        String verifiedEmail = matchVerifiedEmail(student.email(), req.verifiedEmails());
        if (verifiedEmail == null) {
            throw new ProgramException(403, VERIFY_EMAIL_MESSAGE, ProgramException.EMAIL_VERIFICATION_REQUIRED,
                    maskEmail(student.email()));
        }

        // 6. roll registered to ANOTHER account: this account holds the roll's verified college email (a verified
        //    address belongs to one Clerk account only), so it is the real owner -> move the registration here.
        RegistrationRow reg = mine.orElse(null);
        Optional<RegistrationRow> byRoll = programRepository.findRegistrationByRoll(code, roll);
        if (reg == null && byRoll.isPresent() && !byRoll.get().userId().equals(userId)) {
            String previousUser = byRoll.get().userId();
            boolean moved;
            try {
                moved = programRepository.transferRegistration(code, roll, previousUser, userId, truncate(name, MAX_NAME));
            } catch (ProgramRepository.TransferConflict e) {
                moved = false;
            }
            if (!moved) throw new ProgramException(409, ROLL_TAKEN);
            logger.warn("Program {}: roll {} moved from user {} to user {} (roster email verified on the new account)",
                    code, roll, previousUser, userId);
            reg = programRepository.findRegistrationByUser(code, userId)
                    .orElseThrow(() -> new ProgramException(409, ROLL_TAKEN));
            if (!reg.rollNumber().equals(roll)) throw alreadyRegisteredWith(reg);
        }

        // 9. register if needed (races: ON CONFLICT DO NOTHING, then re-read), then open the hall
        if (reg == null) {
            int inserted = programRepository.insertRegistration(code, roll, userId, truncate(name, MAX_NAME));
            reg = programRepository.findRegistrationByUser(code, userId)
                    .orElseThrow(() -> new ProgramException(409, ROLL_TAKEN));
            if (!reg.rollNumber().equals(roll)) throw alreadyRegisteredWith(reg);
            if (inserted > 0) logger.info("Program {}: user {} registered with roll {}", code, userId, roll);
        }
        programRepository.openHall(code, userId, roll, verifiedEmail);
        logger.info("Program {}: user {} entered the exam hall as {}", code, userId, roll);
        return toStatus(code, reg, true);
    }

    /** Leaves the exam hall (idempotent). Returns the status with hallOpen = false. */
    public ProgramStatusDTO leave(String rawCode, String userId) {
        if (isBlank(userId)) throw new ProgramException(401, "Sign in to continue.");
        ProgramRow program = requireProgram(rawCode);
        programRepository.closeHall(program.code(), userId);
        return programRepository.findRegistrationByUser(program.code(), userId)
                .map(r -> toStatus(program.code(), r, false))
                .orElse(ProgramStatusDTO.notRegistered(program.code()));
    }

    /**
     * Exams of one program for a registered student, with per-user status: "Upcoming" until the exam opens (date +
     * start time, India time; never for testers), "Attempted" once submitted, else "Not Attempted".
     */
    public List<ProgramAssessmentDTO> getProgramAssessments(String rawCode, String userId) {
        ProgramRow program = requireActiveProgram(rawCode);
        if (!programRepository.isRegistered(program.code(), userId)) {
            throw new ProgramException(403, "Register for " + program.name() + " to see its exams.");
        }
        if (!programRepository.isHallOpen(program.code(), userId)) throw hallLocked();
        boolean tester = programRepository.isTester(program.code(), userId);
        ZonedDateTime now = ZonedDateTime.now(clock);
        return assessmentRepository.getAssessmentsForUserInCollege(userId, program.code()).stream()
                .map(a -> {
                    String status = "Attempted".equals(a.status()) ? "Attempted"
                            : !tester && !ExamSchedule.isOpen(a.date(), a.schedule(), now) ? "Upcoming"
                            : "Not Attempted";
                    return ProgramAssessmentDTO.of(a, status, ExamSchedule.opensAtIso(a.date(), a.schedule()), tester);
                })
                .toList();
    }

    // ══ Exam access ═══════════════════════════════════════════════════════

    /**
     * Access check for the exam info. Program exams require a registration in that program and an open
     * exam hall; other exams keep the college check. Returns empty if the assessment doesn't exist.
     *
     * @throws ProgramException  403 when not registered / hall closed (HALL_LOCKED)
     * @throws SecurityException when the college check fails (non-program exams)
     */
    public Optional<ExamInfoDTO> checkExamAccess(int assessmentId, String userId, String college) {
        return checkExamAccess(assessmentId, userId, college, false);
    }

    /** Access check for the questions: as {@link #checkExamAccess(int, String, String)}, plus one attempt per program exam (409 ALREADY_SUBMITTED). */
    public Optional<ExamInfoDTO> checkQuestionsAccess(int assessmentId, String userId, String college) {
        return checkExamAccess(assessmentId, userId, college, true);
    }

    private Optional<ExamInfoDTO> checkExamAccess(int assessmentId, String userId, String college, boolean questions) {
        Optional<ExamBasics> exam = examRepository.findExamBasics(assessmentId);
        if (exam.isEmpty()) return Optional.empty();
        ExamBasics e = exam.get();
        String programCode = assertProgramGate(e.college(), userId);
        boolean tester = false;
        String opensAt = null;
        if (programCode == null) {
            ExamRepository.checkCollegeAccess(e.college(), college);
        } else {
            if (!programRepository.isHallOpen(programCode, userId)) throw hallLocked();
            tester = programRepository.isTester(programCode, userId);
            ExamRow row = programRepository.findProgramExam(programCode, assessmentId).orElse(null);
            opensAt = row == null ? null : ExamSchedule.opensAtIso(row.date(), row.schedule());
            if (!tester) {
                boolean attempted = examRepository.hasAttempt(userId, assessmentId);
                if (questions && attempted) throw alreadySubmitted();
                // Someone who already submitted may still open the exam info (their result flow); others wait.
                if (!attempted) assertExamOpen(row);
            }
        }
        ExamSettingsDTO settings = ExamResults.effectiveSettings(
                examRepository.findSettings(assessmentId).orElse(null), programCode != null);
        return Optional.of(new ExamInfoDTO(e.id(), e.title(), e.duration(), programCode, settings, tester, opensAt));
    }

    /** True if an exam with this target college belongs to a program (active or not). */
    public boolean isProgramExamCollege(String examCollege) {
        return !isBlank(examCollege) && programRepository.findProgram(examCollege).isPresent();
    }

    /**
     * Access check for submitting: program exams require a registration (NOT an open hall), allow one
     * attempt and can't be submitted before they open — except for testers, who may submit any time and again;
     * non-program submissions are unchanged. Returns the program code, or null for non-program exams.
     */
    public String assertCanSubmit(int assessmentId, String userId) {
        Optional<ExamBasics> exam = examRepository.findExamBasics(assessmentId);
        if (exam.isEmpty()) return null;
        String programCode = assertProgramGate(exam.get().college(), userId);
        if (programCode != null && !programRepository.isTester(programCode, userId)) {
            if (examRepository.hasAttempt(userId, assessmentId)) throw alreadySubmitted();
            assertExamOpen(programRepository.findProgramExam(programCode, assessmentId).orElse(null));
        }
        return programCode;
    }

    /** True if the user has testing access to the program (any time, attempts again, left out of reports). */
    public boolean isTester(String programCode, String userId) {
        return programCode != null && programRepository.isTester(programCode, userId);
    }

    /**
     * A program exam opens at its date + start time (India time; see {@link ExamSchedule}): before that there is no
     * info, questions or submit, so a later date or time closes it everywhere, not only on the hall card (which
     * shows "Upcoming"). No row or a blank / non-ISO date doesn't gate.
     */
    void assertExamOpen(ExamRow exam) {
        if (exam == null) return;
        ZonedDateTime now = ZonedDateTime.now(clock);
        if (!ExamSchedule.isOpen(exam.date(), exam.schedule(), now)) {
            throw new ProgramException(403, ExamSchedule.notOpenMessage(exam.date(), exam.schedule(), now),
                    ProgramException.EXAM_NOT_OPEN);
        }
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

    static ProgramException hallLocked() {
        return new ProgramException(403, HALL_LOCKED_MESSAGE, ProgramException.HALL_LOCKED);
    }

    public static ProgramException alreadySubmitted() {
        return new ProgramException(409, ALREADY_SUBMITTED_MESSAGE, ProgramException.ALREADY_SUBMITTED);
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

        Map<String, String> aliases = renamedStudents(programRepository.findStudentNames(program.code()), parsed.students());
        int saved = programRepository.upsertStudents(program.code(), parsed.students(), aliases);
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

    /**
     * Admin: frees a roll number taken by the wrong account (deletes its registration and hall session; attempts
     * are kept). 404 if the roll has no registration. Returns the normalised roll number.
     */
    public String removeRegistration(String rawCode, String rawRoll) {
        ProgramRow program = requireProgram(rawCode);
        String roll = normalizeRoll(rawRoll);
        if (roll.isEmpty()) throw new ProgramException(400, "Enter a roll number.");
        RegistrationRow removed = programRepository.deleteRegistrationByRoll(program.code(), roll)
                .orElseThrow(() -> new ProgramException(404, NO_REGISTRATION_FOR_ROLL));
        logger.warn("Program {}: admin removed the registration of roll {} (user {})", program.code(), roll, removed.userId());
        return roll;
    }

    // ══ Coordinators ══════════════════════════════════════════════════════

    public List<ProgramCoordinatorDTO> listCoordinators(String rawCode) {
        return programRepository.listCoordinators(requireProgram(rawCode).code());
    }

    public List<ProgramCoordinatorDTO> addCoordinator(String rawCode, String rawEmail) {
        ProgramRow program = requireProgram(rawCode);
        String email = normalizeCoordinatorEmail(rawEmail);
        programRepository.addCoordinator(program.code(), email);
        logger.info("Program {}: coordinator {} added", program.code(), email);
        return programRepository.listCoordinators(program.code());
    }

    public List<ProgramCoordinatorDTO> removeCoordinator(String rawCode, String rawEmail) {
        ProgramRow program = requireProgram(rawCode);
        String email = rawEmail == null ? "" : rawEmail.trim().toLowerCase(Locale.ROOT);
        if (email.isEmpty()) throw new ProgramException(400, INVALID_EMAIL_MESSAGE);
        programRepository.removeCoordinator(program.code(), email);
        logger.info("Program {}: coordinator {} removed", program.code(), email);
        return programRepository.listCoordinators(program.code());
    }

    /** Programs where any of the given emails is a coordinator. */
    public List<ProgramAdminDTO> programsForCoordinator(List<String> rawEmails) {
        Set<String> emails = new TreeSet<>();
        if (rawEmails != null) {
            for (String e : rawEmails) {
                String n = e == null ? "" : e.trim().toLowerCase(Locale.ROOT);
                if (!n.isEmpty() && n.length() <= MAX_EMAIL) emails.add(n);
                if (emails.size() >= MAX_LOOKUP_EMAILS) break;
            }
        }
        return programRepository.listProgramsForCoordinatorEmails(emails);
    }

    // ══ Reports ═══════════════════════════════════════════════════════════

    public List<ProgramExamDTO> listProgramExams(String rawCode) {
        return programRepository.listProgramExams(requireProgram(rawCode).code());
    }

    public ProgramResultsDTO getResults(String rawCode, int assessmentId) {
        return results(requireProgram(rawCode), assessmentId);
    }

    /** A generated report file. */
    public record ReportFile(String filename, byte[] content) {}

    public ReportFile resultsReport(String rawCode, int assessmentId) {
        ProgramRow program = requireProgram(rawCode);
        ProgramResultsDTO results = results(program, assessmentId);
        byte[] bytes = ProgramReports.resultsWorkbook(program.name(), results, OffsetDateTime.now());
        return new ReportFile(program.code() + "-exam-" + assessmentId + "-results.xlsx", bytes);
    }

    public ReportFile studentsReport(String rawCode) {
        ProgramRow program = requireProgram(rawCode);
        Set<String> testers = programRepository.testerRolls(program.code());
        byte[] bytes = ProgramReports.studentsWorkbook(programRepository.listRosterWithStatus(program.code()).stream()
                .filter(r -> !testers.contains(r.rollNumber())).toList());
        return new ReportFile(program.code() + "-students.xlsx", bytes);
    }

    private ProgramResultsDTO results(ProgramRow program, int assessmentId) {
        String code = program.code();
        ExamRow exam = programRepository.findProgramExam(code, assessmentId)
                .orElseThrow(() -> new ProgramException(404, EXAM_NOT_IN_PROGRAM));
        List<QuestionKey> questions = examRepository.findQuestionKeys(exam.id());
        int totalQuestions = questions.size();
        Scoring scoring = ExamResults.scoringOf(
                ExamResults.effectiveSettings(examRepository.findSettings(exam.id()).orElse(null), true));
        // Testers (staff checking the exam) are left out of every count, row and statistic.
        Set<String> testers = programRepository.testerRolls(code);
        Set<String> registered = new HashSet<>(programRepository.registeredRolls(code));
        registered.removeAll(testers);
        List<AttemptRow> attempts = programRepository.listAttemptsOfRegistered(code, exam.id()).stream()
                .filter(a -> !testers.contains(a.rollNumber())).toList();
        Map<String, AttemptRow> first = ProgramReports.firstAttempts(attempts, registered);
        Map<Integer, Map<Integer, String>> answers = programRepository.findAnswersForAttempts(
                first.values().stream().map(AttemptRow::id).toList());
        List<ProgramStudentRow> roster = programRepository.listRoster(code).stream()
                .filter(r -> !testers.contains(r.rollNumber())).toList();
        List<ProgramResultRowDTO> rows = ProgramReports.buildRows(roster, registered,
                attempts, totalQuestions, questions, answers, scoring);
        List<Map<Integer, String>> answerSets = first.values().stream()
                .map(a -> answers.get(a.id())).filter(m -> m != null && !m.isEmpty()).toList();
        return new ProgramResultsDTO(
                new ProgramResultsDTO.Assessment(exam.id(), exam.title(), exam.date(), exam.duration(), totalQuestions,
                        scoring.maxScore(totalQuestions), scoring.marksPerCorrect(), scoring.negativeMarksPerWrong()),
                ProgramReports.summarize(rows), rows, ExamResults.sectionNames(questions),
                ProgramReports.questionStats(questions, answerSets));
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

    private static ProgramException alreadyRegisteredWith(RegistrationRow reg) {
        return new ProgramException(409, "This account is already registered for this program with roll number "
                + reg.rollNumber() + ".");
    }

    private static ProgramStatusDTO toStatus(String code, RegistrationRow reg, boolean hallOpen) {
        return new ProgramStatusDTO(code, true, reg.rollNumber(), reg.enteredName(), reg.registeredAt(), hallOpen);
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

    /** True if the entered name matches the roster name or any alias (earlier spelling) of it. */
    static boolean namesMatchAny(String entered, String rosterName, Collection<String> aliases) {
        if (namesMatch(entered, rosterName)) return true;
        if (aliases == null) return false;
        for (String alias : aliases) {
            if (namesMatch(entered, alias)) return true;
        }
        return false;
    }

    /**
     * Roll number → OLD stored name, for roster rows whose name changes to a different spelling
     * (ignoring case and spacing) in this import.
     */
    static Map<String, String> renamedStudents(Map<String, String> storedNames, Collection<ProgramStudentRow> imported) {
        Map<String, String> aliases = new LinkedHashMap<>();
        for (ProgramStudentRow s : imported) {
            String old = storedNames.get(s.rollNumber());
            if (old != null && !cleanName(old).equalsIgnoreCase(cleanName(s.name()))) aliases.put(s.rollNumber(), old);
        }
        return aliases;
    }

    /**
     * Masks the local part of an email: first 2 chars + one '*' per middle char + last char; local parts of
     * 3 chars or fewer keep only the first char. The domain is unchanged. e.g. 259xa01234@gprec.ac.in → 25*******4@gprec.ac.in.
     */
    static String maskEmail(String email) {
        if (email == null) return null;
        String e = email.trim();
        int at = e.lastIndexOf('@');
        String local = at < 0 ? e : e.substring(0, at);
        String domain = at < 0 ? "" : e.substring(at);
        if (local.isEmpty()) return e;
        if (local.length() <= 3) return local.charAt(0) + "*".repeat(local.length() - 1) + domain;
        return local.substring(0, 2) + "*".repeat(local.length() - 3) + local.charAt(local.length() - 1) + domain;
    }

    /** The roster email (lower-cased, trimmed) if it is among the verified emails (case-insensitive, trimmed), else null. */
    static String matchVerifiedEmail(String rosterEmail, Collection<String> verifiedEmails) {
        if (isBlank(rosterEmail) || verifiedEmails == null) return null;
        String wanted = rosterEmail.trim().toLowerCase(Locale.ROOT);
        for (String v : verifiedEmails) {
            if (v != null && v.trim().toLowerCase(Locale.ROOT).equals(wanted)) return wanted;
        }
        return null;
    }

    /** Trims and lower-cases a coordinator email; 400 unless it looks like an email of at most 255 chars. */
    static String normalizeCoordinatorEmail(String raw) {
        String email = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
        if (email.isEmpty() || email.length() > MAX_EMAIL || !EMAIL_PATTERN.matcher(email).matches()) {
            throw new ProgramException(400, INVALID_EMAIL_MESSAGE);
        }
        return email;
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
        // Formula cells: use the value Excel saved with the file. Re-evaluating fails for formulas that point at
        // other workbooks (e.g. VLOOKUP(...,[1]Sheet!...)) and would otherwise import the formula text itself.
        if (cell.getCellType() == org.apache.poi.ss.usermodel.CellType.FORMULA) {
            try {
                switch (cell.getCachedFormulaResultType()) {
                    case STRING:
                        return cell.getStringCellValue().trim();
                    case NUMERIC: {
                        var style = cell.getCellStyle();
                        return formatter.formatRawCellContents(cell.getNumericCellValue(),
                                style.getDataFormat(), style.getDataFormatString()).trim();
                    }
                    case BOOLEAN:
                        return String.valueOf(cell.getBooleanCellValue());
                    default:
                        return "";
                }
            } catch (RuntimeException e) {
                return "";
            }
        }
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
