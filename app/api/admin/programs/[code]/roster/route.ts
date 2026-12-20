import { NextResponse, NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";

const GENERIC_ERROR = "Something went wrong while uploading the roster. Please try again.";
const CODE_PATTERN = /^[A-Za-z0-9_-]{1,30}$/;

async function checkAdmin() {
    const { sessionClaims } = await auth();
    const role = (sessionClaims?.metadata as any)?.role || (sessionClaims as any)?.publicMetadata?.role;

    if (!role && process.env.NODE_ENV === "development") {
        return; // Bypass in dev if no role
    }
    if (role !== "admin") {
        throw new Error("Unauthorized: Admin access required");
    }
}

// Admin uploads a program roster (.xlsx/.xls). The multipart body is forwarded as-is.
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ code: string }> }
) {
    try {
        await checkAdmin();

        const { code } = await params;
        if (!CODE_PATTERN.test(code)) {
            return NextResponse.json({ error: "Invalid program code." }, { status: 400 });
        }

        let formData: FormData;
        try {
            formData = await req.formData();
        } catch {
            return NextResponse.json({ error: "Expected a multipart upload." }, { status: 400 });
        }
        const file = formData.get("file");
        if (!file || typeof file === "string") {
            return NextResponse.json({ error: "Choose an Excel file (.xlsx or .xls) to upload." }, { status: 400 });
        }

        // No Content-Type header: fetch sets the multipart boundary itself.
        const res = await fetch(
            backendUrl(`/api/v1/programs/admin/${encodeURIComponent(code)}/roster`),
            { method: "POST", body: formData, headers: internalHeaders() }
        );

        const text = await res.text().catch(() => "");
        let data: any = null;
        try {
            data = text ? JSON.parse(text) : null;
        } catch {
            data = null;
        }

        if (res.ok) return NextResponse.json(data ?? {}, { status: res.status });

        if (res.status >= 400 && res.status < 500) {
            const message = typeof data?.error === "string" && data.error ? data.error : "Upload failed.";
            return NextResponse.json({ error: message }, { status: res.status });
        }

        console.error(`[admin/programs/roster] backend failed with ${res.status}:`, text.slice(0, 500));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error: any) {
        if (typeof error?.message === "string" && error.message.includes("Unauthorized")) {
            return NextResponse.json({ error: "Admin access required." }, { status: 403 });
        }
        console.error("[admin/programs/roster] error:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}
