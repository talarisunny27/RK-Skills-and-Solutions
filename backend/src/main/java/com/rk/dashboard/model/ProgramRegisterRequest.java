package com.rk.dashboard.model;

public record ProgramRegisterRequest(
    String userId,
    String rollNumber,
    String name
) {}
