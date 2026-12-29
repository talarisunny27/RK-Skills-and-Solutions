package com.rk.dashboard.service;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * A user-facing failure of an exam-program operation, carrying the HTTP status to return and, for some
 * failures, a machine-readable {@code code} (see ProgramErrorCode in app/lib/programs.ts) and a masked email.
 */
public class ProgramException extends RuntimeException {

    public static final String EMAIL_VERIFICATION_REQUIRED = "EMAIL_VERIFICATION_REQUIRED";
    public static final String NO_EMAIL_ON_RECORD = "NO_EMAIL_ON_RECORD";
    public static final String HALL_LOCKED = "HALL_LOCKED";
    public static final String ALREADY_SUBMITTED = "ALREADY_SUBMITTED";
    public static final String EXAM_NOT_OPEN = "EXAM_NOT_OPEN";

    private final int status;
    private final String code;
    private final String maskedEmail;

    public ProgramException(int status, String message) {
        this(status, message, null, null);
    }

    public ProgramException(int status, String message, String code) {
        this(status, message, code, null);
    }

    public ProgramException(int status, String message, String code, String maskedEmail) {
        super(message);
        this.status = status;
        this.code = code;
        this.maskedEmail = maskedEmail;
    }

    public int getStatus() {
        return status;
    }

    public String getCode() {
        return code;
    }

    public String getMaskedEmail() {
        return maskedEmail;
    }

    /** Error JSON body: {@code {error, code?, maskedEmail?}} with null fields omitted. */
    public Map<String, Object> toBody() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("error", getMessage() == null ? "Request failed." : getMessage());
        if (code != null) body.put("code", code);
        if (maskedEmail != null) body.put("maskedEmail", maskedEmail);
        return body;
    }
}
