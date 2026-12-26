import { loadConfig } from "../config.js";
import { migrate } from "./migrate.js";

try {
    const applied = await migrate(loadConfig());
    console.log(applied.length > 0 ? `Applied migrations: ${applied.join(", ")}` : "Database is already up to date.");
} catch (error) {
    console.error("Migration failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
