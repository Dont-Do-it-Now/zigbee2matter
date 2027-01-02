# Offline diagnostic: prefixed HTTP header redaction

Parent review commit `48a7d83e1fb2f760cbf824754fd4f6c4dc6a7959`
(`fix/review-2026-12` only). The previous diagnostic sanitizer recognized
unquoted HTTP credential headers at the beginning of a line but missed
a common prefixed form, such as `request failed: Cookie: …`; inline
authorization schemes other than Bearer/Basic and equals-delimited
headers also escaped that check. These are local diagnostic display strings,
not request headers on the wire.

The unquoted header matcher now accepts an explicit delimiter before a
recognized header name and colon or equals after the name, preserving
the preceding context while masking the remainder of the line and
indented continuation lines. A later non-indented diagnostic remains
visible. The existing quoted structured-field handling runs first and
preserves ordinary JSON siblings when possible. A cheap candidate-name
test skips the broader header matcher on unrelated messages. This is a
conservative explicit-field display safeguard, not an arbitrary secret
detector or full HTTP/JSON parser; an inline header may mask additional
text on its own line. No transport, authentication, device, settings,
network or deployment behavior changes.

## Verification

Actual source and exact parent test file plus one new grouped regression,
Node 24.24.0, Vitest 4.1.11 and Biome 2.5.11 (isolated installed test
dependencies). Focused **14/15 baseline → 15/15 candidate**; exact prior
diagnostic/resource/stringify suites **31/32 baseline → 32/32 candidate**; Biome clean.
New fixtures cover prefixed Cookie, Digest Authorization, equals Set-Cookie
and X-API-Key, and folded continuation; all use synthetic tokens only.
Previously the cookie fixture exposed both values and the next folded
line. The corrected result masks them and retains the final non-indented
retry text. Existing structured credential sibling tests still pass.
Review workflow remains unchanged, pinned Node 22.13.0, test-only.

## Same-condition paired measurement

Actual original/candidate registry implementations, same synthetic
record/id/stats, error message strings prebuilt, 1,000 warmup records
per arm, 100 alternating A/B or B/A batches of 500 records; Node 24,
CPU8 and CPU7 affinity. P50/P95/P99 ns per record (includes validation,
bounded diagnostic processing and Map replacement; no network or UI).
Original/candidate error output identical on plain, ordinary colon/URL,
structured already-redacted and bounded ordinary fixtures. Inline output
intentionally changes. The first wider matcher prototype incurred extra
cost on bounded ordinary input; a candidate-name precheck was added and
the following are final measurements.

| Fixture | CPU8 A → B P50/P95/P99 ns | CPU7 A → B P50/P95/P99 ns |
|---|---|---|
| Plain | 107.08/202.90/618.80 → 84.28/453.47/4402.13 | 94.50/506.13/10455.86 → 103.05/589.02/5076.92 |
| Ordinary colon/URL | 2206.66/3192.22/14495.41 → 1870.93/2782.11/11193.94 | 2358.28/3497.49/6116.04 → 1932.76/2671.13/8336.58 |
| Structured credential | 3411.43/4428.24/11494.20 → 3614.88/4442.61/14237.66 | 3743.36/12268.49/17613.55 → 3956.56/5602.38/12569.72 |
| Prefixed header | 2698.98/4198.95/10610.21 → 3282.91/10787.02/24571.07 | 2676.30/6011.89/11648.69 → 3195.25/7366.77/11984.40 |
| Bounded ordinary (~2K chars) | 21552.53/30117.77/37596.81 → 22353.08/30092.85/57422.28 | 22684.88/36163.54/56570.83 → 22360.85/44985.77/52242.69 |

The newly masked inline credentials have a measurable ~0.52–0.58 μs median
cost; existing structured strings have a smaller cost. Ordinary messages
are similar or faster in these runs; tails are noisy. No blanket speed,
allocation or CPU claim; the improvement is explicit diagnostic privacy.
No real credentials, device, live Zigbee/Matter bridge, network or settings
were read or changed.
