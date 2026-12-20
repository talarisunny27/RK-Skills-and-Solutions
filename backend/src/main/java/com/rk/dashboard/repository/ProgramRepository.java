package com.rk.dashboard.repository;

import com.rk.dashboard.model.ProgramAdminDTO;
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
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static com.rk.dashboard.jooq.tables.ExamPrograms.EXAM_PROGRAMS;
import static com.rk.dashboard.jooq.tables.ProgramRegistrations.PROGRAM_REGISTRATIONS;
import static com.rk.dashboard.jooq.tables.ProgramStudents.PROGRAM_STUDENTS;

/** All SQL for exam programs, their rosters and student registrations. */
@Repository
public class ProgramRepository {

    /** A program row as stored. */
    public record ProgramRow(String code, String name, String description, String rollPattern,
                             String rollExample, boolean active, String createdAt) {}

    /** A registration row as stored. */
    public record RegistrationRow(String rollNumber, String userId, String enteredName, String registeredAt) {}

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

    /** Active programs ordered by name, with whether the given user is registered in each. */
    public List<ProgramSummaryDTO> listActiveProgramsForUser(String userId) {
        Field<Boolean> registered = DSL.field(DSL.exists(
                DSL.selectOne().from(PROGRAM_REGISTRATIONS)
                   .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(EXAM_PROGRAMS.CODE))
                   .and(PROGRAM_REGISTRATIONS.USER_ID.eq(userId == null ? "" : userId))));
        return dsl.select(EXAM_PROGRAMS.CODE, EXAM_PROGRAMS.NAME, EXAM_PROGRAMS.DESCRIPTION,
                          EXAM_PROGRAMS.ROLL_EXAMPLE, registered.as("registered"))
                  .from(EXAM_PROGRAMS)
                  .where(EXAM_PROGRAMS.ACTIVE.isTrue())
                  .orderBy(EXAM_PROGRAMS.NAME.asc(), EXAM_PROGRAMS.CODE.asc())
                  .fetch(r -> new ProgramSummaryDTO(
                          r.get(EXAM_PROGRAMS.CODE), r.get(EXAM_PROGRAMS.NAME), r.get(EXAM_PROGRAMS.DESCRIPTION),
                          r.get(EXAM_PROGRAMS.ROLL_EXAMPLE), Boolean.TRUE.equals(r.get("registered", Boolean.class))));
    }

    /** All programs (including inactive) with roster and registration counts, ordered by name. */
    public List<ProgramAdminDTO> listProgramsForAdmin() {
        return adminQuery(DSL.noCondition());
    }

    public Optional<ProgramAdminDTO> findProgramForAdmin(String code) {
        return adminQuery(EXAM_PROGRAMS.CODE.eq(code)).stream().findFirst();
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

    /** Upserts roster rows (never deletes). Returns the number of rows written. */
    @Transactional
    public int upsertStudents(String code, Collection<ProgramStudentRow> students) {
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
                   .set(PROGRAM_STUDENTS.EMAIL, s.email())
                   .set(PROGRAM_STUDENTS.BRANCH, s.branch())
                   .set(PROGRAM_STUDENTS.YEAR, s.year())
                   .set(PROGRAM_STUDENTS.BATCH, s.batch())
                   .set(PROGRAM_STUDENTS.IMPORTED_AT, now)
            ).toList()
        ).execute();
        return students.size();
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
