import { NextRequest } from "next/server";
import { backendUrl, internalHeaders } from "@/app/lib/server-api";
import { authorizeProgramView, networkError, relayFile } from "@/app/lib/program-access";

const LABEL = "coordinator/reports/students";

// Excel list of the program's roster with registration / in-hall status (streamed through).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
    try {
        const gate = await authorizeProgramView((await params).code);
        if ("response" in gate) return gate.response;

        const res = await fetch(
            backendUrl(`/api/v1/programs/admin/${encodeURIComponent(gate.code)}/reports/registrations.xlsx`),
            { cache: "no-store", headers: internalHeaders() }
        );
        return await relayFile(res, LABEL);
    } catch (error) {
        return networkError(error, LABEL);
    }
}
