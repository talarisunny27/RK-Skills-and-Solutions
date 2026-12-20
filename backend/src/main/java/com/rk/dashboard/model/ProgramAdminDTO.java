package com.rk.dashboard.model;

/** Exam program as an admin manages it, with roster and registration counts. */
public record ProgramAdminDTO(
    String code,
    String name,
    String description,
    String rollPattern,
    String rollExample,
    boolean active,
    int rosterSize,
    int registered,
    String createdAt
) {}
