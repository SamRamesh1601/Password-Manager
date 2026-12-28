import type { FastifyRequest } from "fastify";
import { HttpError } from "../authz/authorize.js";

export const CLIENT_HEADER = "x-pm-client";

/** Cheap CSRF defence for state-changing V2 routes: required custom header plus same-origin fetch metadata. */
export async function csrfGuard(request: FastifyRequest): Promise<void> {
    if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") return;
    const site = request.headers["sec-fetch-site"];
    const crossSite = typeof site === "string" && site !== "same-origin" && site !== "none";
    if (request.headers[CLIENT_HEADER] !== "1" || crossSite) {
        throw new HttpError(403, "CSRF_REJECTED", "Request rejected.");
    }
}
