package com.rk.dashboard.service;

/** A user-facing failure of an exam-program operation, carrying the HTTP status to return. */
public class ProgramException extends RuntimeException {

    private final int status;

    public ProgramException(int status, String message) {
        super(message);
        this.status = status;
    }

    public int getStatus() {
        return status;
    }
}
