import {describe, expect, it} from "vitest";
import {
    createPerformancePlan,
    PERFORMANCE_PATHS,
    PERFORMANCE_SCALES,
    type PerformanceSample,
    recordPerformance,
    summarizeLatency,
    summarizeResources,
} from "../../../lib/quality/performance";

describe("T070 performance contract", () => {
    it("protects the runtime path and scale contract from caller mutation", () => {
        const oldPath = PERFORMANCE_PATHS[0];
        const oldScale = PERFORMANCE_SCALES[0];
        try {
            expect(Reflect.set(PERFORMANCE_PATHS, 0, "unplanned")).toBe(false);
            expect(Reflect.set(PERFORMANCE_SCALES, 0, 999)).toBe(false);
            expect(Reflect.deleteProperty(PERFORMANCE_PATHS, "1")).toBe(false);
            expect(Reflect.set(PERFORMANCE_SCALES, "length", 0)).toBe(false);
            expect(PERFORMANCE_PATHS).toEqual(["event", "routing", "scheduling"]);
            expect(PERFORMANCE_SCALES).toEqual([50, 100, 250, 500]);
            const plan = createPerformancePlan();
            expect(plan.measurements).toEqual(
                ["event", "routing", "scheduling"].flatMap((path) => [50, 100, 250, 500].map((scale) => ({path, scale, status: "NOT_RUN"}))),
            );
            expect(() => recordPerformance({path: "unplanned" as typeof oldPath, scale: 50, samples: [{latencyMs: 1}]})).toThrow();
            expect(() => recordPerformance({path: "event", scale: 999 as typeof oldScale, samples: [{latencyMs: 1}]})).toThrow();
            expect(recordPerformance({path: "event", scale: 50, samples: [{latencyMs: 1}]}).status).toBe("RECORDED");
        } finally {
            // Restore the old implementation if this regression test fails.
            Reflect.set(PERFORMANCE_PATHS, 0, oldPath);
            Reflect.set(PERFORMANCE_SCALES, 0, oldScale);
        }
    });

    it("does not let one plan corrupt the shared metrics of later plans", () => {
        const first = createPerformancePlan();
        const original = [...first.metrics];
        try {
            expect(Reflect.set(first.metrics, 0, "unplanned")).toBe(false);
            expect(Reflect.deleteProperty(first.metrics, "4")).toBe(false);
            expect(Reflect.set(first.metrics, "length", 0)).toBe(false);
            expect(createPerformancePlan().metrics).toEqual(["latency", "cpu", "ram", "failureRate", "rfTxCount"]);
            // Per-plan measurements remain independent objects for consumers.
            first.measurements[0].status = "RECORDED";
            expect(createPerformancePlan().measurements[0].status).toBe("NOT_RUN");
        } finally {
            for (const [index, metric] of original.entries()) Reflect.set(first.metrics, index, metric);
        }
    });

    it("records latency and resource summaries without inventing samples", () => {
        const measurement = recordPerformance({
            path: "routing",
            scale: 50,
            samples: [
                {latencyMs: 1, cpuPercent: 10, ramMb: 20, rfTxCount: 2},
                {latencyMs: 5, cpuPercent: 30, ramMb: 40, rfTxCount: 3, failed: true},
                {latencyMs: 10, cpuPercent: 20, ramMb: 30, rfTxCount: 4},
            ],
        });

        expect(measurement.status).toBe("RECORDED");
        expect(measurement.latency).toMatchObject({sampleCount: 3, p50: 5, p95: 10, p99: 10});
        expect(measurement.resources).toMatchObject({attempts: 3, failures: 1, failureRate: 1 / 3, rfTxCount: 9});
    });

    it("rejects empty or invalid samples instead of returning a passing metric", () => {
        expect(() => summarizeLatency([])).toThrow();
        expect(() => summarizeResources([{latencyMs: 1, cpuPercent: 101}])).toThrow();
        expect(() => recordPerformance({path: "event", scale: 50, samples: []})).toThrow();
    });

    it("rejects malformed failure indicators instead of counting them as successful attempts", () => {
        for (const failed of [null, "true", "false", 1, 0, [], {}]) {
            const sample = {latencyMs: 1, failed} as unknown as PerformanceSample;
            expect(() => summarizeResources([sample])).toThrow();
            expect(() => recordPerformance({path: "event", scale: 50, samples: [sample]})).toThrow();
        }
        expect(summarizeResources([{latencyMs: 1}, {latencyMs: 1, failed: false}, {latencyMs: 1, failed: true}])).toMatchObject({
            attempts: 3,
            failures: 1,
            failureRate: 1 / 3,
        });
    });

    it("rejects non-record resource samples rather than inventing successful attempts", () => {
        for (const sample of [null, 0, false, "sample", []]) {
            expect(() => summarizeResources([sample as unknown as PerformanceSample])).toThrow();
        }
        expect(() => summarizeResources(new Array<PerformanceSample>(1))).toThrow();
    });

    it("averages only recorded metrics and preserves explicit zero values", () => {
        expect(
            summarizeResources([
                {latencyMs: 1, cpuPercent: 0, ramMb: 10, rfTxCount: 0},
                {latencyMs: 2, ramMb: 20, failed: true},
                {latencyMs: 3, cpuPercent: 30, rfTxCount: 5},
                {latencyMs: 4},
            ]),
        ).toEqual({cpuPercent: 15, ramMb: 15, rfTxCount: 5, attempts: 4, failures: 1, failureRate: 1 / 4});
        expect(summarizeResources([{latencyMs: 1}])).toEqual({
            cpuPercent: undefined,
            ramMb: undefined,
            rfTxCount: undefined,
            attempts: 1,
            failures: 0,
            failureRate: 0,
        });
    });

    it("rejects fractional or unsafe aggregate count metadata", () => {
        expect(() => summarizeResources([{latencyMs: 1, rfTxCount: 1.5}])).toThrow();
        expect(() => summarizeResources([{latencyMs: 1, rfTxCount: Number.MAX_SAFE_INTEGER + 1}])).toThrow();
        expect(() =>
            summarizeResources([
                {latencyMs: 1, rfTxCount: Number.MAX_SAFE_INTEGER},
                {latencyMs: 2, rfTxCount: 1},
            ]),
        ).toThrow();
        expect(summarizeResources([{latencyMs: 1, rfTxCount: Number.MAX_SAFE_INTEGER}]).rfTxCount).toBe(Number.MAX_SAFE_INTEGER);
    });

    it("keeps the mean of finite memory samples finite even when their sum overflows", () => {
        const max = Number.MAX_VALUE;
        expect(
            summarizeResources([
                {latencyMs: 1, ramMb: max},
                {latencyMs: 2, ramMb: max},
            ]).ramMb,
        ).toBe(max);
        expect(summarizeResources([{latencyMs: 1, ramMb: max}, {latencyMs: 2}, {latencyMs: 3, ramMb: max / 2}]).ramMb).toBe(max * 0.75);
    });

    it("rejects sparse latency arrays rather than inventing a percentile", () => {
        const sparse = new Array<number>(3);
        sparse[0] = 1;
        expect(() => summarizeLatency(sparse)).toThrow();
    });

    it("preserves exact nearest-rank values for sorted, shuffled, duplicate and signed-zero inputs", () => {
        let seed = 123;
        for (const length of [1, 64, 1023, 1024, 4096, 10000]) {
            const fixture = Array.from({length}, () => {
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                return (seed % 1000) / 23;
            });
            const sorted = [...fixture].sort((a, b) => a - b);
            const zeros = fixture.map((x, i) => (i % 2 === 0 ? (i % 4 === 0 ? -0 : 0) : x));
            for (const values of [fixture, sorted, [...sorted].reverse(), zeros]) {
                const input = Object.freeze([...values]);
                const reference = [...input].sort((a, b) => a - b);
                const expected = (ratio: number) => reference[Math.ceil(reference.length * ratio) - 1];
                const result = summarizeLatency(input);
                expect(result).toEqual({sampleCount: input.length, unit: "ms", p50: expected(0.5), p95: expected(0.95), p99: expected(0.99)});
                expect(input).toEqual(values);
            }
        }
        const invalid = Array.from({length: 2048}, () => 0);
        invalid[2047] = Number.POSITIVE_INFINITY;
        expect(() => summarizeLatency(invalid)).toThrow();
    });

    it("matches the reference arithmetic on a deterministic partial-sample fixture without mutation", () => {
        const samples = Object.freeze(
            Array.from({length: 3000}, (_, index) =>
                Object.freeze({
                    latencyMs: index % 101,
                    cpuPercent: index % 7 ? index % 101 : undefined,
                    ramMb: index % 11 ? index % 1000 : undefined,
                    rfTxCount: index % 13 ? index % 10 : undefined,
                    failed: index % 97 === 0,
                }),
            ),
        );
        const cpu = samples.flatMap((sample) => (sample.cpuPercent === undefined ? [] : [sample.cpuPercent]));
        const ram = samples.flatMap((sample) => (sample.ramMb === undefined ? [] : [sample.ramMb]));
        const rf = samples.flatMap((sample) => (sample.rfTxCount === undefined ? [] : [sample.rfTxCount]));
        const failures = samples.filter((sample) => sample.failed).length;
        expect(summarizeResources(samples)).toEqual({
            cpuPercent: cpu.reduce((sum, value) => sum + value, 0) / cpu.length,
            ramMb: ram.reduce((sum, value) => sum + value, 0) / ram.length,
            rfTxCount: rf.reduce((sum, value) => sum + value, 0),
            attempts: samples.length,
            failures,
            failureRate: failures / samples.length,
        });
    });

    it("aggregates exactly the resource field values that were validated", () => {
        let cpuReads = 0;
        let ramReads = 0;
        let rfReads = 0;
        let failureReads = 0;
        const sample: PerformanceSample = {
            latencyMs: 5,
            get cpuPercent() {
                return ++cpuReads <= 4 ? 25 : 101;
            },
            get ramMb() {
                return ++ramReads <= 3 ? 50 : -1;
            },
            get rfTxCount() {
                return ++rfReads <= 3 ? 3 : -9;
            },
            get failed() {
                return ++failureReads !== 1;
            },
        };
        expect(summarizeResources([sample])).toEqual({
            cpuPercent: 25,
            ramMb: 50,
            rfTxCount: 3,
            attempts: 1,
            failures: 0,
            failureRate: 0,
        });
        expect([cpuReads, ramReads, rfReads, failureReads]).toEqual([1, 1, 1, 1]);
    });

    it("keeps a finite overflow-safe RAM mean without re-reading resource properties", () => {
        let firstReads = 0;
        let secondReads = 0;
        const first = {
            latencyMs: 1,
            get ramMb() {
                return ++firstReads <= 4 ? Number.MAX_VALUE : Number.NaN;
            },
        };
        const second = {
            latencyMs: 2,
            get ramMb() {
                return ++secondReads <= 4 ? Number.MAX_VALUE / 2 : Number.NaN;
            },
        };
        expect(summarizeResources([first, {latencyMs: 3}, second]).ramMb).toBe(Number.MAX_VALUE * 0.75);
        expect([firstReads, secondReads]).toEqual([1, 1]);
    });

    it("records latency and resources from the same validated sample records and identity", () => {
        let rowReads = 0;
        let listReads = 0;
        let pathReads = 0;
        let scaleReads = 0;
        const samples = [{latencyMs: 5, cpuPercent: 10, failed: false}];
        Object.defineProperty(samples, "0", {
            get() {
                return ++rowReads === 1 ? {latencyMs: 5, cpuPercent: 10, failed: false} : {latencyMs: 999, cpuPercent: 90, failed: true};
            },
        });
        const result = recordPerformance({
            get path() {
                return ++pathReads === 1 ? "event" : "routing";
            },
            get scale() {
                return ++scaleReads === 1 ? 50 : 500;
            },
            get samples() {
                listReads++;
                return samples;
            },
        });
        expect(result).toMatchObject({
            path: "event",
            scale: 50,
            latency: {sampleCount: 1, p50: 5, p95: 5, p99: 5},
            resources: {attempts: 1, failures: 0, failureRate: 0, cpuPercent: 10},
        });
        expect([rowReads, listReads, pathReads, scaleReads]).toEqual([1, 1, 1, 1]);
    });

    it("uses a finite stable mean for multiple large samples after overflow", () => {
        let seed = 5521;
        for (let trial = 0; trial < 1000; trial++) {
            const normalized = Array.from({length: 8}, () => {
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                return (seed % 1000) / 1000;
            });
            normalized[0] = 1;
            normalized[1] = 1;
            const samples = normalized.map((value) => ({latencyMs: 1, ramMb: value * Number.MAX_VALUE}));
            const expected = normalized.reduce((sum, value) => sum + value, 0) / normalized.length;
            const mean = summarizeResources(samples).ramMb;
            expect(typeof mean).toBe("number");
            expect(Number.isFinite(mean)).toBe(true);
            expect(Math.abs((mean ?? 0) / Number.MAX_VALUE - expected)).toBeLessThan(2e-15);
        }
    });

    it("uses exactly the already-validated observations for ordered nearest ranks", () => {
        let reads = 0;
        const samples = [1, 2, 3];
        Object.defineProperty(samples, "1", {
            get() {
                return ++reads === 1 ? 2 : Number.NaN;
            },
        });
        expect(summarizeLatency(samples)).toEqual({sampleCount: 3, unit: "ms", p50: 2, p95: 3, p99: 3});
        expect(reads).toBe(1);
        let singleReads = 0;
        const single = [0];
        Object.defineProperty(single, "0", {
            get() {
                return ++singleReads === 1 ? -0 : Number.NaN;
            },
        });
        expect(summarizeLatency(single)).toEqual({sampleCount: 1, unit: "ms", p50: -0, p95: -0, p99: -0});
        expect(singleReads).toBe(1);
    });

    it("revalidates the actual unordered snapshot rather than sorting changed invalid values", () => {
        for (const count of [3, 2048]) {
            let reads = 0;
            const samples = Array.from({length: count}, (_, i) => i);
            Object.defineProperty(samples, "0", {
                get() {
                    return ++reads === 1 ? 100 : Number.POSITIVE_INFINITY;
                },
            });
            expect(() => summarizeLatency(samples)).toThrow("latency samples must be finite non-negative numbers");
        }
    });

    it("retains original zero order at each nearest rank even in large mixed typed-sort workloads", () => {
        for (const zeroRatio of [0.51, 0.96, 0.995]) {
            const count = 4096;
            const zeroCount = Math.ceil(count * zeroRatio);
            const samples = Array.from({length: count}, (_, i) => (i < zeroCount ? (i % 3 === 0 ? -0 : 0) : (i % 101) + 1));
            // Force an inversion while retaining the order of both zero signs.
            const last = samples.pop();
            if (last === undefined) throw new Error("fixture must be nonempty");
            samples.splice(0, 0, last);
            const reference = [...samples].sort((a, b) => a - b);
            const result = summarizeLatency(samples);
            expect(Object.is(result.p50, reference[Math.ceil(count * 0.5) - 1])).toBe(true);
            expect(Object.is(result.p95, reference[Math.ceil(count * 0.95) - 1])).toBe(true);
            expect(Object.is(result.p99, reference[Math.ceil(count * 0.99) - 1])).toBe(true);
        }
    });
});
