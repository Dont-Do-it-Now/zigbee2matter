# Offline resource sample validation

Parent b6d5d78 (fix/review-2026-12 review branch). The pure performance
summary previously treated every failure flag other than literal true
as a successful attempt: null, "true", "false", numbers, arrays or
objects. Primitive non-record entries also counted as valid attempts.
These malformed samples could silently produce a false zero failure rate.

Reject non-record samples and any present non-boolean failure indicator.
Absent flags and explicit false retain the established no-failure
semantics; literal true is counted as before. No coercion, device access,
network, actual measurement, or recorded data mutation is performed.

Tests reproduced two failing fixture groups on parent. Final tests:
14 diagnostics, 10 performance, 7 stringify, all 31 pass. Existing
ordinary and partial-sample arithmetic remains exact.

Run `node --experimental-strip-types test/fork/quality/resource-validation.benchmark.mjs /path/to/b6d5d78-sources 100`.
Node 24.24; 100 paired alternating samples, 10 warmups, exact valid
summary parity, offline synthetic inputs:

Wall P50/P95/P99 ms:
- 100k bare rows: .1262/.3035/.6308 -> .3616/1.1759/1.3362.
- 100k mixed optional metrics: 2.9785/5.1969/10.4710 ->
  2.9909/4.3689/7.6065.

CPU P50 .129 -> .369 ms and 2.993 -> 3.001 ms respectively.
Minimal rows incur about .24 ms per 100k records (~2.4 ns/row) for
runtime input validation, while the first mixed run was essentially unchanged. A repeated run after
formatting the harness measured bare .105/.407/.645 -> .383/1.217/1.724
and mixed 3.212/3.408/3.706 -> 3.706/3.876/3.926 ms wall; the second
mixed run incurred about 0.49 ms per 100k. This is a correctness fix,
not a speed claim. Benchmarks
do not measure live device, coordinator, firmware, deployment or idle CPU.
