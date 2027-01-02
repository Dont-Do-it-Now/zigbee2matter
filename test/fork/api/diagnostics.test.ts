import {describe, expect, it, vi} from "vitest";
import {DiagnosticRegistry} from "../../../lib/api/diagnostics";

describe("offline diagnostic snapshot", () => {
    it("records only validated counter fields and the explicit identity", () => {
        const registry = new DiagnosticRegistry();
        const stats = {
            queued: 3,
            dropped: 1,
            errors: 0,
            id: "unexpected",
            platform: "wrong",
            latencyMs: -1,
            lastError: "unexpected",
            extra: {fixture: true},
        };
        registry.record("fixture", "local", stats, 2, new Error("synthetic"));
        expect(registry.snapshot(1)).toEqual({
            generatedAt: 1,
            consumers: [{id: "fixture", platform: "local", queued: 3, dropped: 1, errors: 0, latencyMs: 2, lastError: "synthetic"}],
        });
    });

    it("reads each counter once so the recorded value is the validated value", () => {
        const registry = new DiagnosticRegistry();
        let reads = 0;
        const stats = {
            get queued() {
                return ++reads === 1 ? 3 : -7;
            },
            dropped: 0,
            errors: 0,
        };
        registry.record("fixture", "local", stats);
        expect(reads).toBe(1);
        expect(registry.snapshot(1).consumers[0]?.queued).toBe(3);
    });

    it("preserves previous valid snapshots on rejection and copies returned entries", () => {
        const registry = new DiagnosticRegistry();
        registry.record("fixture", "local", {queued: 2, dropped: 1, errors: 0});
        const snapshot = registry.snapshot(1);
        snapshot.consumers[0]!.queued = 99;
        expect(() => registry.record("fixture", "local", {queued: -1, dropped: 1, errors: 0})).toThrow();
        expect(registry.snapshot(2).consumers[0]?.queued).toBe(2);
    });
});

it("redacts explicit credentials from bounded error diagnostics", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 1, dropped: 0, errors: 1};
    registry.record(
        "fixture",
        "local",
        stats,
        1,
        new Error(
            "failed https://fixture:private-value@example.invalid/path\nAuthorization: Bearer private-token\r\n folded-token\nCookie: sid=private-cookie\nretry later",
        ),
    );
    const message = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(message).toContain("retry later");
    expect(message).toContain("example.invalid/path");
    expect(message).not.toMatch(/private-|folded-token/);
    expect(message).toContain("[REDACTED]");
});

it("does not invoke arbitrary object conversion or lose valid counters", () => {
    const registry = new DiagnosticRegistry();
    registry.record("fixture", "local", {queued: 4, dropped: 1, errors: 2}, undefined, {
        toString() {
            throw new Error("synthetic conversion must not run");
        },
    });
    expect(registry.snapshot(1).consumers[0]).toMatchObject({queued: 4, dropped: 1, errors: 2, lastError: "Unknown diagnostic error"});
});

it("bounds huge error strings without cutting an emoji surrogate", () => {
    const registry = new DiagnosticRegistry();
    const fixture = `${"a".repeat(510)}😀${"long".repeat(1000)}`;
    registry.record("fixture", "local", {queued: 1, dropped: 0, errors: 1}, undefined, fixture);
    const value = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(value.length).toBeLessThanOrEqual(512);
    expect(value.endsWith("…")).toBe(true);
    expect(Buffer.from(value, "utf8").toString("utf8")).toBe(value);
});

it("preserves ordinary error details and masks explicit inline assignments", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    registry.record("plain", "local", stats, undefined, "ordinary\nnext line");
    registry.record("secret", "local", stats, undefined, 'request password="fixture value" api_key=private-key');
    const entries = registry.snapshot(1).consumers;
    expect(entries[0]?.lastError).toBe("ordinary\nnext line");
    expect(entries[1]?.lastError).not.toMatch(/fixture value|private-key/);
});

it("masks quoted structured authorization and cookie headers", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 2, dropped: 0, errors: 1};
    const fixture =
        'request failed {"Authorization":"Bearer synthetic-auth","Cookie":"sid=synthetic-cookie","X-API-Key":"synthetic-key","reason":"offline"}';
    registry.record("fixture", "local", stats, undefined, fixture);
    const message = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(message).not.toMatch(/synthetic-auth|synthetic-cookie|synthetic-key/);
    expect(message).toContain('"reason":"offline"');
});

it("fails closed when the processing cap cuts a URL authority before its userinfo delimiter", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    const fixture = `failed https://synthetic-user:synthetic-secret${"x".repeat(2300)}@example.invalid/path`;
    registry.record("fixture", "local", stats, undefined, fixture);
    const message = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(message).not.toMatch(/synthetic-user|synthetic-secret/);
    expect(message).toContain("[REDACTED]");
    expect(message.endsWith("…")).toBe(true);
});

it("preserves ordinary URL paths and removes escaped quoted credentials", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    registry.record("path", "local", stats, undefined, `https://example.invalid/${"p".repeat(2300)}`);
    registry.record(
        "header",
        "local",
        stats,
        undefined,
        JSON.stringify({
            "Proxy-Authorization": 'Basic synthetic"escaped\\value',
            "Set-Cookie": "sid=synthetic-cookie",
            reason: "offline",
        }),
    );
    const [path, header] = registry.snapshot(1).consumers;
    expect(path?.lastError).toContain("https://example.invalid/");
    expect(header?.lastError).not.toMatch(/synthetic|escaped/);
    expect(header?.lastError).toContain('"reason":"offline"');
});

it("fails closed for structured credential arrays rather than exposing their values", () => {
    const registry = new DiagnosticRegistry();
    registry.record(
        "fixture",
        "local",
        {queued: 0, dropped: 0, errors: 1},
        undefined,
        'request failed {"Set-Cookie":["sid=synthetic-secret","other=synthetic-value"],"reason":"offline"}',
    );
    const message = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(message).toContain("request failed");
    expect(message).not.toMatch(/synthetic-secret|synthetic-value/);
});

it("rejects non-string diagnostic identities without retaining arbitrary metadata", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 2, dropped: 0, errors: 0};
    registry.record("fixture", "local", stats);
    const metadata = {privateFixture: "synthetic-secret"};
    expect(() => registry.record(metadata as unknown as string, "local", stats)).toThrow("diagnostic id");
    expect(() => registry.record("fixture", metadata as unknown as string, stats)).toThrow("diagnostic platform");
    expect(() => registry.record("", "local", stats)).toThrow("diagnostic id");
    expect(registry.snapshot(1)).toEqual({
        generatedAt: 1,
        consumers: [{id: "fixture", platform: "local", queued: 2, dropped: 0, errors: 0}],
    });
});

it("keeps ordered independent diagnostic snapshots and exact optional fields on updates", () => {
    const registry = new DiagnosticRegistry();
    const expected = [];
    for (let i = 0; i < 1000; i++) {
        const id = `fixture-${i}`;
        registry.record(id, "local", {queued: i, dropped: 0, errors: 0}, 0, "first");
        expected.push({id, platform: "local", queued: i, dropped: 0, errors: 0, latencyMs: 0, lastError: "first"});
    }
    registry.record("fixture-2", "local", {queued: 7, dropped: 1, errors: 0});
    Object.assign(expected[2]!, {queued: 7, dropped: 1});
    delete (expected[2] as Partial<(typeof expected)[number]>).latencyMs;
    delete (expected[2] as Partial<(typeof expected)[number]>).lastError;
    const snapshot = registry.snapshot(1);
    expect(snapshot.consumers).toEqual(expected);
    expect(JSON.stringify(snapshot.consumers)).toBe(JSON.stringify(expected));
    snapshot.consumers[2]!.queued = 999;
    snapshot.consumers.reverse();
    expect(registry.snapshot(2).consumers).toEqual(expected);
});

it("validates counters without constructing a temporary every-array", () => {
    const registry = new DiagnosticRegistry();
    const every = vi.spyOn(Array.prototype, "every");
    every.mockClear();
    let calls = -1;
    try {
        registry.record("fixture", "local", {queued: 1, dropped: 2, errors: 3});
        calls = every.mock.calls.length;
    } finally {
        every.mockRestore();
    }
    expect(calls).toBe(0);
    expect(registry.snapshot(1).consumers[0]).toMatchObject({queued: 1, dropped: 2, errors: 3});
});

it("masks unquoted inline HTTP header values and folded continuations", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    const fixtures = [
        "request failed: Cookie: sid=synthetic-cookie; theme=synthetic-value\n retry-folded\nretry later",
        'transport failed: Authorization: Digest username="synthetic-user", response="synthetic-response"\nretry later',
        "gateway failed (Set-Cookie=synthetic-session; Path=/)\nretry later",
        "request failed; X-API-Key=synthetic-api\nretry later",
    ];
    for (const [index, fixture] of fixtures.entries()) {
        registry.record(String(index), "local", stats, undefined, fixture);
    }
    for (const consumer of registry.snapshot(1).consumers) {
        expect(consumer.lastError).not.toMatch(/synthetic-|retry-folded/);
        expect(consumer.lastError).toContain("[REDACTED]");
        expect(consumer.lastError).toContain("retry later");
    }
});
