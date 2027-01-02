# Offline stable JSON: typed floating-point numbers

The stable serializer is used by the frontend and bridge event/response
formatting. Ordinary numeric properties already map non-finite values to
JSON null, but the typed-array fast path interpolated NaN and infinities
literally, producing invalid JSON. The fix matches JSON.stringify for
floating numeric arrays without changing the established quoted bigint
format, sorted extra properties, or the finite integer fast path.
Integer classification uses the intrinsic typed-array tag (cross-realm
and unaffected by a spoofed own Symbol.toStringTag); unknown or floating
types use the finite-number check.

Verification on Node 24.24.0 / Vitest 4.1.11 (isolated public dependencies):
original exact serializer source 2/8, candidate 8/8, including the
existing serializer fixture extracted without importing device-related
utilities. Seven new tests cover Float32/64, cross-realm, spoofed tag,
Float16 when supported, nested data, finite/bigint/extra fields,
and 200 seeded arrays x four representations matching native JSON.
Changed source/tests pass Biome 2.5.11 with repository config and isolated
strict TypeScript 7.0.2 typecheck. Full project build, integration,
device and network tests were not run.

Finite-control microbenchmark on CPU 8, 1,024 elements per array wrapped in
one object, 31 alternating batches of 500 calls after five warm-ups,
exact old/new string comparison, microseconds/call P50/P95/P99:

| Type | Before | After |
| --- | ---: | ---: |
| Uint8 | 82.718 / 113.632 / 151.997 | 83.084 / 135.025 / 136.550 |
| Float64 | 274.593 / 538.896 / 923.017 | 277.001 / 711.063 / 812.099 |
| BigInt64 | 191.394 / 255.417 / 716.544 | 182.592 / 440.070 / 678.669 |

Finite-path medians are nearly unchanged for numeric values. Tails are
mixed on the shared host; no speedup or native resource claim is made.
The improvement is JSON correctness. Review branch only, no release,
hardware connection, user data, or deployment.
