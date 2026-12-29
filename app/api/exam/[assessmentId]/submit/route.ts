import { NextResponse, NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders, readResponsePreview } from "@/app/lib/server-api";

const ID_PATTERN = /^\d+$/;
const ERROR_CODE_PATTERN = /^[A-Z_]{1,40}$/;
const GENERIC_ERROR = "Couldn't submit the exam. Please try again.";

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ assessmentId: string }> }
) {
    try {
        const { assessmentId } = await params;
        if (!ID_PATTERN.test(assessmentId)) {
            return NextResponse.json({ error: "Invalid assessment id." }, { status: 400 });
        }

        const { userId } = await auth();
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        let body: any;
        try {
            body = await req.json();
        } catch {
            return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
        }
        const answers = body && typeof body.answers === "object" && !Array.isArray(body.answers) ? body.answers : {};

        // userId always comes from the Clerk session, never from the request body.
        const response = await fetch(backendUrl(`/api/v1/exam/${encodeURIComponent(assessmentId)}/submit`), {
            method: "POST",
            headers: internalHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ answers, userId }),
            cache: "no-store",
        });

        if (response.ok) return NextResponse.json(await response.json());

        // 4xx (e.g. 409 ALREADY_SUBMITTED, 403 not registered) are meant for the student: pass them through.
        if (response.status < 500) {
            const text = await response.text().catch(() => "");
            const out: { error: string; code?: string } = {
                error: response.status === 404 ? "Exam not found." : GENERIC_ERROR,
            };
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed?.error === "string" && parsed.error) out.error = parsed.error;
                if (typeof parsed?.code === "string" && ERROR_CODE_PATTERN.test(parsed.code)) out.code = parsed.code;
            } catch { /* non-JSON body */ }
            return NextResponse.json(out, { status: response.status });
        }

        console.error(`[api/exam/submit] backend returned ${response.status}:`, await readResponsePreview(response));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error) {
        console.error("[api/exam/submit] request failed:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
