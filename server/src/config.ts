import "dotenv/config";

export type DbConfig = {
    host: string;
    port: number;
    user: string;
    password: string;
    name: string;
    /**
     * mysql2 needs this for caching_sha2_password over a non-TLS connection
     * (localhost / private docker network). Set to false and use TLS or a
     * pinned serverPublicKey when connecting to a remote database.
     */
    allowPublicKeyRetrieval: boolean;
};

export type AppConfig = {
    nodeEnv: "development" | "production" | "test";
    host: string;
    port: number;
    db: DbConfig;
    sessionTtlDays: number;
    cookieSecure: boolean;
    authRateLimitMax: number;
};

function readPositiveInt(value: string | undefined, fallback: number, name: string): number {
    if (value === undefined || value.trim() === "") return fallback;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`${name} must be a positive integer.`);
    }
    return parsed;
}

function readBoolean(value: string | undefined, fallback: boolean): boolean {
    if (value === undefined || value.trim() === "") return fallback;
    return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
    const nodeEnv = env.NODE_ENV === "production" ? "production" : env.NODE_ENV === "test" ? "test" : "development";
    const dbPassword = env.DB_PASSWORD;

    if (dbPassword === undefined) {
        throw new Error("DB_PASSWORD is required. Copy server/.env.example to server/.env and set your database password.");
    }

    return {
        nodeEnv,
        host: env.HOST || "0.0.0.0",
        port: readPositiveInt(env.PORT, 3000, "PORT"),
        db: {
            host: env.DB_HOST || "127.0.0.1",
            port: readPositiveInt(env.DB_PORT, 3307, "DB_PORT"),
            user: env.DB_USER || "root",
            password: dbPassword,
            name: env.DB_NAME || "password_manager",
            allowPublicKeyRetrieval: readBoolean(env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL, true),
        },
        sessionTtlDays: readPositiveInt(env.SESSION_TTL_DAYS, 14, "SESSION_TTL_DAYS"),
        cookieSecure: readBoolean(env.COOKIE_SECURE, nodeEnv === "production"),
        authRateLimitMax: readPositiveInt(env.AUTH_RATE_LIMIT_MAX, 20, "AUTH_RATE_LIMIT_MAX"),
    };
}
