import { HttpError } from "../authz/authorize.js";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Strictly decode standard base64 and check the decoded length. Throws a 400 on any malformed input. */
export function decodeBase64(value: unknown, field: string, limits: { exact?: number; min?: number; max?: number }): Buffer {
    if (typeof value !== "string" || value.length === 0 || value.length % 4 !== 0 || !BASE64.test(value)) {
        throw new HttpError(400, "INVALID_ENCODING", `${field} must be base64.`);
    }
    const bytes = Buffer.from(value, "base64");
    if (bytes.toString("base64") !== value) throw new HttpError(400, "INVALID_ENCODING", `${field} must be canonical base64.`);
    if (limits.exact !== undefined && bytes.length !== limits.exact) throw new HttpError(400, "INVALID_LENGTH", `${field} has the wrong length.`);
    if (limits.min !== undefined && bytes.length < limits.min) throw new HttpError(400, "INVALID_LENGTH", `${field} is too short.`);
    if (limits.max !== undefined && bytes.length > limits.max) throw new HttpError(400, "INVALID_LENGTH", `${field} is too long.`);
    return bytes;
}

export const toBase64 = (bytes: Buffer | Uint8Array): string => Buffer.from(bytes).toString("base64");
