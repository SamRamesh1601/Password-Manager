import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";

async function main(): Promise<void> {
    const config = loadConfig();
    const applied = await migrate(config);
    if (applied.length > 0) {
        console.log(`Applied database migrations: ${applied.join(", ")}`);
    }

    const { app } = await buildApp(config);
    await app.listen({ host: config.host, port: config.port });

    for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.once(signal, () => {
            app.close()
                .then(() => process.exit(0))
                .catch(() => process.exit(1));
        });
    }
}

main().catch((error) => {
    console.error("Failed to start server:", error instanceof Error ? error.message : error);
    process.exit(1);
});
