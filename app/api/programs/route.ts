import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders, readResponsePreview } from "@/app/lib/server-api";

const GENERIC_ERROR = "Couldn't load exam programs right now. Please try again.";

export async function GET() {
    try {
        const { userId } = await auth();
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const response = await fetch(
            backendUrl(`/api/v1/programs?userId=${encodeURIComponent(userId)}`),
            { cache: "no-store", headers: internalHeaders() }
        );

        if (response.ok) return NextResponse.json(await response.json());

        if (response.status < 500) {
            const text = await response.text().catch(() => "");
            let message = "Request failed.";
            try {
                const parsed = JSON.parse(text);
                if (typeof parsed?.error === "string" && parsed.error) message = parsed.error;
            } catch { /* non-JSON body */ }
            return NextResponse.json({ error: message }, { status: response.status });
        }

        console.error(`[api/programs] backend returned ${response.status}:`, await readResponsePreview(response));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error) {
        console.error("[api/programs] request failed:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
