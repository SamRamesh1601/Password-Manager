import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql, { type RowDataPacket } from "mysql2/promise";
import type { AppConfig } from "../config.js";

// Works from both src/db/migrate.ts (tsx) and dist/db/migrate.js (compiled).
const SQL_DIR = fileURLToPath(new URL("../../sql", import.meta.url));
const DB_NAME_PATTERN = /^[A-Za-z0-9_]+$/;

/**
 * Creates the database if needed and applies any SQL files in server/sql that
 * have not been recorded in schema_migrations yet.
 */
export async function migrate(config: AppConfig): Promise<string[]> {
    const { host, port, user, password, name, allowPublicKeyRetrieval } = config.db;
    if (!DB_NAME_PATTERN.test(name)) {
        throw new Error(`Invalid database name "${name}". Use letters, numbers, and underscores only.`);
    }

    const connection = await mysql.createConnection({
        host,
        port,
        user,
        password,
        multipleStatements: true,
        timezone: "Z",
        allowPublicKeyRetrieval,
    });

    try {
        await connection.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
        await connection.query(`USE \`${name}\``);
        await connection.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                name VARCHAR(255) NOT NULL,
                applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                PRIMARY KEY (name)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
        `);

        const files = (await readdir(SQL_DIR)).filter((file) => file.endsWith(".sql")).sort();
        const [rows] = await connection.query<RowDataPacket[]>("SELECT name FROM schema_migrations");
        const applied = new Set(rows.map((row) => String(row.name)));
        const newlyApplied: string[] = [];

        for (const file of files) {
            if (applied.has(file)) continue;
            const sql = await readFile(path.join(SQL_DIR, file), "utf8");
            await connection.query(sql);
            await connection.query("INSERT INTO schema_migrations (name) VALUES (?)", [file]);
            newlyApplied.push(file);
        }

        return newlyApplied;
    } finally {
        await connection.end();
    }
}
