import { NextRequest, NextResponse } from "next/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import { authorizeProgramView, ID_PARAM_PATTERN, networkError, relayFile } from "@/app/lib/program-access";

const LABEL = "coordinator/reports/results";

// Excel report of one program exam's results: GET ?assessmentId=  (streamed through)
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
                `/api/v1/programs/admin/${encodeURIComponent(gate.code)}/reports/results.xlsx?assessmentId=${encodeURIComponent(assessmentId)}`
            ),
            { cache: "no-store", headers: internalHeaders() }
        );
        return await relayFile(res, LABEL);
    } catch (error) {
        return networkError(error, LABEL);
    }
}
