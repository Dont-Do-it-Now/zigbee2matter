import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {pathToFileURL} from "node:url";

// Pure synthetic metadata; no device, bridge, network or recorded samples.
const [modulePath, nText, samplesText] = process.argv.slice(2);
const count = Number(nText);
const repeats = Number(samplesText);
if (!modulePath || !Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(repeats) || repeats <= 0 || !global.gc) {
    throw new Error("usage: node --expose-gc <script> <performance.ts> <count> <repeats>");
}
const {summarizeResources} = await import(pathToFileURL(modulePath).href);
const input = Array.from({length: count}, (_, index) => ({
    latencyMs: index % 101,
    cpuPercent: index % 7 ? index % 101 : undefined,
    ramMb: index % 11 ? index % 1000 : undefined,
    rfTxCount: index % 13 ? index % 10 : undefined,
    failed: index % 97 === 0,
}));
const expected = summarizeResources(input);
for (let index = 0; index < 10; index++) summarizeResources(input);
const times = [];
const heap = [];
const cpu = [];
for (let index = 0; index < repeats; index++) {
    global.gc();
    const before = process.memoryUsage().heapUsed;
    const startCpu = process.cpuUsage();
    const started = performance.now();
    const result = summarizeResources(input);
    times.push(performance.now() - started);
    const elapsedCpu = process.cpuUsage(startCpu);
    cpu.push((elapsedCpu.user + elapsedCpu.system) / 1000);
    heap.push(process.memoryUsage().heapUsed - before);
    assert.deepEqual(result, expected);
}
const p = (values, ratio) => values.sort((left, right) => left - right)[Math.ceil(values.length * ratio) - 1];
console.log(
    JSON.stringify({
        node: process.version,
        count,
        repeats,
        expected,
        p50: p(times, 0.5),
        p95: p(times, 0.95),
        p99: p(times, 0.99),
        cpuP50: p(cpu, 0.5),
        heapDeltaP50: p(heap, 0.5),
    }),
);
