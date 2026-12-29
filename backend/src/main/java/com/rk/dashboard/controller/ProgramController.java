package com.rk.dashboard.controller;

import com.rk.dashboard.model.ProgramAssessmentDTO;
import com.rk.dashboard.model.ProgramAdminDTO;
import com.rk.dashboard.model.ProgramCoordinatorDTO;
import com.rk.dashboard.model.ProgramCoordinatorRequest;
import com.rk.dashboard.model.ProgramExamDTO;
import com.rk.dashboard.model.ProgramLeaveRequest;
import com.rk.dashboard.model.ProgramRegisterRequest;
import com.rk.dashboard.model.ProgramRegistrationDTO;
import com.rk.dashboard.model.ProgramResultsDTO;
import com.rk.dashboard.model.ProgramStatusDTO;
import com.rk.dashboard.model.ProgramSummaryDTO;
import com.rk.dashboard.model.ProgramUpsertRequest;
import com.rk.dashboard.model.RosterImportResult;
import com.rk.dashboard.service.ProgramException;
import com.rk.dashboard.service.ProgramService;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

/**
 * Exam programs: roster-gated exam folders ("exam halls"). Every endpoint requires the internal key
 * (InternalKeyFilter); admin/coordinator authorisation is done by the Next.js BFF.
 */
@RestController
@RequestMapping("/api/v1/programs")
public class ProgramController {

    static final MediaType XLSX = MediaType.parseMediaType(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    private final ProgramService programService;

    public ProgramController(ProgramService programService) {
        this.programService = programService;
    }

    // --- Student ---
    @GetMapping
    public List<ProgramSummaryDTO> listPrograms(@RequestParam(required = false) String userId) {
        return programService.listPrograms(userId);
    }

    @GetMapping("/{code}/status/{userId}")
    public ProgramStatusDTO getStatus(@PathVariable String code, @PathVariable String userId) {
        return programService.getStatus(code, userId);
    }

    @PostMapping("/{code}/enter")
    public ProgramStatusDTO enter(@PathVariable String code, @RequestBody ProgramRegisterRequest req) {
        return programService.enter(code, req);
    }

    /** v1 alias of /enter (same body and behaviour). */
    @PostMapping("/{code}/register")
    public ProgramStatusDTO register(@PathVariable String code, @RequestBody ProgramRegisterRequest req) {
        return programService.register(code, req);
    }

    @PostMapping("/{code}/leave")
    public ProgramStatusDTO leave(@PathVariable String code, @RequestBody(required = false) ProgramLeaveRequest req) {
        return programService.leave(code, req == null ? null : req.userId());
    }

    @GetMapping("/{code}/assessments/{userId}")
    public List<ProgramAssessmentDTO> getProgramAssessments(@PathVariable String code, @PathVariable String userId) {
        return programService.getProgramAssessments(code, userId);
    }

    // --- Admin ---
    @GetMapping("/admin/all")
    public List<ProgramAdminDTO> listAllForAdmin() {
        return programService.listAllForAdmin();
    }

    @PostMapping("/admin")
    public ProgramAdminDTO upsertProgram(@RequestBody ProgramUpsertRequest req) {
        return programService.upsertProgram(req);
    }

    @PostMapping("/admin/{code}/roster")
    public RosterImportResult importRoster(@PathVariable String code, @RequestParam("file") MultipartFile file) {
        return programService.importRoster(code, file);
    }

    @GetMapping("/admin/{code}/registrations")
    public List<ProgramRegistrationDTO> listRegistrations(@PathVariable String code) {
        return programService.listRegistrations(code);
    }

    /** Frees a roll number taken by the wrong account (registration + hall session; attempts are kept). */
    @DeleteMapping("/admin/{code}/registrations")
    public Map<String, Object> removeRegistration(@PathVariable String code,
                                                  @RequestParam(required = false) String rollNumber) {
        String roll = programService.removeRegistration(code, rollNumber);
        return Map.of("removed", true, "rollNumber", roll);
    }

    // --- Coordinators (management is admin-only in the BFF) ---
    @GetMapping("/admin/{code}/coordinators")
    public List<ProgramCoordinatorDTO> listCoordinators(@PathVariable String code) {
        return programService.listCoordinators(code);
    }

    @PostMapping("/admin/{code}/coordinators")
    public List<ProgramCoordinatorDTO> addCoordinator(@PathVariable String code,
                                                      @RequestBody(required = false) ProgramCoordinatorRequest req) {
        return programService.addCoordinator(code, req == null ? null : req.email());
    }

    @DeleteMapping("/admin/{code}/coordinators")
    public List<ProgramCoordinatorDTO> removeCoordinator(@PathVariable String code,
                                                         @RequestParam(required = false) String email) {
        return programService.removeCoordinator(code, email);
    }

    @GetMapping("/coordinator/mine")
    public List<ProgramAdminDTO> programsForCoordinator(@RequestParam(name = "email", required = false) List<String> emails) {
        return programService.programsForCoordinator(emails);
    }

    // --- Reports (BFF authorises: admin OR coordinator of the program) ---
    @GetMapping("/admin/{code}/assessments")
    public List<ProgramExamDTO> listProgramExams(@PathVariable String code) {
        return programService.listProgramExams(code);
    }

    @GetMapping("/admin/{code}/results")
    public ProgramResultsDTO getResults(@PathVariable String code, @RequestParam int assessmentId) {
        return programService.getResults(code, assessmentId);
    }

    @GetMapping("/admin/{code}/reports/results.xlsx")
    public ResponseEntity<byte[]> resultsReport(@PathVariable String code, @RequestParam int assessmentId) {
        return xlsx(programService.resultsReport(code, assessmentId));
    }

    @GetMapping("/admin/{code}/reports/registrations.xlsx")
    public ResponseEntity<byte[]> registrationsReport(@PathVariable String code) {
        return xlsx(programService.studentsReport(code));
    }

    private static ResponseEntity<byte[]> xlsx(ProgramService.ReportFile file) {
        return ResponseEntity.ok()
                .contentType(XLSX)
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(file.filename()).build().toString())
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(file.content());
    }

    // --- Errors: {"error": "<message>", "code"?: "...", "maskedEmail"?: "..."} ---
    @ExceptionHandler(ProgramException.class)
    public ResponseEntity<Map<String, Object>> handleProgramException(ProgramException e) {
        return ResponseEntity.status(e.getStatus()).body(e.toBody());
    }

    @ExceptionHandler({org.springframework.web.bind.MissingServletRequestParameterException.class,
                       org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class})
    public ResponseEntity<Map<String, String>> handleBadParam(Exception e) {
        return ResponseEntity.badRequest().body(Map.of("error", "Missing or invalid request parameter."));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String, String>> handleBadRequest(IllegalArgumentException e) {
        return ResponseEntity.badRequest().body(Map.of("error", messageOf(e, "Invalid request.")));
    }

    @ExceptionHandler(org.springframework.web.multipart.support.MissingServletRequestPartException.class)
    public ResponseEntity<Map<String, String>> handleMissingFile(Exception e) {
        return ResponseEntity.badRequest().body(Map.of("error", "Upload a .xlsx or .xls file in the 'file' field."));
    }

    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, String>> handleUnreadableBody(Exception e) {
        return ResponseEntity.badRequest().body(Map.of("error", "Invalid request body."));
    }

    private static String messageOf(Exception e, String fallback) {
        return e.getMessage() == null ? fallback : e.getMessage();
    }
}
