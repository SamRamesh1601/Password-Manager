/**
 * Turns a stored IP address / host entry into a safe http(s) URL for opening
 * in a new browser tab. Bare addresses like "192.168.1.10" or "host:8080"
 * default to http://, while explicit http:// and https:// URLs are preserved.
 * Any other scheme (javascript:, data:, file:, ...) is rejected.
 */
export function toWebUrl(address: string): string | null {
    const trimmed = address.trim();
    if (!trimmed) return null;

    const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    try {
        const url = new URL(candidate);
        if (url.protocol !== "http:" && url.protocol !== "https:") return null;
        if (!url.hostname) return null;
        return url.toString();
    } catch {
        return null;
    }
}
