package com.rk.dashboard.service;

import com.rk.dashboard.model.ProgramRegisterRequest;
import com.rk.dashboard.model.ProgramStatusDTO;
import com.rk.dashboard.model.ProgramStudentRow;
import com.rk.dashboard.repository.AssessmentRepository;
import com.rk.dashboard.repository.ExamRepository;
import com.rk.dashboard.repository.ProgramRepository;
import com.rk.dashboard.repository.ProgramRepository.ProgramRow;
import com.rk.dashboard.repository.ProgramRepository.RegistrationRow;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/** Hall entry (incl. moving a roll number to its verified owner) and the admin "free a roll number" action, with mocked repositories. */
class ProgramEnterTest {

    private static final String CODE = "GPREC";
    private static final String ROLL = "259XA01234";
    private static final String EMAIL = "259xa01234@gprec.ac.in";

    private ProgramRepository repo;
    private ProgramService service;

    @BeforeEach
    void setUp() {
        repo = mock(ProgramRepository.class);
        service = new ProgramService(repo, mock(AssessmentRepository.class), mock(ExamRepository.class));
        when(repo.findProgram(CODE)).thenReturn(Optional.of(new ProgramRow(CODE, "ITCA, GPREC Exam Hall", null, null, null, true, null)));
        when(repo.findStudent(CODE, ROLL)).thenReturn(Optional.of(new ProgramStudentRow(ROLL, "Ravi Kumar", EMAIL, "CSE", "3", "B1")));
        when(repo.findAliases(anyString(), anyString())).thenReturn(List.of());
        when(repo.findRegistrationByUser(anyString(), anyString())).thenReturn(Optional.empty());
        when(repo.findRegistrationByRoll(anyString(), anyString())).thenReturn(Optional.empty());
    }

    private static ProgramRegisterRequest enter(String userId, List<String> verified) {
        return new ProgramRegisterRequest(userId, " 259xa01234 ", "ravi kumar", verified);
    }

    private static RegistrationRow reg(String userId) {
        return new RegistrationRow(ROLL, userId, "Ravi Kumar", "2026-12-21T10:00+05:30");
    }

    @Test
    void firstEntryRegistersAndOpensTheHall() {
        when(repo.insertRegistration(CODE, ROLL, "u1", "ravi kumar")).thenReturn(1);
        when(repo.findRegistrationByUser(CODE, "u1")).thenReturn(Optional.empty(), Optional.of(reg("u1")));

        ProgramStatusDTO status = service.enter(CODE, enter("u1", List.of("someone@gmail.com", " 259XA01234@GPREC.AC.IN")));

        assertTrue(status.registered());
        assertTrue(status.hallOpen());
        assertEquals(ROLL, status.rollNumber());
        verify(repo).openHall(CODE, "u1", ROLL, EMAIL);
        verify(repo, never()).transferRegistration(any(), any(), any(), any(), any());
    }

    @Test
    void verifiedOwnerTakesBackARollRegisteredByAnotherAccount() {
        when(repo.findRegistrationByRoll(CODE, ROLL)).thenReturn(Optional.of(reg("impostor")));
        when(repo.transferRegistration(CODE, ROLL, "impostor", "owner", "ravi kumar")).thenReturn(true);
        when(repo.findRegistrationByUser(CODE, "owner")).thenReturn(Optional.empty(), Optional.of(reg("owner")));

        ProgramStatusDTO status = service.enter(CODE, enter("owner", List.of(EMAIL)));

        assertTrue(status.registered());
        assertTrue(status.hallOpen());
        verify(repo).transferRegistration(CODE, ROLL, "impostor", "owner", "ravi kumar");
        verify(repo, never()).insertRegistration(any(), any(), any(), any());
        verify(repo).openHall(CODE, "owner", ROLL, EMAIL);
    }

    @Test
    void transferThatLosesARaceIsRollTaken() {
        when(repo.findRegistrationByRoll(CODE, ROLL)).thenReturn(Optional.of(reg("impostor")));
        when(repo.transferRegistration(CODE, ROLL, "impostor", "owner", "ravi kumar")).thenReturn(false);

        ProgramException e = assertThrows(ProgramException.class, () -> service.enter(CODE, enter("owner", List.of(EMAIL))));

        assertEquals(409, e.getStatus());
        assertEquals(ProgramService.ROLL_TAKEN, e.getMessage());
        verify(repo, never()).openHall(any(), any(), any(), any());
    }

    @Test
    void transferRolledBackByAConflictIsRollTaken() {
        when(repo.findRegistrationByRoll(CODE, ROLL)).thenReturn(Optional.of(reg("impostor")));
        when(repo.transferRegistration(CODE, ROLL, "impostor", "owner", "ravi kumar"))
                .thenThrow(new ProgramRepository.TransferConflict());

        ProgramException e = assertThrows(ProgramException.class, () -> service.enter(CODE, enter("owner", List.of(EMAIL))));

        assertEquals(409, e.getStatus());
        assertEquals(ProgramService.ROLL_TAKEN, e.getMessage());
        verify(repo, never()).openHall(any(), any(), any(), any());
    }

    @Test
    void accountWithoutTheVerifiedEmailCannotTakeARollAndSeesTheMaskedEmail() {
        when(repo.findRegistrationByRoll(CODE, ROLL)).thenReturn(Optional.of(reg("owner")));

        ProgramException e = assertThrows(ProgramException.class,
                () -> service.enter(CODE, enter("impostor", List.of("impostor@gmail.com"))));

        assertEquals(403, e.getStatus());
        assertEquals(ProgramException.EMAIL_VERIFICATION_REQUIRED, e.getCode());
        assertEquals("25*******4@gprec.ac.in", e.getMaskedEmail());
        verify(repo, never()).transferRegistration(any(), any(), any(), any(), any());
        verify(repo, never()).openHall(any(), any(), any(), any());
    }

    @Test
    void accountRegisteredWithADifferentRollStillGets409() {
        when(repo.findRegistrationByUser(CODE, "u1"))
                .thenReturn(Optional.of(new RegistrationRow("259XA09999", "u1", "Someone", null)));

        ProgramException e = assertThrows(ProgramException.class, () -> service.enter(CODE, enter("u1", List.of(EMAIL))));

        assertEquals(409, e.getStatus());
        assertTrue(e.getMessage().contains("259XA09999"));
        verify(repo, never()).transferRegistration(any(), any(), any(), any(), any());
    }

    @Test
    void reEntryOfTheSameAccountDoesNotTransfer() {
        when(repo.findRegistrationByUser(CODE, "u1")).thenReturn(Optional.of(reg("u1")));
        when(repo.findRegistrationByRoll(CODE, ROLL)).thenReturn(Optional.of(reg("u1")));

        ProgramStatusDTO status = service.enter(CODE, enter("u1", List.of(EMAIL)));

        assertTrue(status.hallOpen());
        verify(repo, never()).transferRegistration(any(), any(), any(), any(), any());
        verify(repo, never()).insertRegistration(any(), any(), any(), any());
        verify(repo).openHall(CODE, "u1", ROLL, EMAIL);
    }

    @Test
    void noEmailOnRecordIsReportedBeforeAnyTransfer() {
        when(repo.findStudent(CODE, ROLL)).thenReturn(Optional.of(new ProgramStudentRow(ROLL, "Ravi Kumar", null, null, null, null)));
        when(repo.findRegistrationByRoll(CODE, ROLL)).thenReturn(Optional.of(reg("other")));

        ProgramException e = assertThrows(ProgramException.class, () -> service.enter(CODE, enter("u1", List.of(EMAIL))));

        assertEquals(ProgramException.NO_EMAIL_ON_RECORD, e.getCode());
        verify(repo, never()).transferRegistration(any(), any(), any(), any(), any());
    }

    // ── Admin: free a roll number ─────────────────────────────────────────
    @Test
    void adminRemovesARegistrationByNormalisedRoll() {
        when(repo.deleteRegistrationByRoll(CODE, ROLL)).thenReturn(Optional.of(reg("impostor")));

        assertEquals(ROLL, service.removeRegistration("gprec", " 259xa 01234 "));
        verify(repo).deleteRegistrationByRoll(CODE, ROLL);
    }

    @Test
    void removingAnUnregisteredRollIs404() {
        when(repo.deleteRegistrationByRoll(CODE, ROLL)).thenReturn(Optional.empty());

        ProgramException e = assertThrows(ProgramException.class, () -> service.removeRegistration(CODE, ROLL));
        assertEquals(404, e.getStatus());
        assertEquals(errorBody(ProgramService.NO_REGISTRATION_FOR_ROLL), e.toBody());
    }

    @Test
    void removingWithBlankRollIs400AndUnknownProgramIs404() {
        assertEquals(400, assertThrows(ProgramException.class, () -> service.removeRegistration(CODE, "  ")).getStatus());
        assertEquals(404, assertThrows(ProgramException.class, () -> service.removeRegistration("NOPE", ROLL)).getStatus());
    }

    private static java.util.Map<String, Object> errorBody(String message) {
        return java.util.Map.of("error", message);
    }
}
