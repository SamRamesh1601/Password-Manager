import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql, { type RowDataPacket } from "mysql2/promise";
import type { AppConfig } from "../config.js";

// Works from both src/db/migrate.ts (tsx) and dist/db/migrate.js (compiled).
const SQL_DIR = fileURLToPath(new URL("../../sql", import.meta.url));
const DB_NAME_PATTERN = /^[A-Za-z0-9_]+$/;
const LOCK_TIMEOUT_SECONDS = 60;

function checksum(sql: string): string {
    return createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");
}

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

        // Additive, idempotent: remember what each applied file looked like so edits to applied migrations are detected.
        const [columns] = await connection.query<RowDataPacket[]>(
            "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'schema_migrations' AND COLUMN_NAME = 'checksum'"
        );
        if (Number(columns[0].n) === 0) {
            await connection.query("ALTER TABLE schema_migrations ADD COLUMN checksum CHAR(64) NULL");
        }

        // Serialize concurrent API instances / CLI runs.
        const [lockRows] = await connection.query<RowDataPacket[]>("SELECT GET_LOCK(?, ?) AS acquired", [
            `pm_migrate:${name}`,
            LOCK_TIMEOUT_SECONDS,
        ]);
        if (Number(lockRows[0].acquired) !== 1) {
            throw new Error("Could not acquire the database migration lock. Another migration may be running.");
        }

        const files = (await readdir(SQL_DIR)).filter((file) => file.endsWith(".sql")).sort();
        const [rows] = await connection.query<RowDataPacket[]>("SELECT name, checksum FROM schema_migrations");
        const applied = new Map(rows.map((row) => [String(row.name), row.checksum === null ? null : String(row.checksum)]));
        const newlyApplied: string[] = [];

        for (const file of files) {
            const sql = await readFile(path.join(SQL_DIR, file), "utf8");
            const digest = checksum(sql);
            if (applied.has(file)) {
                const stored = applied.get(file);
                if (stored === null) {
                    await connection.query("UPDATE schema_migrations SET checksum = ? WHERE name = ?", [digest, file]);
                } else if (stored !== digest) {
                    throw new Error(`Migration ${file} was modified after it was applied. Add a new migration instead.`);
                }
                continue;
            }
            await connection.query(sql);
            await connection.query("INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)", [file, digest]);
            newlyApplied.push(file);
        }

        return newlyApplied;
    } finally {
        await connection.query("DO RELEASE_LOCK(?)", [`pm_migrate:${name}`]).catch(() => undefined);
        await connection.end();
    }
}
