import type { AuthUser, EncryptedVault } from "../types";

export class ApiError extends Error {
    status: number;

    constructor(status: number, message: string) {
        super(message);
        this.name = "ApiError";
        this.status = status;
    }
}

export function isUnauthorized(error: unknown): boolean {
    return error instanceof ApiError && error.status === 401;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
        response = await fetch(path, {
            credentials: "same-origin",
            ...options,
            headers: {
                ...(options.body ? { "Content-Type": "application/json" } : {}),
                ...(options.headers ?? {}),
            },
        });
    } catch {
        throw new ApiError(0, "Unable to reach the server. Check your connection and try again.");
    }

    if (response.status === 204) {
        return undefined as T;
    }

    let data: unknown = null;
    try {
        data = await response.json();
    } catch {
        // Ignore non-JSON responses and fall back to the status code below.
    }

    if (!response.ok) {
        const message =
            data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string"
                ? (data as { error: string }).error
                : `Request failed with status ${response.status}.`;
        throw new ApiError(response.status, message);
    }

    return data as T;
}

export const api = {
    me: () => request<{ user: AuthUser }>("/api/auth/me"),
    register: (email: string, authKey: string) =>
        request<{ user: AuthUser }>("/api/auth/register", {
            method: "POST",
            body: JSON.stringify({ email, authKey }),
        }),
    login: (email: string, authKey: string) =>
        request<{ user: AuthUser }>("/api/auth/login", {
            method: "POST",
            body: JSON.stringify({ email, authKey }),
        }),
    logout: () => request<void>("/api/auth/logout", { method: "POST" }),
    getVault: () => request<{ vault: EncryptedVault | null }>("/api/vault"),
    putVault: (vault: EncryptedVault) =>
        request<{ ok: true }>("/api/vault", {
            method: "PUT",
            body: JSON.stringify({ vault }),
        }),
};
