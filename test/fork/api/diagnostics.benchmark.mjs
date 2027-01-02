import assert from "node:assert/strict";
import {resolve} from "node:path";
import {performance} from "node:perf_hooks";
import {pathToFileURL} from "node:url";

const baseline = process.argv[2];
if (!baseline) throw new Error("usage: node --experimental-strip-types diagnostics.benchmark.mjs <before.ts>");
const {DiagnosticRegistry: Before} = await import(pathToFileURL(resolve(baseline)).href);
const {DiagnosticRegistry: After} = await import(new URL("../../../lib/api/diagnostics.ts", import.meta.url));

const ids = Array.from({length: 10000}, (_, i) => `fixture-${i}`);
const stats = {queued: 3, dropped: 1, errors: 0};
const percentile = (values, p) =>
    values
        .slice()
        .sort((a, b) => a - b)
        [Math.ceil(values.length * p) - 1].toFixed(3);
for (const name of ["record bare", "record optional", "snapshot"]) {
    const registries = [Before, After].map((R) => new R());
    for (const r of registries) for (const id of ids) r.record(id, "local", stats, 0, "fixture");
    const run = registries.map((r) => () => {
        if (name === "snapshot") {
            let value;
            for (let i = 0; i < 30; i++) value = r.snapshot(1);
            return value;
        }
        if (name === "record optional") {
            for (let i = 0; i < 100000; i++) r.record(ids[i % ids.length], "local", stats, 0, "ordinary");
        } else {
            for (let i = 0; i < 100000; i++) r.record(ids[i % ids.length], "local", stats);
        }
        return r.snapshot(1);
    });
    const expected = run[0]();
    assert.deepEqual(run[1](), expected);
    const wall = [[], []];
    const cpu = [[], []];
    for (let i = -10; i < 100; i++)
        for (const side of [i & 1, 1 - (i & 1)]) {
            const startCpu = process.cpuUsage();
            const start = performance.now();
            const value = run[side]();
            const elapsed = performance.now() - start;
            const c = process.cpuUsage(startCpu);
            assert.deepEqual(value, expected);
            if (i >= 0) {
                wall[side].push(elapsed);
                cpu[side].push((c.user + c.system) / 1000);
            }
        }
    console.log(
        name,
        "wall",
        wall.map((v) => [0.5, 0.95, 0.99].map((p) => percentile(v, p))),
        "cpu",
        cpu.map((v) => [0.5, 0.95, 0.99].map((p) => percentile(v, p))),
    );
}
