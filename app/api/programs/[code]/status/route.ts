import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders, readResponsePreview } from "@/app/lib/server-api";

const CODE_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;
const GENERIC_ERROR = "Couldn't load this program right now. Please try again.";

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
            backendUrl(`/api/v1/programs/${encodeURIComponent(code)}/status/${encodeURIComponent(userId)}`),
            { cache: "no-store", headers: internalHeaders() }
        );

        if (response.ok) return NextResponse.json(await response.json());

        if (response.status < 500) {
            const text = await response.text().catch(() => "");
            let message = response.status === 404 ? "Program not found." : "Request failed.";
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed?.error === "string" && parsed.error) message = parsed.error;
            } catch { /* non-JSON body */ }
            return NextResponse.json({ error: message }, { status: response.status });
        }

        console.error(`[api/programs/status] backend returned ${response.status}:`, await readResponsePreview(response));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error) {
        console.error("[api/programs/status] request failed:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
