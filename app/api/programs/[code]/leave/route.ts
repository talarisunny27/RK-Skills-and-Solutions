import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders, readResponsePreview } from "@/app/lib/server-api";

const CODE_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;
const GENERIC_ERROR = "Couldn't leave the exam hall right now. Please try again.";

/** Leave ("log out of") a program's exam hall. Entering again needs roll number + name. */
export async function POST(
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

        // userId always comes from the Clerk session, never from the request body.
        const response = await fetch(
            backendUrl(`/api/v1/programs/${encodeURIComponent(code)}/leave`),
            {
                method: "POST",
                headers: internalHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify({ userId }),
                cache: "no-store",
            }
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

        console.error(`[api/programs/leave] backend returned ${response.status}:`, await readResponsePreview(response));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error) {
        console.error("[api/programs/leave] request failed:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
