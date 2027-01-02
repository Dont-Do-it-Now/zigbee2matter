# Local diagnostic: escaped credential names and structured values

Exact review parent `6e193f3845d6c78c2e9905407eb43451b9c701f7`. The
previous explicit-field sanitizer handled literal quoted keys, including
prefixed HTTP headers, but a recognized JSON credential key could be
written with Unicode escapes and bypass literal matching. JSON also
permits newlines around the colon; numeric or boolean credential values
and malformed unquoted values could bypass the quoted-value match.

The bounded string sanitizer now inspects only quoted, key-shaped
tokens containing a JSON Unicode escape and followed by a delimiter.
A bounded single string token is decoded without evaluating arbitrary
objects; normalize only exact known ASCII credential names, never
ordinary escaped keys or values. Existing quoted-header and prefixed
unquoted handling stays in place. JSON whitespace around the key
delimiter is allowed; complete quoted values and JSON scalars preserve
ordinary following siblings. Containers, truncated or malformed values
of explicitly known credential keys are masked through the remainder
rather than guessing an untrusted value boundary.

This is still conservative explicit-field diagnostic redaction, not a
general JSON/HTTP parser or arbitrary secret detector. A malformed
credential value may suppress later diagnostic text. No authentication,
network, bridge/device, user settings or deployment changes.

## Verification

Actual exact previous source/new source, isolated Node 24.24.0,
Vitest 4.1.11 and Biome 2.5.11. All prior review pure diagnostic,
resource and stringify tests plus the new regressions:
**33/40 baseline → 40/40 candidate**. Biome clean. New tests exercise
escaped names/arrays, unrelated literal backslash-u and escaped keys,
pretty JSON whitespace, a distinct key with escaped trailing newline,
scalar and malformed values, every supported credential-name family
with all key units escaped, and a truncated bounded credential value.
All fixtures are synthetic; no real secrets, device, account or
network used. Previous R20 prefixed-header and structured sibling
tests continue passing. Review workflow unchanged (Node 22.13.0,
test-only).

## Same-condition paired measurement

Actual previous/candidate DiagnosticRegistry in the same Node 24
process. Synthetic prebuilt inputs, same id/stats, 1,000 warmup records
per arm, 100 alternating A/B or B/A batches of 500 records, independent
logical CPU8 and CPU7. P50/P95/P99 ns/record; includes actual local
validation, sanitizer and map replacement. Ordinary, prefixed inline,
raw structured and noncredential escaped strings had exact output
parity. Escaped credential/scalar fixtures intentionally changed.
A broad all-quoted-token scanning prototype incurred greater overhead
for unrelated escaped messages; final regex limits inspection to
key-shaped escaped tokens before a colon.

| Fixture | CPU8 A → B P50/P95/P99 ns | CPU7 A → B P50/P95/P99 ns |
|---|---|---|
| Plain | 126.18/343.44/2807.30 → 133.17/687.35/5311.15 | 83.60/457.78/9527.80 → 95.62/308.06/3118.18 |
| Ordinary colon | 2214.41/2854.53/4493.08 → 2218.62/2669.88/6971.23 | 1346.46/7458.80/30034.83 → 1356.44/11485.01/29127.77 |
| Raw structured | 4169.92/9757.33/12768.29 → 4151.40/14647.09/21493.76 | 4365.26/18099.90/42373.14 → 4366.26/19569.74/27296.98 |
| Prefixed inline | 3306.34/4057.89/7466.49 → 3333.49/5054.71/8211.01 | 3258.13/3912.41/7782.09 → 3258.87/3930.67/10013.51 |
| Escaped ordinary | 2480.03/3035.13/3152.65 → 4292.73/4836.59/9277.57 | 2497.94/3012.17/3148.70 → 4000.32/4712.15/6775.38 |
| Escaped credential | 5326.04/6020.46/12923.84 → 10678.91/18780.82/26757.79 | 5171.27/5703.89/13213.25 → 9801.95/11386.62/26112.46 |
| Scalar credential | 2476.38/4489.69/8662.62 → 4310.90/6992.16/16206.94 | 3844.00/9935.70/19489.51 → 6464.46/18415.29/35457.62 |
| Bounded ordinary | 10408.13/22270.98/39925.48 → 10668.90/23801.37/38760.33 | 21653.56/29102.34/48304.37 → 21604.19/31172.63/51040.12 |

The newly handled escaped/structured cases incur a measured local median
cost (~1.5–1.8 μs for the unrelated escaped-key fixture, ~4.6–5.4 μs for
the escaped credential fixture) for the more complete privacy check.
Ordinary/prefixed/previous structured medians remain close, with noisy
tails. No blanket speed, allocation, idle CPU or bridge runtime claim.
