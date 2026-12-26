import { createPool as mysqlCreatePool, type Pool } from "mysql2/promise";
import type { DbConfig } from "../config.js";

export function createPool(db: DbConfig): Pool {
    return mysqlCreatePool({
        host: db.host,
        port: db.port,
        user: db.user,
        password: db.password,
        database: db.name,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        charset: "utf8mb4",
        timezone: "Z",
        enableKeepAlive: true,
        allowPublicKeyRetrieval: db.allowPublicKeyRetrieval,
    });
}
