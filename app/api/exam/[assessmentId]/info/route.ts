import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders, readResponsePreview } from "@/app/lib/server-api";

const ID_PATTERN = /^\d+$/;
const GENERIC_ERROR = "Couldn't load exam details right now. Please try again.";

export async function GET(
    _req: Request,
    { params }: { params: Promise<{ assessmentId: string }> }
) {
    try {
        const { assessmentId } = await params;
        if (!ID_PATTERN.test(assessmentId)) {
            return NextResponse.json({ error: "Invalid assessment id." }, { status: 400 });
        }

        const { userId, sessionClaims } = await auth();
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const college = (sessionClaims?.metadata as any)?.college || (sessionClaims as any)?.publicMetadata?.college || "ALL";

        const response = await fetch(
            backendUrl(
                `/api/v1/exam/${encodeURIComponent(assessmentId)}/info` +
                `?userId=${encodeURIComponent(userId)}&college=${encodeURIComponent(college)}`
            ),
            { cache: "no-store", headers: internalHeaders() }
        );

        // Passed through whole: { id, title, duration, programCode, settings } (settings since v3).
        if (response.ok) return NextResponse.json(await response.json());

        if (response.status < 500) {
            const text = await response.text().catch(() => "");
            const out: { error: string; code?: string } = {
                error: response.status === 404 ? "Exam not found." : "Request failed.",
            };
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed?.error === "string" && parsed.error) out.error = parsed.error;
                if (typeof parsed?.code === "string" && /^[A-Z_]{1,40}$/.test(parsed.code)) out.code = parsed.code;
            } catch { /* non-JSON body */ }
            return NextResponse.json(out, { status: response.status });
        }

        console.error(`[api/exam/info] backend returned ${response.status}:`, await readResponsePreview(response));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error) {
        console.error("[api/exam/info] request failed:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
