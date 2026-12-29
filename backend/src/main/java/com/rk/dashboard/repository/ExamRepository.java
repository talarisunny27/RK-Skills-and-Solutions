package com.rk.dashboard.repository;

import com.rk.dashboard.model.ExamSettingsDTO;
import com.rk.dashboard.model.QuestionDTO;
import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.QuestionRow;
import org.jooq.Condition;
import org.jooq.DSLContext;
import org.jooq.Field;
import org.jooq.Record1;
import org.jooq.Select;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static com.rk.dashboard.jooq.tables.AssessmentSettings.ASSESSMENT_SETTINGS;
import static com.rk.dashboard.jooq.tables.Assessments.ASSESSMENTS;
import static com.rk.dashboard.jooq.tables.AttemptAnswers.ATTEMPT_ANSWERS;
import static com.rk.dashboard.jooq.tables.ExamScoring.EXAM_SCORING;
import static com.rk.dashboard.jooq.tables.ProgramRegistrations.PROGRAM_REGISTRATIONS;
import static com.rk.dashboard.jooq.tables.ProgramStudents.PROGRAM_STUDENTS;
import static com.rk.dashboard.jooq.tables.ProgramTesters.PROGRAM_TESTERS;
import static com.rk.dashboard.jooq.tables.QuestionSolutions.QUESTION_SOLUTIONS;
import static com.rk.dashboard.jooq.tables.Questions.QUESTIONS;
import static com.rk.dashboard.jooq.tables.UserAttempts.USER_ATTEMPTS;
import static com.rk.dashboard.jooq.tables.Users.USERS;

@Repository
public class ExamRepository {

    private final DSLContext dsl;

    public ExamRepository(DSLContext dsl) {
        this.dsl = dsl;
    }

    /** A stored attempt (attemptDate as ISO-8601). */
    public record AttemptRecord(int id, int score, int rightAnswers, int wrongAnswers, String attemptDate) {}

    /** Number of questions and solutions saved by an upload. */
    public record UploadCounts(int questions, int solutions) {}

    /** Basic facts about an assessment needed for access checks and the exam page. */
    public record ExamBasics(int id, String title, int duration, String college) {}

    public Optional<ExamBasics> findExamBasics(int assessmentId) {
        return dsl.select(ASSESSMENTS.ID, ASSESSMENTS.TITLE, ASSESSMENTS.DURATION, ASSESSMENTS.COLLEGE)
                  .from(ASSESSMENTS)
                  .where(ASSESSMENTS.ID.eq(assessmentId))
                  .fetchOptional(r -> new ExamBasics(
                          r.get(ASSESSMENTS.ID),
                          r.get(ASSESSMENTS.TITLE),
                          r.get(ASSESSMENTS.DURATION) == null ? 0 : r.get(ASSESSMENTS.DURATION),
                          r.get(ASSESSMENTS.COLLEGE)));
    }

    /**
     * College check for non-program exams: exams targeted at a specific college are only
     * available to that college's students ("ALL" or no college = everyone).
     */
    public static void checkCollegeAccess(String examCollege, String college) {
        if (examCollege != null && !examCollege.equals("ALL") && !examCollege.equalsIgnoreCase(college)) {
            throw new SecurityException("You do not have permission to access tests assigned to " + examCollege);
        }
    }

    /** Returns questions for the exam without correctAnswer. Access must be checked by the caller. */
    public List<QuestionDTO> getQuestionsForExam(int assessmentId) {
        return dsl.select(
                QUESTIONS.ID,
                QUESTIONS.ASSESSMENT_ID,
                QUESTIONS.SECTION,
                QUESTIONS.TEXT,
                QUESTIONS.OPTION_A,
                QUESTIONS.OPTION_B,
                QUESTIONS.OPTION_C,
                QUESTIONS.OPTION_D,
                QUESTIONS.DIFFICULTY
            )
            .from(QUESTIONS)
            .where(QUESTIONS.ASSESSMENT_ID.eq(assessmentId))
            .orderBy(QUESTIONS.ID.asc())
            .fetchInto(QuestionDTO.class);
    }

    /** Total question count for an assessment. */
    public int getQuestionCount(int assessmentId) {
        return dsl.fetchCount(QUESTIONS, QUESTIONS.ASSESSMENT_ID.eq(assessmentId));
    }

    /** Deletes all existing questions before re-upload (their solutions go with them: ON DELETE CASCADE). */
    @Transactional
    public void deleteQuestionsForAssessment(int assessmentId) {
        dsl.deleteFrom(QUESTIONS)
           .where(QUESTIONS.ASSESSMENT_ID.eq(assessmentId))
           .execute();
    }

    /** Replaces an assessment's questions (and solutions) in one transaction. */
    @Transactional
    public UploadCounts replaceQuestions(int assessmentId, List<QuestionRow> rows) {
        deleteQuestionsForAssessment(assessmentId);
        int questions = 0, solutions = 0;
        for (QuestionRow q : rows) {
            Integer id = dsl.insertInto(QUESTIONS,
                        QUESTIONS.ASSESSMENT_ID, QUESTIONS.SECTION, QUESTIONS.TEXT,
                        QUESTIONS.OPTION_A, QUESTIONS.OPTION_B,
                        QUESTIONS.OPTION_C, QUESTIONS.OPTION_D,
                        QUESTIONS.CORRECT_ANSWER, QUESTIONS.DIFFICULTY)
                   .values(q.assessmentId(), q.section(), q.text(),
                           q.optionA(), q.optionB(), q.optionC(), q.optionD(),
                           q.correctAnswer(), q.difficulty())
                   .returning(QUESTIONS.ID)
                   .fetchOne(QUESTIONS.ID);
            questions++;
            if (id != null && q.solution() != null && !q.solution().isBlank()) {
                dsl.insertInto(QUESTION_SOLUTIONS, QUESTION_SOLUTIONS.QUESTION_ID, QUESTION_SOLUTIONS.SOLUTION)
                   .values(id, q.solution())
                   .execute();
                solutions++;
            }
        }
        return new UploadCounts(questions, solutions);
    }

    /** Batch-inserts parsed question rows (including correctAnswer) into the DB. Solutions are not saved here. */
    @Transactional
    public int saveQuestions(List<QuestionRow> rows) {
        if (rows.isEmpty()) return 0;
        int[] results = dsl.batch(
            rows.stream().map(q ->
                dsl.insertInto(QUESTIONS,
                        QUESTIONS.ASSESSMENT_ID, QUESTIONS.SECTION, QUESTIONS.TEXT,
                        QUESTIONS.OPTION_A, QUESTIONS.OPTION_B,
                        QUESTIONS.OPTION_C, QUESTIONS.OPTION_D,
                        QUESTIONS.CORRECT_ANSWER, QUESTIONS.DIFFICULTY)
                   .values(q.assessmentId(), q.section(), q.text(),
                           q.optionA(), q.optionB(), q.optionC(), q.optionD(),
                           q.correctAnswer(), q.difficulty())
            ).toList()
        ).execute();
        return results.length;
    }

    /** Questions of an exam with answer key and solution, in question order. */
    public List<QuestionKey> findQuestionKeys(int assessmentId) {
        return dsl.select(QUESTIONS.ID, QUESTIONS.SECTION, QUESTIONS.TEXT, QUESTIONS.CORRECT_ANSWER,
                          QUESTION_SOLUTIONS.SOLUTION)
                  .from(QUESTIONS)
                  .leftJoin(QUESTION_SOLUTIONS).on(QUESTION_SOLUTIONS.QUESTION_ID.eq(QUESTIONS.ID))
                  .where(QUESTIONS.ASSESSMENT_ID.eq(assessmentId))
                  .orderBy(QUESTIONS.ID.asc())
                  .fetch(r -> new QuestionKey(r.get(QUESTIONS.ID), r.get(QUESTIONS.SECTION), r.get(QUESTIONS.TEXT),
                          r.get(QUESTIONS.CORRECT_ANSWER), r.get(QUESTION_SOLUTIONS.SOLUTION)));
    }

    // ── Settings ──────────────────────────────────────────────────────────
    /**
     * The stored rules (assessment_settings) and scoring (exam_scoring) of an exam; fields without a stored value
     * are null. Empty when neither row exists.
     */
    public Optional<ExamSettingsDTO> findSettings(int assessmentId) {
        var rules = dsl.selectFrom(ASSESSMENT_SETTINGS)
                       .where(ASSESSMENT_SETTINGS.ASSESSMENT_ID.eq(assessmentId))
                       .fetchOptional();
        var scoring = dsl.selectFrom(EXAM_SCORING)
                         .where(EXAM_SCORING.ASSESSMENT_ID.eq(assessmentId))
                         .fetchOptional();
        if (rules.isEmpty() && scoring.isEmpty()) return Optional.empty();
        return Optional.of(new ExamSettingsDTO(
                rules.map(r -> r.getCameraProctoring()).orElse(null),
                rules.map(r -> r.getFullscreenLockdown()).orElse(null),
                rules.map(r -> r.getMinSecondsPerQuestion()).orElse(null),
                rules.map(r -> r.getShowSolutions()).orElse(null),
                scoring.map(r -> toDouble(r.getMarksPerCorrect())).orElse(null),
                scoring.map(r -> toDouble(r.getNegativeMarksPerWrong())).orElse(null)));
    }

    private static Double toDouble(BigDecimal v) {
        return v == null ? null : v.doubleValue();
    }

    @Transactional
    public void upsertSettings(int assessmentId, ExamSettingsDTO s) {
        LocalDateTime now = LocalDateTime.now();
        dsl.insertInto(ASSESSMENT_SETTINGS,
                        ASSESSMENT_SETTINGS.ASSESSMENT_ID, ASSESSMENT_SETTINGS.CAMERA_PROCTORING,
                        ASSESSMENT_SETTINGS.FULLSCREEN_LOCKDOWN, ASSESSMENT_SETTINGS.MIN_SECONDS_PER_QUESTION,
                        ASSESSMENT_SETTINGS.SHOW_SOLUTIONS, ASSESSMENT_SETTINGS.UPDATED_AT)
           .values(assessmentId, s.cameraProctoring(), s.fullscreenLockdown(), s.minSecondsPerQuestion(),
                   s.showSolutions(), now)
           .onConflict(ASSESSMENT_SETTINGS.ASSESSMENT_ID)
           .doUpdate()
           .set(ASSESSMENT_SETTINGS.CAMERA_PROCTORING, s.cameraProctoring())
           .set(ASSESSMENT_SETTINGS.FULLSCREEN_LOCKDOWN, s.fullscreenLockdown())
           .set(ASSESSMENT_SETTINGS.MIN_SECONDS_PER_QUESTION, s.minSecondsPerQuestion())
           .set(ASSESSMENT_SETTINGS.SHOW_SOLUTIONS, s.showSolutions())
           .set(ASSESSMENT_SETTINGS.UPDATED_AT, now)
           .execute();
        if (s.marksPerCorrect() != null || s.negativeMarksPerWrong() != null) {
            // Omitted values keep what is stored (or the defaults 10 / 0 for a first scoring row).
            var stored = dsl.selectFrom(EXAM_SCORING).where(EXAM_SCORING.ASSESSMENT_ID.eq(assessmentId)).fetchOptional();
            BigDecimal mpc = s.marksPerCorrect() != null ? BigDecimal.valueOf(s.marksPerCorrect())
                    : stored.map(r -> r.getMarksPerCorrect()).orElse(BigDecimal.TEN);
            BigDecimal neg = s.negativeMarksPerWrong() != null ? BigDecimal.valueOf(s.negativeMarksPerWrong())
                    : stored.map(r -> r.getNegativeMarksPerWrong()).orElse(BigDecimal.ZERO);
            dsl.insertInto(EXAM_SCORING, EXAM_SCORING.ASSESSMENT_ID, EXAM_SCORING.MARKS_PER_CORRECT,
                            EXAM_SCORING.NEGATIVE_MARKS_PER_WRONG, EXAM_SCORING.UPDATED_AT)
               .values(assessmentId, mpc, neg, now)
               .onConflict(EXAM_SCORING.ASSESSMENT_ID)
               .doUpdate()
               .set(EXAM_SCORING.MARKS_PER_CORRECT, mpc)
               .set(EXAM_SCORING.NEGATIVE_MARKS_PER_WRONG, neg)
               .set(EXAM_SCORING.UPDATED_AT, now)
               .execute();
        }
    }

    // ── Attempts ──────────────────────────────────────────────────────────
    /** True if the user has at least one attempt at the assessment. */
    public boolean hasAttempt(String userId, int assessmentId) {
        if (userId == null || userId.isBlank()) return false;
        return dsl.fetchExists(USER_ATTEMPTS,
                USER_ATTEMPTS.USER_ID.eq(userId).and(USER_ATTEMPTS.ASSESSMENT_ID.eq(assessmentId)));
    }

    /**
     * Makes sure a users row exists (placeholder values only for a NEW user; an existing user's details are never
     * overwritten) and row-locks it until the transaction ends, so concurrent submits by the same user are
     * serialised. Must be called inside a transaction.
     */
    public void ensureUserAndLock(String userId) {
        dsl.insertInto(USERS, USERS.ID, USERS.EMAIL, USERS.NAME, USERS.COLLEGE)
           .values(userId, "student@rk.com", "Student", "TKR College")
           .onConflictDoNothing()
           .execute();
        dsl.select(USERS.ID).from(USERS).where(USERS.ID.eq(userId)).forUpdate().fetch();
    }

    /** Inserts an attempt and returns it (id and attempt date from the database). */
    public AttemptRecord insertAttempt(String userId, int assessmentId, int score, int right, int wrong) {
        var r = dsl.insertInto(USER_ATTEMPTS,
                        USER_ATTEMPTS.USER_ID, USER_ATTEMPTS.ASSESSMENT_ID,
                        USER_ATTEMPTS.SCORE, USER_ATTEMPTS.RIGHT_ANSWERS, USER_ATTEMPTS.WRONG_ANSWERS)
                   .values(userId, assessmentId, score, right, wrong)
                   .returning(USER_ATTEMPTS.ID, USER_ATTEMPTS.ATTEMPT_DATE)
                   .fetchOne();
        return new AttemptRecord(r.getId(), score, right, wrong, ts(r.getAttemptDate()));
    }

    /** One attempt_answers row per question (null = unanswered). */
    public void insertAttemptAnswers(int attemptId, Map<Integer, String> answers) {
        if (answers.isEmpty()) return;
        dsl.batch(
            answers.entrySet().stream().map(a ->
                dsl.insertInto(ATTEMPT_ANSWERS,
                        ATTEMPT_ANSWERS.ATTEMPT_ID, ATTEMPT_ANSWERS.QUESTION_ID, ATTEMPT_ANSWERS.SELECTED_ANSWER)
                   .values(attemptId, a.getKey(), a.getValue())
            ).toList()
        ).execute();
    }

    /** The user's first (lowest id) or latest (highest id) attempt at an exam. */
    public Optional<AttemptRecord> findAttempt(String userId, int assessmentId, boolean first) {
        if (userId == null || userId.isBlank()) return Optional.empty();
        return dsl.select(USER_ATTEMPTS.ID, USER_ATTEMPTS.SCORE, USER_ATTEMPTS.RIGHT_ANSWERS,
                          USER_ATTEMPTS.WRONG_ANSWERS, USER_ATTEMPTS.ATTEMPT_DATE)
                  .from(USER_ATTEMPTS)
                  .where(USER_ATTEMPTS.USER_ID.eq(userId))
                  .and(USER_ATTEMPTS.ASSESSMENT_ID.eq(assessmentId))
                  .orderBy(first ? USER_ATTEMPTS.ID.asc() : USER_ATTEMPTS.ID.desc())
                  .limit(1)
                  .fetchOptional(r -> new AttemptRecord(r.get(USER_ATTEMPTS.ID), r.get(USER_ATTEMPTS.SCORE),
                          r.get(USER_ATTEMPTS.RIGHT_ANSWERS), r.get(USER_ATTEMPTS.WRONG_ANSWERS),
                          ts(r.get(USER_ATTEMPTS.ATTEMPT_DATE))));
    }

    /** Stored answers of one attempt: question id → A-D or null (empty map if none were stored). */
    public Map<Integer, String> findAttemptAnswers(int attemptId) {
        Map<Integer, String> out = new LinkedHashMap<>();
        dsl.select(ATTEMPT_ANSWERS.QUESTION_ID, ATTEMPT_ANSWERS.SELECTED_ANSWER)
           .from(ATTEMPT_ANSWERS)
           .where(ATTEMPT_ANSWERS.ATTEMPT_ID.eq(attemptId))
           .orderBy(ATTEMPT_ANSWERS.QUESTION_ID.asc())
           .forEach(r -> out.put(r.get(ATTEMPT_ANSWERS.QUESTION_ID), r.get(ATTEMPT_ANSWERS.SELECTED_ANSWER)));
        return out;
    }

    // ── Rank analysis ─────────────────────────────────────────────────────

    /** One pool attempt: its right / wrong counts (the score is computed with the exam's scoring) and the name
     *  shown in the top 10 (roster name for program exams, account name otherwise; may be null). */
    public record PoolAttempt(int attemptId, int right, int wrong, String name) {}

    /** Correct answers of one pool attempt in one raw section (as stored on the questions), from stored answers. */
    public record PoolSectionRow(int attemptId, String section, int correct) {}

    /**
     * Other students' attempts for a rank analysis: one per student (the first or the latest attempt), plus the
     * correct answers per section of those attempts' stored answers joined to the exam's current questions.
     * An attempt with no row in {@code sections} has no usable stored answers.
     */
    public record RankPool(List<PoolAttempt> attempts, List<PoolSectionRow> sections) {}

    /**
     * Two aggregate queries, no per-student round trips. Runs in a savepoint when called inside a transaction
     * (NESTED) so a failure here can be swallowed without aborting the caller's transaction (e.g. a submit).
     *
     * @param excludeUserId the reporting student, whose own attempt the caller adds
     * @param first         true → each student's first (lowest id) attempt, false → latest (highest id)
     * @param programCode   program exams: only students registered in it, testers left out, roster names;
     *                      null → every user's attempts, account names
     */
    @Transactional(propagation = Propagation.NESTED)
    public RankPool findRankPool(int assessmentId, String excludeUserId, boolean first, String programCode) {
        Field<Integer> pick = first ? DSL.min(USER_ATTEMPTS.ID) : DSL.max(USER_ATTEMPTS.ID);
        Condition others = excludeUserId == null ? DSL.trueCondition() : USER_ATTEMPTS.USER_ID.ne(excludeUserId);
        Condition scope = programCode == null ? DSL.trueCondition()
                : USER_ATTEMPTS.USER_ID.in(DSL.select(PROGRAM_REGISTRATIONS.USER_ID)
                        .from(PROGRAM_REGISTRATIONS)
                        .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(programCode))
                        .andNotExists(DSL.selectOne().from(PROGRAM_TESTERS)
                                .where(PROGRAM_TESTERS.PROGRAM_CODE.eq(PROGRAM_REGISTRATIONS.PROGRAM_CODE))
                                .and(PROGRAM_TESTERS.ROLL_NUMBER.eq(PROGRAM_REGISTRATIONS.ROLL_NUMBER))));
        Select<Record1<Integer>> chosen = dsl.select(pick)
                .from(USER_ATTEMPTS)
                .where(USER_ATTEMPTS.ASSESSMENT_ID.eq(assessmentId))
                .and(others)
                .and(scope)
                .groupBy(USER_ATTEMPTS.USER_ID);

        List<PoolAttempt> attempts;
        if (programCode == null) {
            attempts = dsl.select(USER_ATTEMPTS.ID, USER_ATTEMPTS.RIGHT_ANSWERS, USER_ATTEMPTS.WRONG_ANSWERS, USERS.NAME)
                    .from(USER_ATTEMPTS)
                    .leftJoin(USERS).on(USERS.ID.eq(USER_ATTEMPTS.USER_ID))
                    .where(USER_ATTEMPTS.ID.in(chosen))
                    .fetch(r -> new PoolAttempt(r.get(USER_ATTEMPTS.ID), r.get(USER_ATTEMPTS.RIGHT_ANSWERS),
                            r.get(USER_ATTEMPTS.WRONG_ANSWERS), r.get(USERS.NAME)));
        } else {
            attempts = dsl.select(USER_ATTEMPTS.ID, USER_ATTEMPTS.RIGHT_ANSWERS, USER_ATTEMPTS.WRONG_ANSWERS,
                            PROGRAM_STUDENTS.NAME)
                    .from(USER_ATTEMPTS)
                    .leftJoin(PROGRAM_REGISTRATIONS)
                        .on(PROGRAM_REGISTRATIONS.USER_ID.eq(USER_ATTEMPTS.USER_ID)
                            .and(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(programCode)))
                    .leftJoin(PROGRAM_STUDENTS)
                        .on(PROGRAM_STUDENTS.PROGRAM_CODE.eq(PROGRAM_REGISTRATIONS.PROGRAM_CODE)
                            .and(PROGRAM_STUDENTS.ROLL_NUMBER.eq(PROGRAM_REGISTRATIONS.ROLL_NUMBER)))
                    .where(USER_ATTEMPTS.ID.in(chosen))
                    .fetch(r -> new PoolAttempt(r.get(USER_ATTEMPTS.ID), r.get(USER_ATTEMPTS.RIGHT_ANSWERS),
                            r.get(USER_ATTEMPTS.WRONG_ANSWERS), r.get(PROGRAM_STUDENTS.NAME)));
        }

        Field<String> answer = DSL.upper(DSL.trim(ATTEMPT_ANSWERS.SELECTED_ANSWER));
        Condition correct = answer.in("A", "B", "C", "D")
                .and(answer.eq(DSL.upper(DSL.trim(QUESTIONS.CORRECT_ANSWER))));
        Field<Integer> correctCount = DSL.count().filterWhere(correct).as("correct");
        List<PoolSectionRow> sections = dsl.select(ATTEMPT_ANSWERS.ATTEMPT_ID, QUESTIONS.SECTION, correctCount)
                .from(ATTEMPT_ANSWERS)
                .join(QUESTIONS).on(QUESTIONS.ID.eq(ATTEMPT_ANSWERS.QUESTION_ID))
                .where(QUESTIONS.ASSESSMENT_ID.eq(assessmentId))
                .and(ATTEMPT_ANSWERS.ATTEMPT_ID.in(chosen))
                .groupBy(ATTEMPT_ANSWERS.ATTEMPT_ID, QUESTIONS.SECTION)
                .fetch(r -> new PoolSectionRow(r.get(ATTEMPT_ANSWERS.ATTEMPT_ID), r.get(QUESTIONS.SECTION),
                        r.get(correctCount)));
        return new RankPool(attempts, sections);
    }

    /** The name shown for a user in the top 10: roster name in a program, else the account name; null if none. */
    public String findDisplayName(String userId, String programCode) {
        if (userId == null || userId.isBlank()) return null;
        if (programCode != null) {
            String name = dsl.select(PROGRAM_STUDENTS.NAME)
                    .from(PROGRAM_REGISTRATIONS)
                    .join(PROGRAM_STUDENTS)
                        .on(PROGRAM_STUDENTS.PROGRAM_CODE.eq(PROGRAM_REGISTRATIONS.PROGRAM_CODE)
                            .and(PROGRAM_STUDENTS.ROLL_NUMBER.eq(PROGRAM_REGISTRATIONS.ROLL_NUMBER)))
                    .where(PROGRAM_REGISTRATIONS.PROGRAM_CODE.eq(programCode))
                    .and(PROGRAM_REGISTRATIONS.USER_ID.eq(userId))
                    .fetchOne(PROGRAM_STUDENTS.NAME);
            if (name != null) return name;
        }
        return dsl.select(USERS.NAME).from(USERS).where(USERS.ID.eq(userId)).fetchOne(USERS.NAME);
    }

    /** TIMESTAMP columns hold the JVM's local time; attach that zone for an unambiguous ISO-8601 instant. */
    private static String ts(LocalDateTime t) {
        return t == null ? null : t.atZone(ZoneId.systemDefault()).toOffsetDateTime().toString();
    }
}
