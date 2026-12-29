package com.rk.dashboard.controller;

import com.rk.dashboard.model.ExamSettingsDTO;
import com.rk.dashboard.model.MyExamResultDTO;
import com.rk.dashboard.model.QuestionRow;
import com.rk.dashboard.model.SubmitAttemptRequest;
import com.rk.dashboard.model.SubmitAttemptResponse;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.service.ExamService;
import com.rk.dashboard.service.ProgramException;
import com.rk.dashboard.service.ProgramService;
import com.rk.dashboard.service.QuestionParserService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/exam")
public class ExamController {

    private static final Logger log = LoggerFactory.getLogger(ExamController.class);

    private final ExamRepository examRepository;
    private final QuestionParserService parserService;
    private final ProgramService programService;
    private final ExamService examService;

    public ExamController(ExamRepository examRepository, QuestionParserService parserService,
                          ProgramService programService, ExamService examService) {
        this.examRepository = examRepository;
        this.parserService = parserService;
        this.programService = programService;
        this.examService = examService;
    }

    /**
     * Admin uploads a question paper (Excel or PDF). Replaces any existing questions (and their solutions)
     * for that assessment. Excel may carry an optional "Solution" column.
     * POST /api/v1/exam/{assessmentId}/upload  (internal key required)
     */
    @PostMapping("/{assessmentId}/upload")
    public ResponseEntity<Map<String, Object>> uploadQuestions(
            @PathVariable int assessmentId,
            @RequestParam("file") MultipartFile file) {
        try {
            String filename = file.getOriginalFilename();
            List<QuestionRow> rows;
            if (filename != null && filename.toLowerCase().endsWith(".pdf")) {
                rows = parserService.parsePdf(file, assessmentId);
            } else {
                rows = parserService.parseExcel(file, assessmentId);
            }

            ExamRepository.UploadCounts saved = examService.replaceQuestions(assessmentId, rows);
            String message = saved.questions() + " questions saved for assessment " + assessmentId
                    + (saved.solutions() > 0 ? " (" + saved.solutions() + " solutions)" : "");
            return ResponseEntity.ok(Map.of(
                "success", true,
                "questionsUploaded", saved.questions(),
                "solutionsUploaded", saved.solutions(),
                "message", message
            ));
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of(
                "success", false,
                "message", "Parse error: " + e.getMessage()
            ));
        }
    }

    /**
     * Students fetch questions (no correctAnswer).
     * Program exams require a registration in that program, an open exam hall and no earlier attempt;
     * other exams keep the college check.
     * GET /api/v1/exam/{assessmentId}/questions?college=&userId=
     */
    @GetMapping("/{assessmentId}/questions")
    public ResponseEntity<?> getQuestions(@PathVariable int assessmentId,
                                          @RequestParam(defaultValue = "ALL") String college,
                                          @RequestParam(required = false) String userId) {
        try {
            programService.checkQuestionsAccess(assessmentId, userId, college);
            return ResponseEntity.ok(examRepository.getQuestionsForExam(assessmentId));
        } catch (ProgramException e) {
            return programError(e);
        } catch (SecurityException e) {
            return ResponseEntity.status(403).body(Map.of("error", e.getMessage()));
        }
    }

    /**
     * Basic exam info (with the effective exam settings) for the exam page, with the same access check as the
     * questions except the one-attempt rule.
     * GET /api/v1/exam/{assessmentId}/info?userId=&college=
     */
    @GetMapping("/{assessmentId}/info")
    public ResponseEntity<?> getExamInfo(@PathVariable int assessmentId,
                                         @RequestParam(required = false) String userId,
                                         @RequestParam(defaultValue = "ALL") String college) {
        try {
            return programService.checkExamAccess(assessmentId, userId, college)
                    .<ResponseEntity<?>>map(ResponseEntity::ok)
                    .orElseGet(() -> ResponseEntity.status(404).body(Map.of("error", "Exam not found.")));
        } catch (ProgramException e) {
            return programError(e);
        } catch (SecurityException e) {
            return ResponseEntity.status(403).body(Map.of("error", e.getMessage()));
        }
    }

    /** Effective exam rules (defaults applied). GET /api/v1/exam/{assessmentId}/settings (internal key required) */
    @GetMapping("/{assessmentId}/settings")
    public ResponseEntity<?> getSettings(@PathVariable int assessmentId) {
        try {
            return ResponseEntity.ok(examService.getSettings(assessmentId));
        } catch (ProgramException e) {
            return programError(e);
        }
    }

    /** Saves the exam rules (all four fields). PUT /api/v1/exam/{assessmentId}/settings (internal key required) */
    @PutMapping("/{assessmentId}/settings")
    public ResponseEntity<?> updateSettings(@PathVariable int assessmentId,
                                            @RequestBody(required = false) ExamSettingsDTO req) {
        try {
            return ResponseEntity.ok(examService.updateSettings(assessmentId, req));
        } catch (ProgramException e) {
            return programError(e);
        }
    }

    /**
     * Students submit answers after completing the exam.
     * Program exams: registration required (not an open hall) and one attempt only. The answer key and solutions
     * are returned only when the exam's showSolutions setting is on.
     * POST /api/v1/exam/{assessmentId}/submit
     */
    @PostMapping("/{assessmentId}/submit")
    public ResponseEntity<?> submitExam(
            @PathVariable int assessmentId,
            @RequestBody SubmitAttemptRequest req) {
        try {
            SubmitAttemptResponse result = examService.submit(assessmentId, req);
            return ResponseEntity.ok(result);
        } catch (ProgramException e) {
            return programError(e);
        } catch (Exception e) {
            log.error("Submit failed for assessment {}", assessmentId, e);
            return ResponseEntity.internalServerError().body(Map.of(
                "error", "Couldn't submit the exam. Please try again."
            ));
        }
    }

    /**
     * The student's own result with the questions (program exams: first attempt; others: latest).
     * GET /api/v1/exam/{assessmentId}/my-result?userId=  (internal key required)
     */
    @GetMapping("/{assessmentId}/my-result")
    public ResponseEntity<?> myResult(@PathVariable int assessmentId,
                                      @RequestParam(required = false) String userId) {
        try {
            MyExamResultDTO result = examService.myResult(assessmentId, userId);
            return ResponseEntity.ok(result);
        } catch (ProgramException e) {
            return programError(e);
        }
    }

    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, String>> handleUnreadableBody(Exception e) {
        return ResponseEntity.badRequest().body(Map.of("error", "Invalid request body."));
    }

    /** Same error JSON as ProgramController: {error, code?, maskedEmail?}. */
    private static ResponseEntity<Map<String, Object>> programError(ProgramException e) {
        return ResponseEntity.status(e.getStatus()).body(e.toBody());
    }
}
