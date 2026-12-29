package com.rk.dashboard.model;

/**
 * One exam on a program's hall page for one student: the AssessmentDTO fields plus when it opens (opensAt, ISO-8601
 * with offset, null without a date) and whether this student may attempt it again (testers only). status is
 * "Upcoming" until opensAt (never for testers), "Attempted" once submitted, else "Not Attempted".
 */
public record ProgramAssessmentDTO(
    int id,
    String title,
    String type,
    String date,
    int duration,
    String schedule,
    String status,
    String image,
    String description,
    String college,
    String module,
    String submodule,
    String opensAt,
    boolean canReattempt
) {
    public static ProgramAssessmentDTO of(AssessmentDTO a, String status, String opensAt, boolean canReattempt) {
        return new ProgramAssessmentDTO(a.id(), a.title(), a.type(), a.date(), a.duration(), a.schedule(), status,
                a.image(), a.description(), a.college(), a.module(), a.submodule(), opensAt, canReattempt);
    }
}
