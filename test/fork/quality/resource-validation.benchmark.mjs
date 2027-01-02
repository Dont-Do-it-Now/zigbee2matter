// Offline pure source benchmark using synthetic sample records only.
import {strict as assert} from "node:assert";
import {resolve} from "node:path";
import {performance} from "node:perf_hooks";
import {pathToFileURL} from "node:url";
import {summarizeResources as candidate} from "../../../lib/quality/performance.ts";

const previous = resolve(process.argv[2]);
const {summarizeResources: baseline} = await import(pathToFileURL(resolve(previous, "lib/quality/performance.ts")).href);
const pairs = Number(process.argv[3] ?? 100);
if (!Number.isInteger(pairs) || pairs < 1 || pairs > 200) throw new Error("pairs must be 1–200");
const quantiles = (values) =>
    [0.5, 0.95, 0.99].map((p) =>
        values
            .slice()
            .sort((a, b) => a - b)
            [Math.ceil(p * values.length) - 1].toFixed(4),
    );
for (const [label, input] of [
    ["bare 100k", Array.from({length: 100000}, (_, i) => ({latencyMs: i % 17}))],
    [
        "mixed 100k",
        Array.from({length: 100000}, (_, i) => ({
            latencyMs: i % 17,
            failed: i % 9 === 0 ? true : i % 11 === 0 ? false : undefined,
            cpuPercent: i % 7 === 0 ? undefined : i % 100,
            ramMb: i % 11 === 0 ? undefined : i % 1000,
            rfTxCount: i % 13 === 0 ? undefined : i % 10,
        })),
    ],
]) {
    const methods = [baseline, candidate];
    const expected = baseline(input);
    const wall = [[], []];
    const cpu = [[], []];
    assert.deepEqual(candidate(input), expected);
    for (let i = -10; i < pairs; i++)
        for (const side of [i & 1, 1 - (i & 1)]) {
            const start = performance.now();
            const used = process.cpuUsage();
            const actual = methods[side](input);
            const elapsed = performance.now() - start;
            const consumed = process.cpuUsage(used);
            assert.deepEqual(actual, expected);
            if (i >= 0) {
                wall[side].push(elapsed);
                cpu[side].push((consumed.user + consumed.system) / 1000);
            }
        }
    console.log(label, "wall P50/P95/P99 ms", wall.map(quantiles), "CPU", cpu.map(quantiles));
}
for (const failed of [null, "true", "false", 1, 0, [], {}]) {
    const input = [{latencyMs: 1, failed}];
    assert.equal(baseline(input).failures, 0);
    assert.throws(() => candidate(input));
}
