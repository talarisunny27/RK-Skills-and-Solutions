import { NextRequest, NextResponse } from "next/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import { authorizeProgramView, ID_PARAM_PATTERN, networkError, relayJson } from "@/app/lib/program-access";

const LABEL = "coordinator/results";

// Per-roster-student results of one program exam: GET ?assessmentId=
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
    try {
        const gate = await authorizeProgramView((await params).code);
        if ("response" in gate) return gate.response;

        const assessmentId = req.nextUrl.searchParams.get("assessmentId") || "";
        if (!ID_PARAM_PATTERN.test(assessmentId)) {
            return NextResponse.json({ error: "Choose an exam." }, { status: 400 });
        }

        const res = await fetch(
            backendUrl(
                `/api/v1/programs/admin/${encodeURIComponent(gate.code)}/results?assessmentId=${encodeURIComponent(assessmentId)}`
            ),
            { cache: "no-store", headers: internalHeaders() }
        );
        return await relayJson(res, LABEL);
    } catch (error) {
        return networkError(error, LABEL);
    }
}
