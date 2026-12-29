import "server-only";

import { NextResponse } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import type { ProgramAdmin } from "@/app/lib/programs";

// Who may view an exam hall's (program's) reports: portal admins, or coordinators whose
// VERIFIED Clerk email is on the program's coordinator list.

export const GENERIC_ERROR = "Something went wrong while talking to the server. Please try again.";
export const NO_ACCESS_ERROR = "You don't have access to this exam hall's reports.";
/** Path-param check used by all program BFF routes. */
export const CODE_PARAM_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;
export const ID_PARAM_PATTERN = /^\d{1,18}$/;

export interface ProgramAccess {
    userId: string | null;
    isAdmin: boolean;
    verifiedEmails: string[];
    /** Uppercased program codes this user coordinates. Not looked up for admins (they can view all). */
    coordinatorOf: string[];
    /** The programs behind `coordinatorOf`, as the backend returned them. */
    coordinatorPrograms: ProgramAdmin[];
}

/** Thrown when the backend can't answer the coordinator lookup; routes map it to 502. */
export class ProgramAccessError extends Error {}

/** Same role check (incl. the dev bypass) as checkAdmin() in app/api/admin/programs/route.ts. */
function roleIsAdmin(sessionClaims: unknown): boolean {
    const role = ((sessionClaims as any)?.metadata as any)?.role || (sessionClaims as any)?.publicMetadata?.role;
    if (!role && process.env.NODE_ENV === "development") return true; // Bypass in dev if no role
    return role === "admin";
}

/**
 * Resolve the signed-in user's access to program reports.
 * `code` is optional and only lets admins skip the coordinator lookup entirely.
 */
export async function getProgramAccess(code?: string): Promise<ProgramAccess> {
    const { userId, sessionClaims } = await auth();
    if (!userId) {
        return { userId: null, isAdmin: false, verifiedEmails: [], coordinatorOf: [], coordinatorPrograms: [] };
    }

    const isAdmin = roleIsAdmin(sessionClaims);

    const user = await (await clerkClient()).users.getUser(userId);
    const verifiedEmails = Array.from(
        new Set(
            user.emailAddresses
                .filter(e => e.verification?.status === "verified")
                .map(e => e.emailAddress.trim().toLowerCase())
                .filter(Boolean)
        )
    );

    // Admins can view every program; the lookup would only cost a round trip.
    if (isAdmin || verifiedEmails.length === 0) {
        return { userId, isAdmin, verifiedEmails, coordinatorOf: [], coordinatorPrograms: [] };
    }

    const query = verifiedEmails.map(e => `email=${encodeURIComponent(e)}`).join("&");
    let res: Response;
    try {
        res = await fetch(backendUrl(`/api/v1/programs/coordinator/mine?${query}`), {
            cache: "no-store",
            headers: internalHeaders(),
        });
    } catch (error) {
        console.error("[program-access] coordinator lookup failed:", error);
        throw new ProgramAccessError("Coordinator lookup failed");
    }
    if (!res.ok) {
        const text = await res.text().catch(() => "");
        console.error(`[program-access] coordinator lookup failed with ${res.status}:`, text.slice(0, 500));
        throw new ProgramAccessError("Coordinator lookup failed");
    }

    const data = await res.json().catch(() => null);
    const coordinatorPrograms: ProgramAdmin[] = Array.isArray(data) ? data : [];
    const coordinatorOf = coordinatorPrograms
        .map(p => (typeof p?.code === "string" ? p.code.toUpperCase() : ""))
        .filter(Boolean);

    return { userId, isAdmin, verifiedEmails, coordinatorOf, coordinatorPrograms };
}

export function canViewProgram(access: ProgramAccess, code: string): boolean {
    if (!access.userId) return false;
    return access.isAdmin || access.coordinatorOf.includes(code.trim().toUpperCase());
}

/**
 * Validate the `code` path param and check the signed-in user may view that program.
 * Returns the normalized (uppercased) code, or a ready error response.
 */
export async function authorizeProgramView(
    rawCode: string
): Promise<{ ok: true; code: string; access: ProgramAccess } | { ok: false; response: NextResponse }> {
    if (!CODE_PARAM_PATTERN.test(rawCode || "")) {
        return { ok: false, response: NextResponse.json({ error: "Invalid program code." }, { status: 400 }) };
    }
    const code = rawCode.toUpperCase();

    let access: ProgramAccess;
    try {
        access = await getProgramAccess(code);
    } catch (error) {
        if (!(error instanceof ProgramAccessError)) console.error("[program-access] error:", error);
        return { ok: false, response: NextResponse.json({ error: GENERIC_ERROR }, { status: 502 }) };
    }

    if (!access.userId) {
        return { ok: false, response: NextResponse.json({ error: "Please sign in." }, { status: 401 }) };
    }
    if (!canViewProgram(access, code)) {
        return { ok: false, response: NextResponse.json({ error: NO_ACCESS_ERROR }, { status: 403 }) };
    }
    return { ok: true, code, access };
}

/** Pass 2xx/4xx JSON through (with `error`, `code`, `maskedEmail`); hide 5xx details from the client. */
export async function relayJson(res: Response, label: string, emptyValue: unknown = {}): Promise<NextResponse> {
    const text = await res.text().catch(() => "");
    let data: any = null;
    try {
        data = text ? JSON.parse(text) : null;
    } catch {
        data = null;
    }

    if (res.ok) return NextResponse.json(data ?? emptyValue, { status: res.status });

    if (res.status >= 400 && res.status < 500) {
        const body: Record<string, unknown> = {
            error: typeof data?.error === "string" && data.error ? data.error : "Request failed.",
        };
        if (typeof data?.code === "string") body.code = data.code;
        if (typeof data?.maskedEmail === "string") body.maskedEmail = data.maskedEmail;
        return NextResponse.json(body, { status: res.status });
    }

    console.error(`[${label}] backend failed with ${res.status}:`, text.slice(0, 500));
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
}

/** Stream a file (e.g. an .xlsx report) through, keeping content-type and content-disposition. */
export async function relayFile(res: Response, label: string): Promise<NextResponse> {
    if (res.ok && res.body) {
        const headers = new Headers();
        headers.set(
            "Content-Type",
            res.headers.get("content-type") || "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        const disposition = res.headers.get("content-disposition");
        if (disposition) headers.set("Content-Disposition", disposition);
        const length = res.headers.get("content-length");
        if (length) headers.set("Content-Length", length);
        headers.set("Cache-Control", "no-store");
        return new NextResponse(res.body, { status: res.status, headers });
    }
    return relayJson(res, label);
}

export function networkError(error: unknown, label: string): NextResponse {
    console.error(`[${label}] error:`, error);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
}
