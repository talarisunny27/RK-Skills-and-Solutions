package com.rk.dashboard.service;

import com.rk.dashboard.model.ExamSettingsDTO;
import com.rk.dashboard.model.MyExamResultDTO;
import com.rk.dashboard.model.QuestionKey;
import com.rk.dashboard.model.QuestionRow;
import com.rk.dashboard.model.RankAnalysisDTO;
import com.rk.dashboard.model.SectionResultDTO;
import com.rk.dashboard.model.SubmitAttemptRequest;
import com.rk.dashboard.model.SubmitAttemptResponse;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.repository.ExamRepository.AttemptRecord;
import com.rk.dashboard.repository.ExamRepository.ExamBasics;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;

/** Exam settings, submitting an attempt (with stored answers) and the student's own result. */
@Service
public class ExamService {

    private static final Logger log = LoggerFactory.getLogger(ExamService.class);

    static final String EXAM_NOT_FOUND = "Exam not found.";
    static final String NOT_SUBMITTED = "You haven't submitted this exam yet.";

    private final ExamRepository examRepository;
    private final ProgramService programService;

    public ExamService(ExamRepository examRepository, ProgramService programService) {
        this.examRepository = examRepository;
        this.programService = programService;
    }

    // ══ Settings ══════════════════════════════════════════════════════════

    public ExamSettingsDTO getSettings(int assessmentId) {
        ExamBasics exam = requireExam(assessmentId);
        return ExamResults.effectiveSettings(examRepository.findSettings(assessmentId).orElse(null),
                programService.isProgramExamCollege(exam.college()));
    }

    public ExamSettingsDTO updateSettings(int assessmentId, ExamSettingsDTO req) {
        ExamResults.validateSettings(req);
        requireExam(assessmentId);
        examRepository.upsertSettings(assessmentId, req);
        return getSettings(assessmentId);
    }

    // ══ Upload ════════════════════════════════════════════════════════════

    public ExamRepository.UploadCounts replaceQuestions(int assessmentId, List<QuestionRow> rows) {
        return examRepository.replaceQuestions(assessmentId, rows);
    }

    // ══ Submit ════════════════════════════════════════════════════════════

    /**
     * Gates (program exams: registration and one attempt), scores, saves the attempt and one attempt_answers row
     * per question in one transaction. The response shows the answer key / solutions only if showSolutions;
     * the rank analysis (no answers) is always included, or null if it couldn't be computed.
     */
    @Transactional
    public SubmitAttemptResponse submit(int assessmentId, SubmitAttemptRequest req) {
        String userId = req == null ? null : req.userId();
        if (userId == null || userId.isBlank()) throw new ProgramException(401, "Sign in to submit.");
        String programCode = programService.assertCanSubmit(assessmentId, userId);
        boolean programExam = programCode != null;

        // Serialises concurrent submits by this user; then re-check the one-attempt rule.
        examRepository.ensureUserAndLock(userId);
        if (programExam && examRepository.hasAttempt(userId, assessmentId)) throw ProgramService.alreadySubmitted();

        List<QuestionKey> questions = examRepository.findQuestionKeys(assessmentId);
        Map<Integer, String> answers = ExamResults.answersPerQuestion(questions, req.answers());
        ExamResults.Graded graded = ExamResults.grade(questions, answers);
        AttemptRecord attempt = examRepository.insertAttempt(userId, assessmentId, graded.score(), graded.right(),
                graded.wrong());
        examRepository.insertAttemptAnswers(attempt.id(), answers);

        boolean show = showSolutions(assessmentId, programExam);
        RankAnalysisDTO rank = rankAnalysis(assessmentId, userId, programExam, questions, graded.score(),
                graded.sections(), answersAvailable(questions, answers));
        return response(graded, attempt.id(), attempt.attemptDate(), show, rank);
    }

    // ══ My result ═════════════════════════════════════════════════════════

    /**
     * The user's attempt: program exams → the FIRST attempt (the one reports count), others → the latest.
     * No hall/registration gate. 404 if there is none.
     */
    public MyExamResultDTO myResult(int assessmentId, String userId) {
        ExamBasics exam = requireExam(assessmentId);
        boolean programExam = programService.isProgramExamCollege(exam.college());
        AttemptRecord attempt = examRepository.findAttempt(userId, assessmentId, programExam)
                .orElseThrow(() -> new ProgramException(404, NOT_SUBMITTED));
        List<QuestionKey> questions = examRepository.findQuestionKeys(assessmentId);
        Map<Integer, String> stored = examRepository.findAttemptAnswers(attempt.id());
        boolean available = answersAvailable(questions, stored);

        ExamResults.Graded graded = available
                ? ExamResults.grade(questions, stored)
                : ExamResults.ungraded(questions, attempt.rightAnswers(), attempt.wrongAnswers());
        int score = available ? graded.score() : attempt.score();
        boolean show = showSolutions(assessmentId, programExam);
        RankAnalysisDTO rank = rankAnalysis(assessmentId, userId, programExam, questions, score, graded.sections(),
                available);
        return new MyExamResultDTO(score, graded.right(), graded.wrong(), graded.total(),
                ExamResults.percentageText(graded.right(), graded.total()),
                ExamResults.visibleResults(graded.results(), show), attempt.id(), attempt.attemptDate(),
                graded.unanswered(), show, graded.sections(),
                examRepository.getQuestionsForExam(assessmentId), available, rank);
    }

    // ══ Rank analysis ═════════════════════════════════════════════════════

    /**
     * Live rank of the reported attempt among one attempt per student (program exams: first, others: latest);
     * the reporting student's own entry is the reported attempt. Never throws: on failure logs and returns null.
     */
    RankAnalysisDTO rankAnalysis(int assessmentId, String userId, boolean programExam, List<QuestionKey> questions,
                                 int yourScore, List<SectionResultDTO> yourSections, boolean yourAnswersAvailable) {
        try {
            return RankAnalysis.compute(questions, yourScore, yourSections, yourAnswersAvailable,
                    examRepository.findRankPool(assessmentId, userId, programExam));
        } catch (RuntimeException e) {
            log.warn("Rank analysis failed for assessment {}", assessmentId, e);
            return null;
        }
    }

    /** Stored answers are usable if at least one row refers to a current question of the exam. */
    static boolean answersAvailable(List<QuestionKey> questions, Map<Integer, String> stored) {
        if (stored == null || stored.isEmpty()) return false;
        return questions.stream().anyMatch(q -> stored.containsKey(q.id()));
    }

    static SubmitAttemptResponse response(ExamResults.Graded g, int attemptId, String submittedAt, boolean show,
                                          RankAnalysisDTO rankAnalysis) {
        return new SubmitAttemptResponse(g.score(), g.right(), g.wrong(), g.total(),
                ExamResults.percentageText(g.right(), g.total()), ExamResults.visibleResults(g.results(), show),
                attemptId, submittedAt, g.unanswered(), show, g.sections(), rankAnalysis);
    }

    private boolean showSolutions(int assessmentId, boolean programExam) {
        return ExamResults.effectiveSettings(examRepository.findSettings(assessmentId).orElse(null), programExam)
                .showSolutions();
    }

    private ExamBasics requireExam(int assessmentId) {
        return examRepository.findExamBasics(assessmentId)
                .orElseThrow(() -> new ProgramException(404, EXAM_NOT_FOUND));
    }
}
