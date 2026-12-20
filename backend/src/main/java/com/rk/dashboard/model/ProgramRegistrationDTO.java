package com.rk.dashboard.model;

/** A student's registration in a program, as listed to admins. */
public record ProgramRegistrationDTO(
    String rollNumber,
    String rosterName,
    String enteredName,
    String userId,
    String registeredAt
) {}
