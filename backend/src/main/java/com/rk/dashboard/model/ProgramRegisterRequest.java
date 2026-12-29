package com.rk.dashboard.model;

import java.util.List;

/**
 * Body of POST /{code}/enter (and its alias /{code}/register). verifiedEmails are the VERIFIED email
 * addresses of the signed-in account, filled in by the Next.js server from Clerk (never by the browser).
 */
public record ProgramRegisterRequest(
    String userId,
    String rollNumber,
    String name,
    List<String> verifiedEmails
) {}
