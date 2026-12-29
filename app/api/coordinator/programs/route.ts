import { NextRequest, NextResponse } from "next/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import { getProgramAccess, GENERIC_ERROR, networkError, ProgramAccessError } from "@/app/lib/program-access";
import type { ProgramAdmin } from "@/app/lib/programs";

const LABEL = "coordinator/programs";

/**
 * Exam halls whose reports the signed-in user can view: admins see all, coordinators their own, others [].
 * Default response: ProgramAdmin[]. With `?withAccess=1`: `{ programs: ProgramAdmin[], isAdmin: boolean }`,
 * so the reports page can show admin-only actions (the BFF still enforces them).
 */
export async function GET(req: NextRequest) {
    try {
        let access;
        try {
            access = await getProgramAccess();
        } catch (error) {
            if (!(error instanceof ProgramAccessError)) console.error(`[${LABEL}] error:`, error);
            return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
        }

        if (!access.userId) return NextResponse.json({ error: "Please sign in." }, { status: 401 });

        let programs: ProgramAdmin[] = access.coordinatorPrograms;
        if (access.isAdmin) {
            const res = await fetch(backendUrl("/api/v1/programs/admin/all"), {
                cache: "no-store",
                headers: internalHeaders(),
            });
            const text = await res.text().catch(() => "");
            if (!res.ok) {
                if (res.status >= 400 && res.status < 500) {
                    let message = "Request failed.";
                    try {
                        const data = JSON.parse(text);
                        if (typeof data?.error === "string" && data.error) message = data.error;
                    } catch {
                        // non-JSON body
                    }
                    return NextResponse.json({ error: message }, { status: res.status });
                }
                console.error(`[${LABEL}] backend failed with ${res.status}:`, text.slice(0, 500));
                return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
            }
            let data: unknown = null;
            try {
                data = text ? JSON.parse(text) : null;
            } catch {
                data = null;
            }
            programs = Array.isArray(data) ? data : [];
        }

        if (req.nextUrl.searchParams.get("withAccess") === "1") {
            return NextResponse.json({ programs, isAdmin: access.isAdmin }, { status: 200 });
        }
        return NextResponse.json(programs, { status: 200 });
    } catch (error) {
        return networkError(error, LABEL);
    }
}
