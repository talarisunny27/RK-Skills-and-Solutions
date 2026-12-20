package com.rk.dashboard.controller;

import com.rk.dashboard.model.AssessmentDTO;
import com.rk.dashboard.model.ProgramAdminDTO;
import com.rk.dashboard.model.ProgramRegisterRequest;
import com.rk.dashboard.model.ProgramRegistrationDTO;
import com.rk.dashboard.model.ProgramStatusDTO;
import com.rk.dashboard.model.ProgramSummaryDTO;
import com.rk.dashboard.model.ProgramUpsertRequest;
import com.rk.dashboard.model.RosterImportResult;
import com.rk.dashboard.service.ProgramException;
import com.rk.dashboard.service.ProgramService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

/**
 * Exam programs: roster-gated exam folders. Admin endpoints are protected by the Next.js BFF
 * (admin role check), like the rest of the backend's admin endpoints.
 */
@RestController
@RequestMapping("/api/v1/programs")
public class ProgramController {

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

    @PostMapping("/{code}/register")
    public ProgramStatusDTO register(@PathVariable String code, @RequestBody ProgramRegisterRequest req) {
        return programService.register(code, req);
    }

    @GetMapping("/{code}/assessments/{userId}")
    public List<AssessmentDTO> getProgramAssessments(@PathVariable String code, @PathVariable String userId) {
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

    // --- Errors: always {"error": "<message>"} ---
    @ExceptionHandler(ProgramException.class)
    public ResponseEntity<Map<String, String>> handleProgramException(ProgramException e) {
        return ResponseEntity.status(e.getStatus()).body(Map.of("error", messageOf(e, "Request failed.")));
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
