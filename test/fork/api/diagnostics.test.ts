import {describe, expect, it} from "vitest";
import {DiagnosticRegistry} from "../../../lib/api/diagnostics";

describe("offline diagnostic snapshot", () => {
    it("records only validated counter fields and the explicit identity", () => {
        const registry = new DiagnosticRegistry();
        const stats = {
            queued: 3, dropped: 1, errors: 0,
            id: "unexpected", platform: "wrong", latencyMs: -1,
            lastError: "unexpected", extra: {fixture: true},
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
        const stats = {get queued() { return ++reads === 1 ? 3 : -7; }, dropped: 0, errors: 0};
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
