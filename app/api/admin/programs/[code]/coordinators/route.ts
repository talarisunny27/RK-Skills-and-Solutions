import { NextResponse, NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import { CODE_PARAM_PATTERN, networkError, relayJson } from "@/app/lib/program-access";

const LABEL = "admin/programs/coordinators";
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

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

function handleError(error: any) {
    if (typeof error?.message === "string" && error.message.includes("Unauthorized")) {
        return NextResponse.json({ error: "Admin access required." }, { status: 403 });
    }
    return networkError(error, LABEL);
}

function normalizeEmail(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const email = value.trim().toLowerCase();
    if (!email || email.length > 255 || !EMAIL_PATTERN.test(email)) return null;
    return email;
}

function coordinatorsUrl(code: string, query = "") {
    return backendUrl(`/api/v1/programs/admin/${encodeURIComponent(code)}/coordinators${query}`);
}

type Ctx = { params: Promise<{ code: string }> };

async function readCode(ctx: Ctx): Promise<string | null> {
    const { code } = await ctx.params;
    return CODE_PARAM_PATTERN.test(code || "") ? code.toUpperCase() : null;
}

const INVALID_CODE = () => NextResponse.json({ error: "Invalid program code." }, { status: 400 });
const INVALID_EMAIL = () => NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });

export async function GET(_req: NextRequest, ctx: Ctx) {
    try {
        await checkAdmin();
        const code = await readCode(ctx);
        if (!code) return INVALID_CODE();

        const res = await fetch(coordinatorsUrl(code), { cache: "no-store", headers: internalHeaders() });
        return await relayJson(res, LABEL, []);
    } catch (error) {
        return handleError(error);
    }
}

export async function POST(req: NextRequest, ctx: Ctx) {
    try {
        await checkAdmin();
        const code = await readCode(ctx);
        if (!code) return INVALID_CODE();

        let body: any;
        try {
            body = await req.json();
        } catch {
            return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
        }
        const email = normalizeEmail(body?.email);
        if (!email) return INVALID_EMAIL();

        const res = await fetch(coordinatorsUrl(code), {
            method: "POST",
            headers: internalHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ email }),
        });
        return await relayJson(res, LABEL, []);
    } catch (error) {
        return handleError(error);
    }
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
    try {
        await checkAdmin();
        const code = await readCode(ctx);
        if (!code) return INVALID_CODE();

        const email = normalizeEmail(req.nextUrl.searchParams.get("email"));
        if (!email) return INVALID_EMAIL();

        const res = await fetch(coordinatorsUrl(code, `?email=${encodeURIComponent(email)}`), {
            method: "DELETE",
            headers: internalHeaders(),
        });
        return await relayJson(res, LABEL, []);
    } catch (error) {
        return handleError(error);
    }
}
