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

it("redacts recognized structured credential keys written with JSON unicode escapes", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    const fixture = String.raw`request failed {"\u0041uthorization":"Bearer synthetic-auth","Cook\u0069e":"sid=synthetic-cookie","X\u002dAPI\u002dKey":"synthetic-api","access\u005ftoken":"synthetic-token","r\u0065ason":"offline"}`;
    registry.record("fixture", "local", stats, undefined, fixture);
    const result = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(result).not.toMatch(/synthetic-auth|synthetic-cookie|synthetic-api|synthetic-token/);
    expect(result).toContain("[REDACTED]");
    expect(result).toContain(String.raw`"r\u0065ason":"offline"`);
});

it("preserves unrelated escaped text and fails closed for escaped structured credential containers", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    const ordinary = String.raw`{"r\u0065ason":"literal \u0061","co\\u006fkie":"ordinary fixture"}`;
    registry.record("ordinary", "local", stats, undefined, ordinary);
    registry.record(
        "array",
        "local",
        stats,
        undefined,
        String.raw`request failed {"Set\u002dCookie":["sid=synthetic-secret","other=synthetic-value"],"reason":"offline"}`,
    );
    const [ordinaryEntry, arrayEntry] = registry.snapshot(1).consumers;
    expect(ordinaryEntry?.lastError).toBe(ordinary);
    expect(arrayEntry?.lastError).toContain("request failed");
    expect(arrayEntry?.lastError).not.toMatch(/synthetic-secret|synthetic-value/);
});

it("handles ordinary JSON whitespace around escaped and literal credential delimiters", () => {
    const registry = new DiagnosticRegistry();
    registry.record(
        "fixture",
        "local",
        {queued: 0, dropped: 0, errors: 1},
        undefined,
        String.raw`{
  "Cook\u0069e"
  :
  "sid=synthetic-cookie",
  "Authorization"
  :
  "Bearer synthetic-auth",
  "reason": "offline"
}`,
    );
    const result = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(result).not.toMatch(/synthetic-cookie|synthetic-auth/);
    expect(result).toContain('"reason": "offline"');
});

it("does not canonicalize a distinct escaped key with trailing line separator", () => {
    const registry = new DiagnosticRegistry();
    const fixture = String.raw`{"Cook\u0069e\u000a":"ordinary fixture","reason":"offline"}`;
    registry.record("fixture", "local", {queued: 0, dropped: 0, errors: 1}, undefined, fixture);
    expect(registry.snapshot(1).consumers[0]?.lastError).toBe(fixture);
});

it("redacts credential scalars and preserves valid ordinary structured siblings", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    registry.record(
        "scalars",
        "local",
        stats,
        undefined,
        String.raw`{"Cook\u0069e":123456789,"Authorization":true,"X-API-Key":-987654321.25,"reason":"offline"}`,
    );
    const result = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(result).not.toMatch(/123456789|987654321|:true/);
    expect(result).toContain('"reason":"offline"');
});

it("fails closed on an explicitly named malformed structured credential value", () => {
    const registry = new DiagnosticRegistry();
    registry.record(
        "fixture",
        "local",
        {queued: 0, dropped: 0, errors: 1},
        undefined,
        String.raw`request failed {"Cook\u0069e":synthetic-cookie, synthetic-tail}`,
    );
    const result = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(result).toContain("request failed");
    expect(result).not.toMatch(/synthetic-cookie|synthetic-tail/);
});

it("redacts every supported explicit credential name even when every ASCII key unit is escaped", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    const names = [
        "Authorization",
        "Proxy-Authorization",
        "Cookie",
        "Set-Cookie",
        "X-API-Key",
        "api_key",
        "access-token",
        "refreshToken",
        "client_secret",
        "password",
        "passwd",
    ];
    for (const [index, name] of names.entries()) {
        const escaped = Array.from(name, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");
        registry.record(String(index), "local", stats, undefined, `{"${escaped}":"synthetic-value","reason":"offline"}`);
    }
    for (const record of registry.snapshot(1).consumers) {
        expect(record.lastError).not.toContain("synthetic-value");
        expect(record.lastError).toContain('"reason":"offline"');
    }
});

it("fails closed when a bounded diagnostic truncates an escaped credential value", () => {
    const registry = new DiagnosticRegistry();
    const fixture = String.raw`request failed {"Cook\u0069e":"sid=synthetic-secret` + "x".repeat(3000);
    registry.record("fixture", "local", {queued: 0, dropped: 0, errors: 1}, undefined, fixture);
    const result = registry.snapshot(1).consumers[0]?.lastError ?? "";
    expect(result).not.toContain("synthetic-secret");
    expect(result.length).toBeLessThanOrEqual(512);
    expect(result.endsWith("…")).toBe(true);
});

it("fails closed for unquoted credential containers and unterminated multiline strings", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    const fixtures = [
        'request failed {password: {value: "synthetic-secret", kind: "synthetic-tail"}, reason: "offline"}',
        "request failed client_secret=[synthetic-secret, synthetic-tail]",
        'request failed access_token="synthetic-secret\nsynthetic-tail',
        "request failed refreshToken='synthetic-secret\r\nsynthetic-tail",
    ];
    for (const [index, fixture] of fixtures.entries()) {
        registry.record(String(index), "local", stats, undefined, fixture);
    }
    for (const consumer of registry.snapshot(1).consumers) {
        expect(consumer.lastError).toContain("request failed");
        expect(consumer.lastError).toContain("[REDACTED]");
        expect(consumer.lastError).not.toMatch(/synthetic-secret|synthetic-tail/);
    }
});

it("masks explicit indented credential values and block scalars but preserves the next ordinary line", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    for (const [index, fixture] of [
        "request failed: password:\n  synthetic-secret\n  synthetic-tail\nretry later",
        "request failed: client_secret: |-\r\n  synthetic-secret\r\n  synthetic-tail\r\nretry later",
        "request failed: access_token: >2-\n  synthetic-secret\n  synthetic-tail\nretry later",
        "request failed: refreshToken: |+\n\n  synthetic-secret\n\n  synthetic-tail\nretry later",
    ].entries()) {
        registry.record(String(index), "local", stats, undefined, fixture);
    }
    for (const consumer of registry.snapshot(1).consumers) {
        expect(consumer.lastError).not.toMatch(/synthetic-secret|synthetic-tail/);
        expect(consumer.lastError).toContain("[REDACTED]");
        expect(consumer.lastError).toContain("retry later");
    }
});

it("preserves complete inline quoted values and ordinary multiline details", () => {
    const registry = new DiagnosticRegistry();
    const stats = {queued: 0, dropped: 0, errors: 1};
    registry.record("quoted", "local", stats, undefined, 'request password="synthetic-secret" retry later');
    registry.record("ordinary", "local", stats, undefined, "request options: {value: [fixture, detail]}\nretry later");
    const [quoted, ordinary] = registry.snapshot(1).consumers;
    expect(quoted?.lastError).toBe("request password=[REDACTED] retry later");
    expect(ordinary?.lastError).toBe("request options: {value: [fixture, detail]}\nretry later");
});
