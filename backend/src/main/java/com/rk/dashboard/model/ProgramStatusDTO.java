package com.rk.dashboard.model;

/** The signed-in student's registration in one program (name = the name the student entered). */
public record ProgramStatusDTO(
    String programCode,
    boolean registered,
    String rollNumber,
    String name,
    String registeredAt
) {
    public static ProgramStatusDTO notRegistered(String programCode) {
        return new ProgramStatusDTO(programCode, false, null, null, null);
    }
}
