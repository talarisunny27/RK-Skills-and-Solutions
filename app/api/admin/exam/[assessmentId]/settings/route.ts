import { NextResponse, NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import { ID_PARAM_PATTERN, networkError, relayJson } from "@/app/lib/program-access";

// Per-exam rules (camera proctoring, fullscreen lockdown, navigation cooldown, solutions after submit). Admin only.
const LABEL = "admin/exam/settings";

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

type Ctx = { params: Promise<{ assessmentId: string }> };

async function readId(ctx: Ctx): Promise<string | null> {
    const { assessmentId } = await ctx.params;
    return ID_PARAM_PATTERN.test(assessmentId || "") ? assessmentId : null;
}

const INVALID_ID = () => NextResponse.json({ error: "Invalid assessment id." }, { status: 400 });

export async function GET(_req: NextRequest, ctx: Ctx) {
    try {
        await checkAdmin();
        const id = await readId(ctx);
        if (!id) return INVALID_ID();

        const res = await fetch(backendUrl(`/api/v1/exam/${encodeURIComponent(id)}/settings`), {
            cache: "no-store",
            headers: internalHeaders(),
        });
        return await relayJson(res, LABEL);
    } catch (error) {
        return handleError(error);
    }
}

export async function PUT(req: NextRequest, ctx: Ctx) {
    try {
        await checkAdmin();
        const id = await readId(ctx);
        if (!id) return INVALID_ID();

        let body: any;
        try {
            body = await req.json();
        } catch {
            return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
        }

        const flags = ["cameraProctoring", "fullscreenLockdown", "showSolutions"] as const;
        for (const key of flags) {
            if (typeof body?.[key] !== "boolean") {
                return NextResponse.json({ error: `${key} must be true or false.` }, { status: 400 });
            }
        }
        const seconds = body?.minSecondsPerQuestion;
        if (typeof seconds !== "number" || !Number.isInteger(seconds) || seconds < 0 || seconds > 120) {
            return NextResponse.json(
                { error: "Minimum seconds per question must be a whole number from 0 to 120." },
                { status: 400 }
            );
        }

        const payload = {
            cameraProctoring: body.cameraProctoring,
            fullscreenLockdown: body.fullscreenLockdown,
            minSecondsPerQuestion: seconds,
            showSolutions: body.showSolutions,
        };

        const res = await fetch(backendUrl(`/api/v1/exam/${encodeURIComponent(id)}/settings`), {
            method: "PUT",
            headers: internalHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify(payload),
        });
        return await relayJson(res, LABEL);
    } catch (error) {
        return handleError(error);
    }
}
