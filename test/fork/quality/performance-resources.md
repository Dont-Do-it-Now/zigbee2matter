# Synthetic performance resource summary

The performance contract summarizes already supplied metadata only. It does not collect live telemetry, invoke an adapter, access any network or device, or run a real platform measurement. The single-pass resource summary avoids temporary arrays created for failure count, CPU, RAM and RF metadata. It preserves ordinary arithmetic and missing/zero semantics; invalid count metadata (fractional, unsafe or overflowing) is rejected, and the average of even extreme finite memory samples stays finite. Sparse latency sample arrays are rejected instead of reporting missing percentiles.

## Reproduction

Compare the unchanged baseline `c62a5b2a1774fe09b7c75eb3a475ca3e34dc771b` and this review revision, passing their respective `lib/quality/performance.ts` paths to the same `scripts/bench-performance-resources.mjs`. Linux x64, Node 24.24.0, one fixed CPU (8 on measured host). Each synthetic fixture uses deterministic optional metrics, including deliberately missing values, and a synthetic failure flag. Ten warmup invocations, then 40 samples; explicit GC before each sample (excluded from timing). P50/P95/P99 elapsed and P50 process CPU milliseconds are recorded. Heap delta is `heapUsed` after minus before the call, not cumulative allocation or resident memory. Run baseline/candidate/candidate/baseline for each count, for example:

```sh
taskset -c 8 node --expose-gc scripts/bench-performance-resources.mjs ./lib/quality/performance.ts 100000 40
taskset -c 8 node --expose-gc scripts/bench-performance-resources.mjs ./lib/quality/performance.ts 1000000 40
```

Results for the final indexed implementation:

| Samples | Version/run | P50/P95/P99 (ms) | CPU P50 (ms) | Heap delta P50 (bytes) |
|---:|---|---|---:|---:|
| 100,000 | baseline A | 23.065/38.231/95.811 | 23.088 | 28,451,272 |
| 100,000 | candidate A | 0.592/5.124/8.179 | 0.603 | 1,000 |
| 100,000 | candidate B | 0.592/9.481/13.156 | 0.718 | 1,000 |
| 100,000 | baseline B | 22.330/31.497/135.740 | 22.346 | 28,451,272 |

Exact summary for 100,000 samples (both runs of both versions): `{"cpuPercent":49.99547331824439,"ramMb":499.5045045045045,"rfTxCount":415386,"attempts":100000,"failures":1031,"failureRate":0.01031}`.

| Samples | Version/run | P50/P95/P99 (ms) | CPU P50 (ms) | Heap delta P50 (bytes) |
|---:|---|---|---:|---:|
| 1,000,000 | baseline A | 187.634/275.158/304.366 | 187.671 | 35,209,824 |
| 1,000,000 | candidate A | 21.860/32.867/56.446 | 21.892 | 21,752 |
| 1,000,000 | candidate B | 23.753/30.935/101.641 | 23.786 | 21,752 |
| 1,000,000 | baseline B | 191.037/263.172/357.676 | 191.066 | 35,210,384 |

Exact summary for 1,000,000 samples (both runs of both versions): `{"cpuPercent":49.99996733330067,"ramMb":499.5,"rfTxCount":4153842,"attempts":1000000,"failures":10310,"failureRate":0.01031}`.

All elapsed CPU and heap measurements are **synthetic resource-summary operations**, not bridge performance, RF activity or device measurements. At 100,000 samples median elapsed falls by approximately 38–39×; at 1,000,000 by about 8×. The initial iterator-based one-pass prototype had larger observed heap deltas at one million samples; indexed traversal was subsequently measured instead. Heap delta can vary with GC and is not a claim about resident memory or exact bytes allocated. Tail latency still depends on the shared host; one million-sample P50 exceeds 10 ms. No runtime/device/network tests, release, dependency upgrades or whole-repository build are implied.

Source-linked Vitest tests: baseline 4/7 pass (3 expected failures for invalid count, overflowing mean and sparse latency); candidate 7/7 pass, including independent reference arithmetic over frozen input. Node 24.24.0, available cached Vitest 4.0.16 and TypeScript 5.9.3 strict standalone source/test typecheck passed; the repository's pinned newer dev dependency set was not installed for this offline measurement. This evidence does not constitute a full CI result.
