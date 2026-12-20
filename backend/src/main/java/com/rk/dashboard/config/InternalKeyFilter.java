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

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Requires the shared secret header {@value #HEADER} on /api/v1/programs/** so only the Next.js server
 * (which holds the same key) can call those endpoints; the backend port itself is reachable from the internet.
 * Fails closed: if no key is configured, every programs request is rejected.
 */
@Component
public class InternalKeyFilter extends OncePerRequestFilter {

    static final String HEADER = "X-Internal-Key";
    private static final String PROTECTED_PREFIX = "/api/v1/programs";
    private static final Logger log = LoggerFactory.getLogger(InternalKeyFilter.class);

    private final byte[] expectedKey;

    public InternalKeyFilter(@Value("${app.internal-key:}") String internalKey) {
        this.expectedKey = internalKey.trim().getBytes(StandardCharsets.UTF_8);
        if (expectedKey.length == 0) {
            log.warn("BACKEND_INTERNAL_KEY is not set: all {}/** requests will be rejected", PROTECTED_PREFIX);
        }
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        return !(path.equals(PROTECTED_PREFIX) || path.startsWith(PROTECTED_PREFIX + "/"));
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
