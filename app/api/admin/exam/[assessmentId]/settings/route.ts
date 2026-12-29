import { NextResponse, NextRequest } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import { ID_PARAM_PATTERN, networkError, relayJson } from "@/app/lib/program-access";

// Per-exam rules (camera proctoring, fullscreen lockdown, navigation cooldown, solutions after submit, and v4
// scoring: marks per correct answer / negative marks per wrong answer). Admin only.
const LABEL = "admin/exam/settings";

/** Marks: a number with at most 2 decimals in [min, max] (min exclusive when `minExclusive`). */
function validMarks(value: unknown, min: number, max: number, minExclusive: boolean): value is number {
    if (typeof value !== "number" || !Number.isFinite(value)) return false;
    if (minExclusive ? value <= min : value < min) return false;
    if (value > max) return false;
    return Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
}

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

        // Scoring is optional: left out = unchanged on the backend.
        const mpc = body?.marksPerCorrect;
        if (mpc !== undefined && !validMarks(mpc, 0, 100, true)) {
            return NextResponse.json(
                { error: "Marks per correct answer must be more than 0 and at most 100, with up to 2 decimals." },
                { status: 400 }
            );
        }
        const neg = body?.negativeMarksPerWrong;
        if (neg !== undefined && !validMarks(neg, 0, 100, false)) {
            return NextResponse.json(
                { error: "Negative marks per wrong answer must be from 0 to 100, with up to 2 decimals." },
                { status: 400 }
            );
        }

        const payload = {
            cameraProctoring: body.cameraProctoring,
            fullscreenLockdown: body.fullscreenLockdown,
            minSecondsPerQuestion: seconds,
            showSolutions: body.showSolutions,
            ...(mpc !== undefined ? { marksPerCorrect: mpc } : {}),
            ...(neg !== undefined ? { negativeMarksPerWrong: neg } : {}),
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
