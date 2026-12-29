import { POST as enterHall } from "../enter/route";

/**
 * v1 endpoint, kept so older clients keep working. It behaves exactly like /enter
 * (roll number + name + a verified college email on the signed-in account).
 */
export async function POST(
    req: Request,
    context: { params: Promise<{ code: string }> }
) {
    return enterHall(req, context);
}
