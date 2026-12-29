import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders, readResponsePreview } from "@/app/lib/server-api";

const ID_PATTERN = /^\d+$/;
const ERROR_CODE_PATTERN = /^[A-Z_]{1,40}$/;
const GENERIC_ERROR = "Couldn't load your result right now. Please try again.";

/** The signed-in student's own stored result (analysis report) for one exam. */
export async function GET(
    _req: Request,
    { params }: { params: Promise<{ assessmentId: string }> }
) {
    try {
        const { assessmentId } = await params;
        if (!ID_PATTERN.test(assessmentId)) {
            return NextResponse.json({ error: "Invalid assessment id." }, { status: 400 });
        }

        // userId always comes from the Clerk session, never from the request.
        const { userId } = await auth();
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const response = await fetch(
            backendUrl(
                `/api/v1/exam/${encodeURIComponent(assessmentId)}/my-result?userId=${encodeURIComponent(userId)}`
            ),
            { cache: "no-store", headers: internalHeaders() }
        );

        if (response.ok) return NextResponse.json(await response.json());

        if (response.status < 500) {
            const text = await response.text().catch(() => "");
            const out: { error: string; code?: string } = {
                error: response.status === 404 ? "You haven't submitted this exam yet." : "Request failed.",
            };
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed?.error === "string" && parsed.error) out.error = parsed.error;
                if (typeof parsed?.code === "string" && ERROR_CODE_PATTERN.test(parsed.code)) out.code = parsed.code;
            } catch { /* non-JSON body */ }
            return NextResponse.json(out, { status: response.status });
        }

        console.error(`[api/exam/my-result] backend returned ${response.status}:`, await readResponsePreview(response));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error) {
        console.error("[api/exam/my-result] request failed:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
