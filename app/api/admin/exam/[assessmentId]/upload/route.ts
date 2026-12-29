import { NextResponse, NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, getBackendErrorMessage, internalHeaders } from "@/app/lib/server-api";

// Admin uploads a question paper (Excel or PDF) for a specific assessment.
// Streams the file directly to the Java backend.
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ assessmentId: string }> }
) {
    try {
        const { assessmentId } = await params;
        const { userId, sessionClaims } = await auth();
        if (!userId) return new NextResponse("Unauthorized", { status: 401 });

        // Only admins may replace a question paper (and its answer key).
        const role = (sessionClaims?.metadata as any)?.role || (sessionClaims as any)?.publicMetadata?.role;
        const devBypass = !role && process.env.NODE_ENV === "development";
        if (role !== "admin" && !devBypass) {
            return NextResponse.json({ error: "Unauthorized: Admin access required" }, { status: 403 });
        }
        if (!/^\d+$/.test(assessmentId)) {
            return NextResponse.json({ error: "Invalid assessment id" }, { status: 400 });
        }

        const formData = await req.formData();
        const backendResponse = await fetch(backendUrl(`/api/v1/exam/${assessmentId}/upload`), {
            method: "POST",
            // The backend requires the server-to-server key for uploads (question papers + answer keys).
            // Only the key header is set: fetch adds the multipart Content-Type with its boundary.
            headers: internalHeaders(),
            body: formData, // forward the multipart file as-is
        });

        const data = await backendResponse.json();
        return NextResponse.json(data, { status: backendResponse.status });
    } catch (error: any) {
        const message = getBackendErrorMessage(error, error?.message || "Internal Server Error");
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
