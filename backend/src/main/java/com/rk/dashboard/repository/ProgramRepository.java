package com.rk.dashboard.repository;

import com.rk.dashboard.model.ProgramAdminDTO;
import com.rk.dashboard.model.ProgramCoordinatorDTO;
import com.rk.dashboard.model.ProgramExamDTO;
import com.rk.dashboard.model.ProgramRegistrationDTO;
import com.rk.dashboard.model.ProgramStudentRow;
import com.rk.dashboard.model.ProgramSummaryDTO;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jooq.Record;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static com.rk.dashboard.jooq.tables.Assessments.ASSESSMENTS;
import static com.rk.dashboard.jooq.tables.AttemptAnswers.ATTEMPT_ANSWERS;
import static com.rk.dashboard.jooq.tables.ExamPrograms.EXAM_PROGRAMS;
import static com.rk.dashboard.jooq.tables.ProgramCoordinators.PROGRAM_COORDINATORS;
import static com.rk.dashboard.jooq.tables.ProgramHallAccess.PROGRAM_HALL_ACCESS;
import static com.rk.dashboard.jooq.tables.ProgramRegistrations.PROGRAM_REGISTRATIONS;
import static com.rk.dashboard.jooq.tables.ProgramStudentAliases.PROGRAM_STUDENT_ALIASES;
import static com.rk.dashboard.jooq.tables.ProgramStudents.PROGRAM_STUDENTS;
import static com.rk.dashboard.jooq.tables.ProgramTesters.PROGRAM_TESTERS;
import static com.rk.dashboard.jooq.tables.Questions.QUESTIONS;
import static com.rk.dashboard.jooq.tables.UserAttempts.USER_ATTEMPTS;

/** All SQL for exam programs, their rosters, student registrations, exam-hall sessions, coordinators and reports. */
@Repository
public class ProgramRepository {

    /** A program row as stored. */
    public record ProgramRow(String code, String name, String description, String rollPattern,
                             String rollExample, boolean active, String createdAt) {}

    /** A registration row as stored. */
    public record RegistrationRow(String rollNumber, String userId, String enteredName, String registeredAt) {}

    /** A program exam (assessment) as needed by the reports. */
    public record ExamRow(int id, String title, String date, int duration, String schedule) {}

    /** One attempt of a registered student at a program exam (attemptDate as ISO-8601). */
    public record AttemptRow(int id, String rollNumber, int score, int rightAnswers, int wrongAnswers, String attemptDate) {}

    /** A roster student with registration and hall state, for the student list report. */
    public record RosterStatusRow(String rollNumber, String name, String branch, String batch, String email,
                                  boolean registered, String registeredAt, boolean inHall) {}

    private final DSLContext dsl;

    public ProgramRepository(DSLContext dsl) {
        this.dsl = dsl;
    }

    // ── Programs ──────────────────────────────────────────────────────────
    public Optional<ProgramRow> findProgram(String code) {
        return dsl.selectFrom(EXAM_PROGRAMS)
                  .where(EXAM_PROGRAMS.CODE.eq(code))
                  .fetchOptional()
                  .map(r -> new ProgramRow(r.getCode(), r.getName(), r.getDescription(), r.getRollPattern(),
                                           r.getRollExample(), Boolean.TRUE.equals(r.getActive()), ts(r.getCreatedAt())));
    }

    /** Active programs ordered by name, with whether the given user is registered in each and inside its hall. */
    public List<ProgramSummaryDTO> listActiveProgramsForUser(String userId) {
        String uid = userId == null ? "" : userId;
        Field<Boolean> registered = DSL.field(DSL.exists(
                DSL.selectOne().from(PROGRAM_REGISTRATIONS)
                   .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(EXAM_PROGRAMS.CODE))
                   .and(PROGRAM_REGISTRATIONS.USER_ID.eq(uid))));
        Field<Boolean> hallOpen = DSL.field(DSL.exists(
                DSL.selectOne().from(PROGRAM_HALL_ACCESS)
                   .join(PROGRAM_REGISTRATIONS)
                       .on(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(PROGRAM_HALL_ACCESS.PROGRAM_CODE)
                           .and(PROGRAM_REGISTRATIONS.USER_ID.eq(PROGRAM_HALL_ACCESS.USER_ID))
                           .and(PROGRAM_REGISTRATIONS.ROLL_NUMBER.eq(PROGRAM_HALL_ACCESS.ROLL_NUMBER)))
                   .where(PROGRAM_HALL_ACCESS.PROGRAM_CODE.eq(EXAM_PROGRAMS.CODE))
                   .and(PROGRAM_HALL_ACCESS.USER_ID.eq(uid))
                   .and(PROGRAM_HALL_ACCESS.IS_OPEN.isTrue())));
        return dsl.select(EXAM_PROGRAMS.CODE, EXAM_PROGRAMS.NAME, EXAM_PROGRAMS.DESCRIPTION,
                          EXAM_PROGRAMS.ROLL_EXAMPLE, registered.as("registered"), hallOpen.as("hall_open"))
                  .from(EXAM_PROGRAMS)
                  .where(EXAM_PROGRAMS.ACTIVE.isTrue())
                  .orderBy(EXAM_PROGRAMS.NAME.asc(), EXAM_PROGRAMS.CODE.asc())
                  .fetch(r -> new ProgramSummaryDTO(
                          r.get(EXAM_PROGRAMS.CODE), r.get(EXAM_PROGRAMS.NAME), r.get(EXAM_PROGRAMS.DESCRIPTION),
                          r.get(EXAM_PROGRAMS.ROLL_EXAMPLE), Boolean.TRUE.equals(r.get("registered", Boolean.class)),
                          Boolean.TRUE.equals(r.get("hall_open", Boolean.class))));
    }

    /** All programs (including inactive) with roster and registration counts, ordered by name. */
    public List<ProgramAdminDTO> listProgramsForAdmin() {
        return adminQuery(DSL.noCondition());
    }

    public Optional<ProgramAdminDTO> findProgramForAdmin(String code) {
        return adminQuery(EXAM_PROGRAMS.CODE.eq(code)).stream().findFirst();
    }

    /** Programs (including inactive) where any of the given lower-cased emails is a coordinator, ordered by name. */
    public List<ProgramAdminDTO> listProgramsForCoordinatorEmails(Collection<String> emails) {
        if (emails.isEmpty()) return List.of();
        return adminQuery(EXAM_PROGRAMS.CODE.in(
                DSL.select(PROGRAM_COORDINATORS.PROGRAM_CODE).from(PROGRAM_COORDINATORS)
                   .where(DSL.lower(PROGRAM_COORDINATORS.EMAIL).in(emails))));
    }

    private List<ProgramAdminDTO> adminQuery(org.jooq.Condition condition) {
        Field<Integer> rosterSize = DSL.field(
                DSL.selectCount().from(PROGRAM_STUDENTS)
                   .where(PROGRAM_STUDENTS.PROGRAM_CODE.eq(EXAM_PROGRAMS.CODE)));
        Field<Integer> registered = DSL.field(
                DSL.selectCount().from(PROGRAM_REGISTRATIONS)
                   .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(EXAM_PROGRAMS.CODE)));
        return dsl.select(EXAM_PROGRAMS.CODE, EXAM_PROGRAMS.NAME, EXAM_PROGRAMS.DESCRIPTION,
                          EXAM_PROGRAMS.ROLL_PATTERN, EXAM_PROGRAMS.ROLL_EXAMPLE, EXAM_PROGRAMS.ACTIVE,
                          EXAM_PROGRAMS.CREATED_AT, rosterSize.as("roster_size"), registered.as("registered_count"))
                  .from(EXAM_PROGRAMS)
                  .where(condition)
                  .orderBy(EXAM_PROGRAMS.NAME.asc(), EXAM_PROGRAMS.CODE.asc())
                  .fetch(r -> new ProgramAdminDTO(
                          r.get(EXAM_PROGRAMS.CODE), r.get(EXAM_PROGRAMS.NAME), r.get(EXAM_PROGRAMS.DESCRIPTION),
                          r.get(EXAM_PROGRAMS.ROLL_PATTERN), r.get(EXAM_PROGRAMS.ROLL_EXAMPLE),
                          Boolean.TRUE.equals(r.get(EXAM_PROGRAMS.ACTIVE)),
                          count(r, "roster_size"), count(r, "registered_count"),
                          ts(r.get(EXAM_PROGRAMS.CREATED_AT))));
    }

    /** Inserts or updates a program by code. A null {@code active} keeps the stored value (new programs start active). */
    @Transactional
    public void upsertProgram(String code, String name, String description, String rollPattern,
                              String rollExample, Boolean active) {
        Map<Field<?>, Object> updates = new LinkedHashMap<>();
        updates.put(EXAM_PROGRAMS.NAME, name);
        updates.put(EXAM_PROGRAMS.DESCRIPTION, description);
        updates.put(EXAM_PROGRAMS.ROLL_PATTERN, rollPattern);
        updates.put(EXAM_PROGRAMS.ROLL_EXAMPLE, rollExample);
        if (active != null) updates.put(EXAM_PROGRAMS.ACTIVE, active);

        dsl.insertInto(EXAM_PROGRAMS)
           .set(EXAM_PROGRAMS.CODE, code)
           .set(EXAM_PROGRAMS.NAME, name)
           .set(EXAM_PROGRAMS.DESCRIPTION, description)
           .set(EXAM_PROGRAMS.ROLL_PATTERN, rollPattern)
           .set(EXAM_PROGRAMS.ROLL_EXAMPLE, rollExample)
           .set(EXAM_PROGRAMS.ACTIVE, active == null ? Boolean.TRUE : active)
           .onConflict(EXAM_PROGRAMS.CODE)
           .doUpdate()
           .set(updates)
           .execute();
    }

    // ── Roster ────────────────────────────────────────────────────────────
    public Optional<ProgramStudentRow> findStudent(String code, String rollNumber) {
        return dsl.selectFrom(PROGRAM_STUDENTS)
                  .where(PROGRAM_STUDENTS.PROGRAM_CODE.eq(code))
                  .and(PROGRAM_STUDENTS.ROLL_NUMBER.eq(rollNumber))
                  .fetchOptional()
                  .map(r -> new ProgramStudentRow(r.getRollNumber(), r.getName(), r.getEmail(),
                                                  r.getBranch(), r.getYear(), r.getBatch()));
    }

    /** Stored roster names of a program by roll number. */
    public Map<String, String> findStudentNames(String code) {
        return dsl.select(PROGRAM_STUDENTS.ROLL_NUMBER, PROGRAM_STUDENTS.NAME)
                  .from(PROGRAM_STUDENTS)
                  .where(PROGRAM_STUDENTS.PROGRAM_CODE.eq(code))
                  .fetchMap(PROGRAM_STUDENTS.ROLL_NUMBER, PROGRAM_STUDENTS.NAME);
    }

    /** Other spellings of a student's name seen in earlier imports. */
    public List<String> findAliases(String code, String rollNumber) {
        return dsl.select(PROGRAM_STUDENT_ALIASES.NAME)
                  .from(PROGRAM_STUDENT_ALIASES)
                  .where(PROGRAM_STUDENT_ALIASES.PROGRAM_CODE.eq(code))
                  .and(PROGRAM_STUDENT_ALIASES.ROLL_NUMBER.eq(rollNumber))
                  .fetch(PROGRAM_STUDENT_ALIASES.NAME);
    }

    /**
     * Upserts roster rows (never deletes) and records replaced names as aliases. On conflict the name is
     * always updated; email/branch/year/batch keep the stored value when the new one is null.
     * {@code aliases} maps roll number → the OLD name to remember. Returns the number of rows written.
     */
    @Transactional
    public int upsertStudents(String code, Collection<ProgramStudentRow> students, Map<String, String> aliases) {
        if (students.isEmpty()) return 0;
        LocalDateTime now = LocalDateTime.now();
        dsl.batch(
            students.stream().map(s ->
                dsl.insertInto(PROGRAM_STUDENTS,
                        PROGRAM_STUDENTS.PROGRAM_CODE, PROGRAM_STUDENTS.ROLL_NUMBER, PROGRAM_STUDENTS.NAME,
                        PROGRAM_STUDENTS.EMAIL, PROGRAM_STUDENTS.BRANCH, PROGRAM_STUDENTS.YEAR,
                        PROGRAM_STUDENTS.BATCH, PROGRAM_STUDENTS.IMPORTED_AT)
                   .values(code, s.rollNumber(), s.name(), s.email(), s.branch(), s.year(), s.batch(), now)
                   .onConflict(PROGRAM_STUDENTS.PROGRAM_CODE, PROGRAM_STUDENTS.ROLL_NUMBER)
                   .doUpdate()
                   .set(PROGRAM_STUDENTS.NAME, s.name())
                   .set(PROGRAM_STUDENTS.EMAIL, DSL.coalesce(DSL.val(s.email(), PROGRAM_STUDENTS.EMAIL), PROGRAM_STUDENTS.EMAIL))
                   .set(PROGRAM_STUDENTS.BRANCH, DSL.coalesce(DSL.val(s.branch(), PROGRAM_STUDENTS.BRANCH), PROGRAM_STUDENTS.BRANCH))
                   .set(PROGRAM_STUDENTS.YEAR, DSL.coalesce(DSL.val(s.year(), PROGRAM_STUDENTS.YEAR), PROGRAM_STUDENTS.YEAR))
                   .set(PROGRAM_STUDENTS.BATCH, DSL.coalesce(DSL.val(s.batch(), PROGRAM_STUDENTS.BATCH), PROGRAM_STUDENTS.BATCH))
                   .set(PROGRAM_STUDENTS.IMPORTED_AT, now)
            ).toList()
        ).execute();
        if (!aliases.isEmpty()) {
            dsl.batch(
                aliases.entrySet().stream().map(a ->
                    dsl.insertInto(PROGRAM_STUDENT_ALIASES,
                            PROGRAM_STUDENT_ALIASES.PROGRAM_CODE, PROGRAM_STUDENT_ALIASES.ROLL_NUMBER,
                            PROGRAM_STUDENT_ALIASES.NAME)
                       .values(code, a.getKey(), a.getValue())
                       .onConflictDoNothing()
                ).toList()
            ).execute();
        }
        return students.size();
    }

    /** Roster ordered by roll number. */
    public List<ProgramStudentRow> listRoster(String code) {
        return dsl.selectFrom(PROGRAM_STUDENTS)
                  .where(PROGRAM_STUDENTS.PROGRAM_CODE.eq(code))
                  .orderBy(PROGRAM_STUDENTS.ROLL_NUMBER.asc())
                  .fetch(r -> new ProgramStudentRow(r.getRollNumber(), r.getName(), r.getEmail(),
                                                    r.getBranch(), r.getYear(), r.getBatch()));
    }

    /** Roster ordered by roll number, with registration and "inside the hall now" state. */
    public List<RosterStatusRow> listRosterWithStatus(String code) {
        Field<Boolean> inHall = DSL.field(DSL.exists(
                DSL.selectOne().from(PROGRAM_HALL_ACCESS)
                   .where(PROGRAM_HALL_ACCESS.PROGRAM_CODE.eq(PROGRAM_REGISTRATIONS.PROGRAM_CODE))
                   .and(PROGRAM_HALL_ACCESS.USER_ID.eq(PROGRAM_REGISTRATIONS.USER_ID))
                   .and(PROGRAM_HALL_ACCESS.ROLL_NUMBER.eq(PROGRAM_REGISTRATIONS.ROLL_NUMBER))
                   .and(PROGRAM_HALL_ACCESS.IS_OPEN.isTrue())));
        return dsl.select(PROGRAM_STUDENTS.ROLL_NUMBER, PROGRAM_STUDENTS.NAME, PROGRAM_STUDENTS.BRANCH,
                          PROGRAM_STUDENTS.BATCH, PROGRAM_STUDENTS.EMAIL, PROGRAM_REGISTRATIONS.USER_ID,
                          PROGRAM_REGISTRATIONS.REGISTERED_AT, inHall.as("in_hall"))
                  .from(PROGRAM_STUDENTS)
                  .leftJoin(PROGRAM_REGISTRATIONS)
                      .on(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(PROGRAM_STUDENTS.PROGRAM_CODE)
                          .and(PROGRAM_REGISTRATIONS.ROLL_NUMBER.eq(PROGRAM_STUDENTS.ROLL_NUMBER)))
                  .where(PROGRAM_STUDENTS.PROGRAM_CODE.eq(code))
                  .orderBy(PROGRAM_STUDENTS.ROLL_NUMBER.asc())
                  .fetch(r -> {
                      boolean registered = r.get(PROGRAM_REGISTRATIONS.USER_ID) != null;
                      return new RosterStatusRow(
                              r.get(PROGRAM_STUDENTS.ROLL_NUMBER), r.get(PROGRAM_STUDENTS.NAME),
                              r.get(PROGRAM_STUDENTS.BRANCH), r.get(PROGRAM_STUDENTS.BATCH), r.get(PROGRAM_STUDENTS.EMAIL),
                              registered, ts(r.get(PROGRAM_REGISTRATIONS.REGISTERED_AT)),
                              registered && Boolean.TRUE.equals(r.get("in_hall", Boolean.class)));
                  });
    }

    public int countRoster(String code) {
        return dsl.fetchCount(PROGRAM_STUDENTS, PROGRAM_STUDENTS.PROGRAM_CODE.eq(code));
    }

    // ── Registrations ─────────────────────────────────────────────────────
    public Optional<RegistrationRow> findRegistrationByUser(String code, String userId) {
        return dsl.selectFrom(PROGRAM_REGISTRATIONS)
                  .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(code))
                  .and(PROGRAM_REGISTRATIONS.USER_ID.eq(userId))
                  .fetchOptional()
                  .map(r -> new RegistrationRow(r.getRollNumber(), r.getUserId(), r.getEnteredName(), ts(r.getRegisteredAt())));
    }

    public Optional<RegistrationRow> findRegistrationByRoll(String code, String rollNumber) {
        return dsl.selectFrom(PROGRAM_REGISTRATIONS)
                  .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(code))
                  .and(PROGRAM_REGISTRATIONS.ROLL_NUMBER.eq(rollNumber))
                  .fetchOptional()
                  .map(r -> new RegistrationRow(r.getRollNumber(), r.getUserId(), r.getEnteredName(), ts(r.getRegisteredAt())));
    }

    public boolean isRegistered(String code, String userId) {
        if (userId == null || userId.isBlank()) return false;
        return dsl.fetchExists(PROGRAM_REGISTRATIONS,
                PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(code).and(PROGRAM_REGISTRATIONS.USER_ID.eq(userId)));
    }

    /** True if the user's registered roll in this program has testing access (program_testers). */
    public boolean isTester(String code, String userId) {
        if (userId == null || userId.isBlank()) return false;
        return dsl.fetchExists(DSL.selectOne()
                .from(PROGRAM_REGISTRATIONS)
                .join(PROGRAM_TESTERS)
                    .on(PROGRAM_TESTERS.PROGRAM_CODE.eq(PROGRAM_REGISTRATIONS.PROGRAM_CODE)
                        .and(PROGRAM_TESTERS.ROLL_NUMBER.eq(PROGRAM_REGISTRATIONS.ROLL_NUMBER)))
                .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(code))
                .and(PROGRAM_REGISTRATIONS.USER_ID.eq(userId)));
    }

    /** Roll numbers with testing access in this program (left out of reports). */
    public Set<String> testerRolls(String code) {
        return new HashSet<>(dsl.select(PROGRAM_TESTERS.ROLL_NUMBER)
                .from(PROGRAM_TESTERS)
                .where(PROGRAM_TESTERS.PROGRAM_CODE.eq(code))
                .fetch(PROGRAM_TESTERS.ROLL_NUMBER));
    }

    /** Inserts a registration; returns 0 if the roll or the user is already registered in this program. */
    @Transactional
    public int insertRegistration(String code, String rollNumber, String userId, String enteredName) {
        return dsl.insertInto(PROGRAM_REGISTRATIONS,
                        PROGRAM_REGISTRATIONS.PROGRAM_CODE, PROGRAM_REGISTRATIONS.ROLL_NUMBER,
                        PROGRAM_REGISTRATIONS.USER_ID, PROGRAM_REGISTRATIONS.ENTERED_NAME)
                  .values(code, rollNumber, userId, enteredName)
                  .onConflictDoNothing()
                  .execute();
    }

    /** Registrations of a program with the roster name, newest first. */
    public List<ProgramRegistrationDTO> listRegistrations(String code) {
        return dsl.select(PROGRAM_REGISTRATIONS.ROLL_NUMBER, PROGRAM_STUDENTS.NAME, PROGRAM_REGISTRATIONS.ENTERED_NAME,
                          PROGRAM_REGISTRATIONS.USER_ID, PROGRAM_REGISTRATIONS.REGISTERED_AT)
                  .from(PROGRAM_REGISTRATIONS)
                  .leftJoin(PROGRAM_STUDENTS)
                      .on(PROGRAM_STUDENTS.PROGRAM_CODE.eq(PROGRAM_REGISTRATIONS.PROGRAM_CODE)
                          .and(PROGRAM_STUDENTS.ROLL_NUMBER.eq(PROGRAM_REGISTRATIONS.ROLL_NUMBER)))
                  .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(code))
                  .orderBy(PROGRAM_REGISTRATIONS.REGISTERED_AT.desc())
                  .fetch(r -> new ProgramRegistrationDTO(
                          r.get(PROGRAM_REGISTRATIONS.ROLL_NUMBER), r.get(PROGRAM_STUDENTS.NAME),
                          r.get(PROGRAM_REGISTRATIONS.ENTERED_NAME), r.get(PROGRAM_REGISTRATIONS.USER_ID),
                          ts(r.get(PROGRAM_REGISTRATIONS.REGISTERED_AT))));
    }

    /** Thrown inside {@link #transferRegistration} to roll the transfer back when the new registration can't be inserted. */
    public static class TransferConflict extends RuntimeException {
        public TransferConflict() {
            super("registration transfer conflict", null, false, false);
        }
    }

    /**
     * Moves the registration of {@code rollNumber} from {@code fromUserId} to {@code toUserId} in one transaction:
     * deletes the old account's registration and the hall sessions for (code, roll) and of the old account, then
     * inserts the new registration. Returns false (nothing changed) if the old registration is no longer there;
     * throws {@link TransferConflict} (rolled back) if the new registration can't be inserted.
     */
    @Transactional
    public boolean transferRegistration(String code, String rollNumber, String fromUserId, String toUserId,
                                        String enteredName) {
        int deleted = dsl.deleteFrom(PROGRAM_REGISTRATIONS)
                         .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(code))
                         .and(PROGRAM_REGISTRATIONS.ROLL_NUMBER.eq(rollNumber))
                         .and(PROGRAM_REGISTRATIONS.USER_ID.eq(fromUserId))
                         .execute();
        if (deleted == 0) return false;
        dsl.deleteFrom(PROGRAM_HALL_ACCESS)
           .where(PROGRAM_HALL_ACCESS.PROGRAM_CODE.eq(code))
           .and(PROGRAM_HALL_ACCESS.ROLL_NUMBER.eq(rollNumber).or(PROGRAM_HALL_ACCESS.USER_ID.eq(fromUserId)))
           .execute();
        if (insertRegistration(code, rollNumber, toUserId, enteredName) == 0) throw new TransferConflict();
        return true;
    }

    /**
     * Admin: frees a roll number by deleting its registration and the related hall sessions (attempts are kept).
     * Returns the removed registration, or empty if the roll had none.
     */
    @Transactional
    public Optional<RegistrationRow> deleteRegistrationByRoll(String code, String rollNumber) {
        Optional<RegistrationRow> reg = findRegistrationByRoll(code, rollNumber);
        if (reg.isEmpty()) return reg;
        dsl.deleteFrom(PROGRAM_HALL_ACCESS)
           .where(PROGRAM_HALL_ACCESS.PROGRAM_CODE.eq(code))
           .and(PROGRAM_HALL_ACCESS.ROLL_NUMBER.eq(rollNumber).or(PROGRAM_HALL_ACCESS.USER_ID.eq(reg.get().userId())))
           .execute();
        int deleted = dsl.deleteFrom(PROGRAM_REGISTRATIONS)
                         .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(code))
                         .and(PROGRAM_REGISTRATIONS.ROLL_NUMBER.eq(rollNumber))
                         .execute();
        return deleted == 0 ? Optional.empty() : reg;
    }

    /** Roll numbers of a program that have a registration. */
    public java.util.Set<String> registeredRolls(String code) {
        return new java.util.HashSet<>(dsl.select(PROGRAM_REGISTRATIONS.ROLL_NUMBER)
                  .from(PROGRAM_REGISTRATIONS)
                  .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(code))
                  .fetch(PROGRAM_REGISTRATIONS.ROLL_NUMBER));
    }

    // ── Exam hall sessions ────────────────────────────────────────────────
    /** Opens (or re-opens) the user's hall session for the given roll number. */
    @Transactional
    public void openHall(String code, String userId, String rollNumber, String verifiedEmail) {
        LocalDateTime now = LocalDateTime.now();
        dsl.insertInto(PROGRAM_HALL_ACCESS,
                        PROGRAM_HALL_ACCESS.PROGRAM_CODE, PROGRAM_HALL_ACCESS.USER_ID, PROGRAM_HALL_ACCESS.ROLL_NUMBER,
                        PROGRAM_HALL_ACCESS.VERIFIED_EMAIL, PROGRAM_HALL_ACCESS.IS_OPEN, PROGRAM_HALL_ACCESS.OPENED_AT,
                        PROGRAM_HALL_ACCESS.CLOSED_AT)
           .values(code, userId, rollNumber, verifiedEmail, Boolean.TRUE, now, null)
           .onConflict(PROGRAM_HALL_ACCESS.PROGRAM_CODE, PROGRAM_HALL_ACCESS.USER_ID)
           .doUpdate()
           .set(PROGRAM_HALL_ACCESS.ROLL_NUMBER, rollNumber)
           .set(PROGRAM_HALL_ACCESS.VERIFIED_EMAIL, verifiedEmail)
           .set(PROGRAM_HALL_ACCESS.IS_OPEN, Boolean.TRUE)
           .set(PROGRAM_HALL_ACCESS.OPENED_AT, now)
           .setNull(PROGRAM_HALL_ACCESS.CLOSED_AT)
           .execute();
    }

    /** Closes the user's hall session if it is open (idempotent). */
    @Transactional
    public void closeHall(String code, String userId) {
        dsl.update(PROGRAM_HALL_ACCESS)
           .set(PROGRAM_HALL_ACCESS.IS_OPEN, Boolean.FALSE)
           .set(PROGRAM_HALL_ACCESS.CLOSED_AT, LocalDateTime.now())
           .where(PROGRAM_HALL_ACCESS.PROGRAM_CODE.eq(code))
           .and(PROGRAM_HALL_ACCESS.USER_ID.eq(userId))
           .and(PROGRAM_HALL_ACCESS.IS_OPEN.isTrue())
           .execute();
    }

    /** True if the user is registered and has an open hall session for that same roll number. */
    public boolean isHallOpen(String code, String userId) {
        if (userId == null || userId.isBlank()) return false;
        return dsl.fetchExists(
                DSL.selectOne().from(PROGRAM_HALL_ACCESS)
                   .join(PROGRAM_REGISTRATIONS)
                       .on(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(PROGRAM_HALL_ACCESS.PROGRAM_CODE)
                           .and(PROGRAM_REGISTRATIONS.USER_ID.eq(PROGRAM_HALL_ACCESS.USER_ID))
                           .and(PROGRAM_REGISTRATIONS.ROLL_NUMBER.eq(PROGRAM_HALL_ACCESS.ROLL_NUMBER)))
                   .where(PROGRAM_HALL_ACCESS.PROGRAM_CODE.eq(code))
                   .and(PROGRAM_HALL_ACCESS.USER_ID.eq(userId))
                   .and(PROGRAM_HALL_ACCESS.IS_OPEN.isTrue()));
    }

    // ── Coordinators ──────────────────────────────────────────────────────
    public List<ProgramCoordinatorDTO> listCoordinators(String code) {
        return dsl.select(PROGRAM_COORDINATORS.EMAIL, PROGRAM_COORDINATORS.ADDED_AT)
                  .from(PROGRAM_COORDINATORS)
                  .where(PROGRAM_COORDINATORS.PROGRAM_CODE.eq(code))
                  .orderBy(PROGRAM_COORDINATORS.EMAIL.asc())
                  .fetch(r -> new ProgramCoordinatorDTO(r.get(PROGRAM_COORDINATORS.EMAIL),
                                                        ts(r.get(PROGRAM_COORDINATORS.ADDED_AT))));
    }

    @Transactional
    public void addCoordinator(String code, String email) {
        dsl.insertInto(PROGRAM_COORDINATORS, PROGRAM_COORDINATORS.PROGRAM_CODE, PROGRAM_COORDINATORS.EMAIL)
           .values(code, email)
           .onConflictDoNothing()
           .execute();
    }

    @Transactional
    public void removeCoordinator(String code, String email) {
        dsl.deleteFrom(PROGRAM_COORDINATORS)
           .where(PROGRAM_COORDINATORS.PROGRAM_CODE.eq(code))
           .and(DSL.lower(PROGRAM_COORDINATORS.EMAIL).eq(email))
           .execute();
    }

    // ── Reports ───────────────────────────────────────────────────────────
    /** Exams of a program (assessments with college = code), newest date first, then id desc. */
    public List<ProgramExamDTO> listProgramExams(String code) {
        Field<Integer> questionCount = DSL.field(
                DSL.selectCount().from(QUESTIONS).where(QUESTIONS.ASSESSMENT_ID.eq(ASSESSMENTS.ID)));
        Field<Integer> attempts = DSL.field(
                DSL.select(DSL.countDistinct(USER_ATTEMPTS.USER_ID)).from(USER_ATTEMPTS)
                   .where(USER_ATTEMPTS.ASSESSMENT_ID.eq(ASSESSMENTS.ID)));
        return dsl.select(ASSESSMENTS.ID, ASSESSMENTS.TITLE, ASSESSMENTS.DATE, ASSESSMENTS.DURATION,
                          questionCount.as("question_count"), attempts.as("attempt_users"))
                  .from(ASSESSMENTS)
                  .where(ASSESSMENTS.COLLEGE.eq(code))
                  .orderBy(ASSESSMENTS.DATE.desc().nullsLast(), ASSESSMENTS.ID.desc())
                  .fetch(r -> new ProgramExamDTO(
                          r.get(ASSESSMENTS.ID), r.get(ASSESSMENTS.TITLE), r.get(ASSESSMENTS.DATE),
                          r.get(ASSESSMENTS.DURATION) == null ? 0 : r.get(ASSESSMENTS.DURATION),
                          count(r, "question_count"), count(r, "attempt_users")));
    }

    /** One exam of a program, or empty if the assessment doesn't exist or belongs elsewhere. */
    public Optional<ExamRow> findProgramExam(String code, int assessmentId) {
        return dsl.select(ASSESSMENTS.ID, ASSESSMENTS.TITLE, ASSESSMENTS.DATE, ASSESSMENTS.DURATION, ASSESSMENTS.SCHEDULE)
                  .from(ASSESSMENTS)
                  .where(ASSESSMENTS.ID.eq(assessmentId))
                  .and(ASSESSMENTS.COLLEGE.eq(code))
                  .fetchOptional(r -> new ExamRow(r.get(ASSESSMENTS.ID), r.get(ASSESSMENTS.TITLE),
                          r.get(ASSESSMENTS.DATE), r.get(ASSESSMENTS.DURATION) == null ? 0 : r.get(ASSESSMENTS.DURATION),
                          r.get(ASSESSMENTS.SCHEDULE)));
    }

    /** Attempts at one exam by students registered in the program, oldest (lowest id) first. */
    public List<AttemptRow> listAttemptsOfRegistered(String code, int assessmentId) {
        return dsl.select(USER_ATTEMPTS.ID, PROGRAM_REGISTRATIONS.ROLL_NUMBER, USER_ATTEMPTS.SCORE,
                          USER_ATTEMPTS.RIGHT_ANSWERS, USER_ATTEMPTS.WRONG_ANSWERS, USER_ATTEMPTS.ATTEMPT_DATE)
                  .from(USER_ATTEMPTS)
                  .join(PROGRAM_REGISTRATIONS)
                      .on(PROGRAM_REGISTRATIONS.USER_ID.eq(USER_ATTEMPTS.USER_ID)
                          .and(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(code)))
                  .where(USER_ATTEMPTS.ASSESSMENT_ID.eq(assessmentId))
                  .orderBy(USER_ATTEMPTS.ID.asc())
                  .fetch(r -> new AttemptRow(r.get(USER_ATTEMPTS.ID), r.get(PROGRAM_REGISTRATIONS.ROLL_NUMBER),
                          r.get(USER_ATTEMPTS.SCORE), r.get(USER_ATTEMPTS.RIGHT_ANSWERS),
                          r.get(USER_ATTEMPTS.WRONG_ANSWERS), ts(r.get(USER_ATTEMPTS.ATTEMPT_DATE))));
    }

    /** Stored answers of the given attempts: attempt id → (question id → A-D or null). Attempts without rows are absent. */
    public Map<Integer, Map<Integer, String>> findAnswersForAttempts(Collection<Integer> attemptIds) {
        Map<Integer, Map<Integer, String>> out = new LinkedHashMap<>();
        if (attemptIds.isEmpty()) return out;
        dsl.select(ATTEMPT_ANSWERS.ATTEMPT_ID, ATTEMPT_ANSWERS.QUESTION_ID, ATTEMPT_ANSWERS.SELECTED_ANSWER)
           .from(ATTEMPT_ANSWERS)
           .where(ATTEMPT_ANSWERS.ATTEMPT_ID.in(attemptIds))
           .forEach(r -> out.computeIfAbsent(r.get(ATTEMPT_ANSWERS.ATTEMPT_ID), k -> new LinkedHashMap<>())
                            .put(r.get(ATTEMPT_ANSWERS.QUESTION_ID), r.get(ATTEMPT_ANSWERS.SELECTED_ANSWER)));
        return out;
    }

    public int countQuestions(int assessmentId) {
        return dsl.fetchCount(QUESTIONS, QUESTIONS.ASSESSMENT_ID.eq(assessmentId));
    }

    // ── Helpers ───────────────────────────────────────────────────────────
    private static int count(Record r, String alias) {
        Integer v = r.get(alias, Integer.class);
        return v == null ? 0 : v;
    }

    /**
     * TIMESTAMP columns hold the session's local time (the JDBC driver uses the JVM zone),
     * so attach that zone to give clients an unambiguous ISO-8601 instant.
     */
    private static String ts(LocalDateTime t) {
        return t == null ? null : t.atZone(ZoneId.systemDefault()).toOffsetDateTime().toString();
    }
}
