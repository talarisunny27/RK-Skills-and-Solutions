import { NextResponse } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders, readResponsePreview } from "@/app/lib/server-api";

const CODE_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;
const ERROR_CODE_PATTERN = /^[A-Z_]{1,40}$/;
const MAX_ROLL_LENGTH = 64;
const MAX_NAME_LENGTH = 150;
const GENERIC_ERROR = "Couldn't open the exam hall right now. Please try again.";

/**
 * Enter a program's exam hall: roll number + name (from the body) and the signed-in account's
 * VERIFIED email addresses (read from Clerk on the server, never from the request body).
 */
export async function POST(
    req: Request,
    { params }: { params: Promise<{ code: string }> }
) {
    try {
        const { code } = await params;
        if (!CODE_PATTERN.test(code)) {
            return NextResponse.json({ error: "Invalid program code." }, { status: 400 });
        }

        const { userId } = await auth();
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        let body: any;
        try {
            body = await req.json();
        } catch {
            return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
        }

        const rollNumber = typeof body?.rollNumber === "string" ? body.rollNumber.trim() : "";
        const name = typeof body?.name === "string" ? body.name.trim() : "";
        if (!rollNumber) return NextResponse.json({ error: "Enter your college roll number." }, { status: 400 });
        if (!name) return NextResponse.json({ error: "Enter your name." }, { status: 400 });
        if (rollNumber.length > MAX_ROLL_LENGTH) {
            return NextResponse.json({ error: "That roll number is too long." }, { status: 400 });
        }
        if (name.length > MAX_NAME_LENGTH) {
            return NextResponse.json({ error: "That name is too long." }, { status: 400 });
        }

        // Verified emails come from Clerk's Backend API (fresh, not the possibly stale session token).
        const client = await clerkClient();
        const user = await client.users.getUser(userId);
        const verifiedEmails = user.emailAddresses
            .filter((e) => e.verification?.status === "verified")
            .map((e) => e.emailAddress);

        // userId always comes from the Clerk session, never from the request body.
        const response = await fetch(
            backendUrl(`/api/v1/programs/${encodeURIComponent(code)}/enter`),
            {
                method: "POST",
                headers: internalHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify({ userId, rollNumber, name, verifiedEmails }),
                cache: "no-store",
            }
        );

        if (response.ok) return NextResponse.json(await response.json());

        if (response.status < 500) {
            const text = await response.text().catch(() => "");
            const out: { error: string; code?: string; maskedEmail?: string } = {
                error: "Couldn't enter the exam hall. Check your details and try again.",
            };
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed?.error === "string" && parsed.error) out.error = parsed.error;
                if (typeof parsed?.code === "string" && ERROR_CODE_PATTERN.test(parsed.code)) out.code = parsed.code;
                if (typeof parsed?.maskedEmail === "string" && parsed.maskedEmail.length <= 320) {
                    out.maskedEmail = parsed.maskedEmail;
                }
            } catch { /* non-JSON body */ }
            return NextResponse.json(out, { status: response.status });
        }

        console.error(`[api/programs/enter] backend returned ${response.status}:`, await readResponsePreview(response));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error) {
        console.error("[api/programs/enter] request failed:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
