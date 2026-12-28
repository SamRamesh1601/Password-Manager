import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeUserAgent } from "../src/routes/sessions.js";

describe("describeUserAgent", () => {
    it("returns a short label, never the raw string", () => {
        assert.equal(describeUserAgent("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537"), "Chrome on Windows");
        assert.equal(describeUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/17 Safari/605"), "Safari on macOS");
        assert.equal(describeUserAgent(null), "Unknown device");
    });
});
