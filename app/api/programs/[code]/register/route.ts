import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders, readResponsePreview } from "@/app/lib/server-api";

const CODE_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;
const MAX_ROLL_LENGTH = 64;
const MAX_NAME_LENGTH = 150;
const GENERIC_ERROR = "Couldn't complete your registration right now. Please try again.";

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

        // userId always comes from the Clerk session, never from the request body.
        const response = await fetch(
            backendUrl(`/api/v1/programs/${encodeURIComponent(code)}/register`),
            {
                method: "POST",
                headers: internalHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify({ userId, rollNumber, name }),
                cache: "no-store",
            }
        );

        if (response.ok) return NextResponse.json(await response.json());

        if (response.status < 500) {
            const text = await response.text().catch(() => "");
            let message = "Registration failed. Check your details and try again.";
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed?.error === "string" && parsed.error) message = parsed.error;
            } catch { /* non-JSON body */ }
            return NextResponse.json({ error: message }, { status: response.status });
        }

        console.error(`[api/programs/register] backend returned ${response.status}:`, await readResponsePreview(response));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error) {
        console.error("[api/programs/register] request failed:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
