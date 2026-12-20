import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import type { ProgramUpsertRequest } from "@/app/lib/programs";

const GENERIC_ERROR = "Something went wrong while talking to the server. Please try again.";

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

/** Pass 2xx/4xx through with the backend's {error}; hide 5xx details from the client. */
async function relay(res: Response, label: string) {
    const text = await res.text().catch(() => "");
    let data: any = null;
    try {
        data = text ? JSON.parse(text) : null;
    } catch {
        data = null;
    }

    if (res.ok) return NextResponse.json(data ?? {}, { status: res.status });

    if (res.status >= 400 && res.status < 500) {
        const message = typeof data?.error === "string" && data.error ? data.error : "Request failed.";
        return NextResponse.json({ error: message }, { status: res.status });
    }

    console.error(`[admin/programs] ${label} failed with ${res.status}:`, text.slice(0, 500));
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
}

function handleError(error: any, label: string) {
    if (typeof error?.message === "string" && error.message.includes("Unauthorized")) {
        return NextResponse.json({ error: "Admin access required." }, { status: 403 });
    }
    console.error(`[admin/programs] ${label} error:`, error);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 502 });
}

function optionalText(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
}

export async function GET() {
    try {
        await checkAdmin();
        const res = await fetch(backendUrl("/api/v1/programs/admin/all"), { cache: "no-store", headers: internalHeaders() });
        return await relay(res, "GET list");
    } catch (error: any) {
        return handleError(error, "GET list");
    }
}

export async function POST(request: Request) {
    try {
        await checkAdmin();

        let body: any;
        try {
            body = await request.json();
        } catch {
            return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
        }
        if (!body || typeof body !== "object") {
            return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
        }

        const payload: ProgramUpsertRequest = {
            code: typeof body.code === "string" ? body.code.trim().toUpperCase() : "",
            name: typeof body.name === "string" ? body.name.trim() : "",
            description: optionalText(body.description),
            rollPattern: optionalText(body.rollPattern),
            rollExample: optionalText(body.rollExample),
            active: body.active !== false,
        };

        const res = await fetch(backendUrl("/api/v1/programs/admin"), {
            method: "POST",
            headers: internalHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify(payload),
        });
        return await relay(res, "POST upsert");
    } catch (error: any) {
        return handleError(error, "POST upsert");
    }
}
