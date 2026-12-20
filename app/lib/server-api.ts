import { getApiBaseUrl } from "@/app/lib/env";

export const API_BASE_URL = getApiBaseUrl();

export function backendUrl(path: string): string {
    const normalizedBaseUrl = API_BASE_URL.endsWith("/")
        ? API_BASE_URL.slice(0, -1)
        : API_BASE_URL;

    return `${normalizedBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * Headers for backend endpoints that require the shared server-to-server secret
 * (currently /api/v1/programs/**). BACKEND_INTERNAL_KEY is server-only: never expose it as NEXT_PUBLIC_.
 */
export function internalHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const key = process.env.BACKEND_INTERNAL_KEY;
    if (!key) console.error("BACKEND_INTERNAL_KEY is not set; program endpoints will be rejected by the backend");
    return { ...extra, ...(key ? { "X-Internal-Key": key } : {}) };
}

export async function readResponsePreview(response: Response): Promise<string> {
    const body = await response.text().catch(() => "");
    return body.length > 1200 ? `${body.slice(0, 1200)}...` : body;
}

export function getBackendErrorMessage(error: unknown, fallback: string): string {
    if (
        typeof error === "object" &&
        error !== null &&
        "cause" in error &&
        typeof (error as { cause?: { code?: string } }).cause?.code === "string" &&
        (error as { cause?: { code?: string } }).cause?.code === "ECONNREFUSED"
    ) {
        return `Backend unavailable at ${API_BASE_URL}`;
    }

    if (
        typeof error === "object" &&
        error !== null &&
        "message" in error &&
        typeof (error as { message?: string }).message === "string"
    ) {
        return (error as { message: string }).message;
    }

    return fallback;
}

export function getBackendErrorDetails(error: unknown) {
    if (
        typeof error === "object" &&
        error !== null &&
        "cause" in error &&
        typeof (error as { cause?: { code?: string; message?: string } }).cause === "object"
    ) {
        return {
            code: (error as { cause?: { code?: string } }).cause?.code,
            message: (error as { cause?: { message?: string } }).cause?.message,
        };
    }

    return undefined;
}
