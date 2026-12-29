import { NextResponse, NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";

const GENERIC_ERROR = "Something went wrong while loading registrations. Please try again.";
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

export async function GET(
    _req: NextRequest,
    { params }: { params: Promise<{ code: string }> }
) {
    try {
        await checkAdmin();

        const { code } = await params;
        if (!CODE_PATTERN.test(code)) {
            return NextResponse.json({ error: "Invalid program code." }, { status: 400 });
        }

        const res = await fetch(
            backendUrl(`/api/v1/programs/admin/${encodeURIComponent(code)}/registrations`),
            { cache: "no-store", headers: internalHeaders() }
        );

        const text = await res.text().catch(() => "");
        let data: any = null;
        try {
            data = text ? JSON.parse(text) : null;
        } catch {
            data = null;
        }

        if (res.ok) return NextResponse.json(data ?? [], { status: res.status });

        if (res.status >= 400 && res.status < 500) {
            const message = typeof data?.error === "string" && data.error ? data.error : "Request failed.";
            return NextResponse.json({ error: message }, { status: res.status });
        }

        console.error(`[admin/programs/registrations] backend failed with ${res.status}:`, text.slice(0, 500));
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    } catch (error: any) {
        if (typeof error?.message === "string" && error.message.includes("Unauthorized")) {
            return NextResponse.json({ error: "Admin access required." }, { status: 403 });
        }
        console.error("[admin/programs/registrations] error:", error);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
    }
}

// Admin frees a roll number that the wrong account registered: removes that roll's registration and hall
// session (exam attempts are kept). DELETE ?rollNumber=
export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ code: string }> }
) {
    try {
        await checkAdmin();

        const { code } = await params;
        if (!CODE_PATTERN.test(code)) {
            return NextResponse.json({ error: "Invalid program code." }, { status: 400 });
        }
        const rollNumber = (req.nextUrl.searchParams.get("rollNumber") || "").trim();
        if (!rollNumber || rollNumber.length > 64) {
            return NextResponse.json({ error: "Enter a roll number (up to 64 characters)." }, { status: 400 });
        }

        const res = await fetch(
            backendUrl(
                `/api/v1/programs/admin/${encodeURIComponent(code)}/registrations?rollNumber=${encodeURIComponent(rollNumber)}`
            ),
            { method: "DELETE", headers: internalHeaders() }
        );

        const text = await res.text().catch(() => "");
        let data: any = null;
        try {
            data = text ? JSON.parse(text) : null;
        } catch {
            data = null;
        }

        if (res.ok) return NextResponse.json(data ?? { removed: true, rollNumber }, { status: res.status });

        if (res.status >= 400 && res.status < 500) {
            const message = typeof data?.error === "string" && data.error ? data.error : "Request failed.";
            return NextResponse.json({ error: message }, { status: res.status });
        }

        console.error(`[admin/programs/registrations] DELETE backend failed with ${res.status}:`, text.slice(0, 500));
        return NextResponse.json({ error: "Something went wrong while removing the registration. Please try again." }, { status: 502 });
    } catch (error: any) {
        if (typeof error?.message === "string" && error.message.includes("Unauthorized")) {
            return NextResponse.json({ error: "Admin access required." }, { status: 403 });
        }
        console.error("[admin/programs/registrations] DELETE error:", error);
        return NextResponse.json({ error: "Something went wrong while removing the registration. Please try again." }, { status: 502 });
    }
}
