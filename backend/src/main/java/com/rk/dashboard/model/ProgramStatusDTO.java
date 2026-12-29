package com.rk.dashboard.model;

/**
 * The signed-in student's registration and exam-hall session in one program (name = the name the
 * student entered). hallOpen is true only while the student is registered and inside the hall.
 */
public record ProgramStatusDTO(
    String programCode,
    boolean registered,
    String rollNumber,
    String name,
    String registeredAt,
    boolean hallOpen
) {
    public static ProgramStatusDTO notRegistered(String programCode) {
        return new ProgramStatusDTO(programCode, false, null, null, null, false);
    }
}
