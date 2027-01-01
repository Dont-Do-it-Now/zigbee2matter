import {describe, expect, it} from "vitest";
import {recordPerformance, summarizeLatency, summarizeResources} from "../../../lib/quality/performance";

describe("T070 performance contract", () => {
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
        expect(summarizeResources([{latencyMs: 1, ramMb: max}, {latencyMs: 2, ramMb: max}]).ramMb).toBe(max);
        expect(summarizeResources([{latencyMs: 1, ramMb: max}, {latencyMs: 2}, {latencyMs: 3, ramMb: max / 2}]).ramMb).toBe(max * 0.75);
    });

    it("rejects sparse latency arrays rather than inventing a percentile", () => {
        const sparse = new Array<number>(3);
        sparse[0] = 1;
        expect(() => summarizeLatency(sparse)).toThrow();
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
});
