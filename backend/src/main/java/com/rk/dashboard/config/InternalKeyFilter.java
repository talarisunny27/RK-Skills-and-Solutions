package com.rk.dashboard.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UriUtils;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Requires the shared secret header {@value #HEADER} so only the Next.js server (which holds the same key) can call
 * protected endpoints; the backend port itself is reachable from the internet. Always protected:
 * /api/v1/programs/**, and /api/v1/exam/{id}/upload, /settings and /my-result. With
 * {@code app.internal-key.protect-exam=true} also /api/v1/exam/{id}/submit, /questions and /info (off by default
 * until the frontend that sends the key is deployed).
 * Fails closed: if no key is configured, every protected request is rejected.
 */
@Component
public class InternalKeyFilter extends OncePerRequestFilter {

    static final String HEADER = "X-Internal-Key";
    private static final String PROTECTED_PREFIX = "/api/v1/programs";
    /** Exam endpoints that always need the key (admin-only or new). */
    private static final Pattern EXAM_ALWAYS = Pattern.compile("^/api/v1/exam/[^/]+/(upload|settings|my-result)$");
    /** Student exam endpoints that need the key when exam protection is switched on. */
    private static final Pattern EXAM_STUDENT = Pattern.compile("^/api/v1/exam/[^/]+/(submit|questions|info)$");
    private static final Logger log = LoggerFactory.getLogger(InternalKeyFilter.class);

    private final byte[] expectedKey;
    private final boolean protectExam;

    public InternalKeyFilter(@Value("${app.internal-key:}") String internalKey,
                             @Value("${app.internal-key.protect-exam:false}") boolean protectExam) {
        this.expectedKey = internalKey.trim().getBytes(StandardCharsets.UTF_8);
        this.protectExam = protectExam;
        if (expectedKey.length == 0) {
            log.warn("BACKEND_INTERNAL_KEY is not set: all protected requests ({}/**, exam upload/settings/my-result{}) will be rejected",
                    PROTECTED_PREFIX, protectExam ? ", exam submit/questions/info" : "");
        }
        log.info("Exam endpoint protection (internal key on exam submit/questions/info) is {}",
                protectExam ? "ON" : "OFF (set PROTECT_EXAM_ENDPOINTS=true to enable)");
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String context = request.getContextPath();
        if (uri != null && context != null && !context.isEmpty() && uri.startsWith(context)) {
            uri = uri.substring(context.length());
        }
        return !isProtectedPath(uri, protectExam);
    }

    /**
     * True for /api/v1/programs[/**] and /api/v1/exam/{id}/(upload|settings|my-result), plus
     * /api/v1/exam/{id}/(submit|questions|info) when {@code protectExam}. The raw request URI is normalised the way
     * request mapping sees it (per-segment ";params" removed, percent-decoded, empty segments dropped,
     * case-insensitive) so encoded or padded variants of a protected path can't skip the check.
     */
    static boolean isProtectedPath(String rawUri, boolean protectExam) {
        String path = normalize(rawUri);
        if (path.equals(PROTECTED_PREFIX) || path.startsWith(PROTECTED_PREFIX + "/")) return true;
        if (EXAM_ALWAYS.matcher(path).matches()) return true;
        return protectExam && EXAM_STUDENT.matcher(path).matches();
    }

    static String normalize(String rawUri) {
        if (rawUri == null) return "";
        Deque<String> segments = new ArrayDeque<>();
        for (String segment : rawUri.split("/")) {
            int semicolon = segment.indexOf(';');
            String s = semicolon >= 0 ? segment.substring(0, semicolon) : segment;
            try {
                s = UriUtils.decode(s, StandardCharsets.UTF_8);
            } catch (IllegalArgumentException e) {
                // malformed escape: keep the raw text (still compared below)
            }
            if (s.isEmpty() || s.equals(".")) continue;
            if (s.equals("..")) {
                segments.pollLast();
                continue;
            }
            segments.addLast(s);
        }
        StringBuilder out = new StringBuilder();
        for (String s : segments) out.append('/').append(s);
        return out.toString().toLowerCase(Locale.ROOT);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String provided = request.getHeader(HEADER);
        if (expectedKey.length > 0 && provided != null
                && MessageDigest.isEqual(expectedKey, provided.trim().getBytes(StandardCharsets.UTF_8))) {
            chain.doFilter(request, response);
            return;
        }
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setContentType("application/json");
        response.getWriter().write("{\"error\":\"Forbidden\"}");
    }
}
