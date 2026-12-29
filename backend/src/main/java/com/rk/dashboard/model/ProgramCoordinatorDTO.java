package com.rk.dashboard.model;

/** A person (by email) allowed to view one program's reports. */
public record ProgramCoordinatorDTO(
    String email,
    String addedAt
) {}
