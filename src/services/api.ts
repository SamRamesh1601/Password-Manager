import type { AuthUser, EncryptedVault, VaultRelation, VaultSummary } from "../types";

export class ApiError extends Error {
    status: number;
    code: string | undefined;

    constructor(status: number, message: string, code?: string) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.code = code;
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
                // Required by the server's CSRF guard on V2 routes; harmless on V1 routes.
                "X-PM-Client": "1",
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
        const code =
            data && typeof data === "object" && "code" in data && typeof (data as { code: unknown }).code === "string"
                ? (data as { code: string }).code
                : undefined;
        throw new ApiError(response.status, message, code);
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
    listVaults: (relation?: VaultRelation) =>
        request<{ vaults: VaultSummary[] }>(`/api/vaults${relation ? `?relation=${relation}` : ""}`),
    createProject: (input: { name: string; description?: string | null }) =>
        request<{ vault: VaultSummary }>("/api/vaults", { method: "POST", body: JSON.stringify(input) }),
    updateProject: (id: string, input: { baseRowVersion: number; name?: string; description?: string | null }) =>
        request<{ vault: VaultSummary }>(`/api/vaults/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    deleteProject: (id: string, confirmName: string) =>
        request<void>(`/api/vaults/${id}`, { method: "DELETE", body: JSON.stringify({ confirmName }) }),
};
