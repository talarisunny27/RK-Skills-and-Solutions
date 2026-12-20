package com.rk.dashboard.model;

/** One roster entry of a program (roll number already normalised). */
public record ProgramStudentRow(
    String rollNumber,
    String name,
    String email,
    String branch,
    String year,
    String batch
) {}
