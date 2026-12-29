import { NextRequest } from "next/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import { authorizeProgramView, networkError, relayJson } from "@/app/lib/program-access";

const LABEL = "coordinator/assessments";

// Exams (assessments) of one program, for the reports screen.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
    try {
        const gate = await authorizeProgramView((await params).code);
        if ("response" in gate) return gate.response;

        const res = await fetch(
            backendUrl(`/api/v1/programs/admin/${encodeURIComponent(gate.code)}/assessments`),
            { cache: "no-store", headers: internalHeaders() }
        );
        return await relayJson(res, LABEL, []);
    } catch (error) {
        return networkError(error, LABEL);
    }
}
