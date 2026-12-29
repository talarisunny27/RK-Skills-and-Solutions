import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders, readResponsePreview } from "@/app/lib/server-api";

const CODE_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;
const ERROR_CODE_PATTERN = /^[A-Z_]{1,40}$/;
const GENERIC_ERROR = "Couldn't load this program's exams right now. Please try again.";

export async function GET(
    _req: Request,
    { params }: { params: Promise<{ code: string }> }
) {
    try {
        const { code } = await params;
        if (!CODE_PATTERN.test(code)) {
            return NextResponse.json({ error: "Invalid program code." }, { status: 400 });
        }

        const { userId } = await auth();
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const response = await fetch(
            backendUrl(`/api/v1/programs/${encodeURIComponent(code)}/assessments/${encodeURIComponent(userId)}`),
            { cache: "no-store", headers: internalHeaders() }
        );

        if (response.ok) return NextResponse.json(await response.json());

        if (response.status < 500) {
            const text = await response.text().catch(() => "");
            const out: { error: string; code?: string } = { error: "Request failed." };
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed?.error === "string" && parsed.error) out.error = parsed.error;
                // e.g. HALL_LOCKED: the page switches back to the "Enter the exam hall" form.
                if (typeof parsed?.code === "string" && ERROR_CODE_PATTERN.test(parsed.code)) out.code = parsed.code;
            } catch { /* non-JSON body */ }
            return NextResponse.json(out, { status: response.status });
        }

        console.error(`[api/programs/assessments] backend returned ${response.status}:`, await readResponsePreview(response));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error) {
        console.error("[api/programs/assessments] request failed:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
