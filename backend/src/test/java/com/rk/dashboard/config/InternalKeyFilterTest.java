package com.rk.dashboard.config;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.junit.jupiter.api.Assertions.*;

/** Which paths need the internal key (no Spring context). */
class InternalKeyFilterTest {

    private static boolean prot(String path) {
        return InternalKeyFilter.isProtectedPath(path, false);
    }

    @Test
    void programsPathsAreProtected() {
        assertTrue(prot("/api/v1/programs"));
        assertTrue(prot("/api/v1/programs/ITCA/enter"));
        assertTrue(prot("/api/v1/programs/admin/ITCA/reports/results.xlsx"));
    }

    @Test
    void examUploadIsProtected() {
        assertTrue(prot("/api/v1/exam/12/upload"));
        assertTrue(prot("/api/v1/exam/12/upload/"));
    }

    @Test
    void encodedOrPaddedVariantsAreProtected() {
        assertTrue(prot("/api/v1/exam/12/%75pload"));
        assertTrue(prot("/api/v1/exam/12/upload;jsessionid=x"));
        assertTrue(prot("//api/v1//exam/12/upload"));
        assertTrue(prot("/api/v1/exam/12/x/../upload"));
        assertTrue(prot("/api/v1/%70rograms/ITCA/status/u"));
        assertTrue(prot("/api/v1/programs;x=y/ITCA"));
    }

    @Test
    void studentExamEndpointsAreOpenWhileTheSwitchIsOff() {
        assertFalse(prot("/api/v1/exam/12/questions"));
        assertFalse(prot("/api/v1/exam/12/submit"));
        assertFalse(prot("/api/v1/exam/12/info"));
        assertFalse(prot("/api/v1/assessments"));
        assertFalse(prot("/api/v1/programsx"));
        assertFalse(prot(null));
    }

    @Test
    void settingsAndMyResultAreAlwaysProtected() {
        for (boolean protectExam : new boolean[]{false, true}) {
            assertTrue(InternalKeyFilter.isProtectedPath("/api/v1/exam/12/settings", protectExam));
            assertTrue(InternalKeyFilter.isProtectedPath("/api/v1/exam/12/my-result", protectExam));
            assertTrue(InternalKeyFilter.isProtectedPath("/api/v1/exam/12/%6Dy-result;x=1", protectExam));
            assertTrue(InternalKeyFilter.isProtectedPath("/api/v1/exam/12/upload", protectExam));
            assertTrue(InternalKeyFilter.isProtectedPath("/api/v1/programs/ITCA", protectExam));
        }
    }

    @Test
    void studentExamEndpointsAreProtectedWhenTheSwitchIsOn() {
        assertTrue(InternalKeyFilter.isProtectedPath("/api/v1/exam/12/submit", true));
        assertTrue(InternalKeyFilter.isProtectedPath("/api/v1/exam/12/questions", true));
        assertTrue(InternalKeyFilter.isProtectedPath("/api/v1/exam/12/info", true));
        assertTrue(InternalKeyFilter.isProtectedPath("//api/v1/exam/12/%73ubmit/", true));
        assertTrue(InternalKeyFilter.isProtectedPath("/api/v1/exam/12/x/../questions;jsessionid=1", true));
        assertFalse(InternalKeyFilter.isProtectedPath("/api/v1/assessments", true));
        assertFalse(InternalKeyFilter.isProtectedPath("/api/v1/exam/12/other", true));
    }

    // ── The filter itself ─────────────────────────────────────────────────
    private static int run(InternalKeyFilter filter, String method, String uri, String key) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest(method, uri);
        if (key != null) req.addHeader(InternalKeyFilter.HEADER, key);
        MockHttpServletResponse res = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();
        filter.doFilter(req, res, chain);
        return chain.getRequest() == null ? res.getStatus() : 200;   // 200 = passed through
    }

    @Test
    void filterWithSwitchOffLetsStudentExamCallsThroughWithoutKey() throws Exception {
        InternalKeyFilter filter = new InternalKeyFilter("secret", false);
        assertEquals(200, run(filter, "POST", "/api/v1/exam/5/submit", null));
        assertEquals(200, run(filter, "GET", "/api/v1/exam/5/questions", null));
        assertEquals(200, run(filter, "GET", "/api/v1/exam/5/info", null));
        assertEquals(403, run(filter, "GET", "/api/v1/exam/5/my-result", null));
        assertEquals(403, run(filter, "PUT", "/api/v1/exam/5/settings", "wrong"));
        assertEquals(200, run(filter, "PUT", "/api/v1/exam/5/settings", "secret"));
        assertEquals(403, run(filter, "GET", "/api/v1/programs", null));
    }

    @Test
    void filterWithSwitchOnRequiresKeyForStudentExamCalls() throws Exception {
        InternalKeyFilter filter = new InternalKeyFilter("secret", true);
        assertEquals(403, run(filter, "POST", "/api/v1/exam/5/submit", null));
        assertEquals(403, run(filter, "GET", "/api/v1/exam/5/questions", "nope"));
        assertEquals(403, run(filter, "GET", "/api/v1/exam/5/info", null));
        assertEquals(200, run(filter, "POST", "/api/v1/exam/5/submit", "secret"));
        assertEquals(200, run(filter, "GET", "/api/v1/exam/5/questions", " secret "));
        assertEquals(200, run(filter, "GET", "/api/v1/assessments", null));
    }

    @Test
    void filterWithoutConfiguredKeyRejectsEveryProtectedCall() throws Exception {
        InternalKeyFilter filter = new InternalKeyFilter("", true);
        assertEquals(403, run(filter, "POST", "/api/v1/exam/5/submit", ""));
        assertEquals(403, run(filter, "GET", "/api/v1/exam/5/my-result", "anything"));
        assertEquals(200, run(filter, "GET", "/api/v1/assessments", null));
    }
}
