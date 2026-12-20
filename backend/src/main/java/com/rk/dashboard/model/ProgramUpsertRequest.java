package com.rk.dashboard.model;

/** Admin create/update of a program, keyed by code. A null {@code active} keeps the current value (true for new programs). */
public record ProgramUpsertRequest(
    String code,
    String name,
    String description,
    String rollPattern,
    String rollExample,
    Boolean active
) {}
