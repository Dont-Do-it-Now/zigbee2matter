# Offline measured-sample integrity

The numeric resource summarizer checked properties repeatedly rather than
aggregating the exact values it checked. Getter-backed synthetic rows could
pass finite/range validation and substitute CPU101, RAM-1 or RF-9 in the
aggregate; the overflow fallback re-read RAM values and could produce NaN.
The combined measurement also looked up each row in separate latency and
resource passes, and re-read validated path/scale fields when recording.

Capture each resource value once, count a fixed observed array extent and
collect latency from the same record during resource validation. Capture
path/scale/samples once. The ordinary RAM arithmetic sum/mean remains exact;
only when the finite sum would overflow, switch to an incremental mean
initialized from the previous finite sum and the newly validated value.
No second read or temporary per-resource arrays. Extreme overflow results
may differ by the last rounding bit from the previous two-pass mean;
the returned average remains finite and bounded. This addresses the
recorded resource/latency pair and resource aggregation, not arbitrary
concurrent mutation of standalone latency input, user hardware or RF
collection.

Node24.24.0/Vitest4.1.11 three existing pure review suites: expanded
RED46/49, candidate50/50 including 1,000 new extreme finite-mean cases;
Biome2.5.11 and strict isolated TypeScript check clean. 2,000 deterministic
ordinary resource and complete record pairs exactly equal previous
outputs. CPU8-pinned AB/BA same-process 80 samples/case, two final arms
P50 microseconds/call baseline→candidate:
- standalone 50 .284→.308/.441→.508
- standalone 100k dense 668.277→708.900/980.962→1058.387 (~6–8% cost)
- standalone 100k partial 983.860→1036.737/1282.896→1386.006 (~5–8%)
- complete record50 1.458→.782/2.293→1.277
- complete record100k 16401.926→13424.019/14883.188→12464.350
- complete record100k partial16897.921→14494.075/16165.243→13150.140.
A first overflow-state implementation cost ~50% on sparse standalone
summary and was replaced with the simpler numeric overflow sentinel.
P95/P99 noisy, e.g. dense standalone repeat P99 10804→16125us,
complete-record repeat P99 33526→41561us; no whole-system speed or
hardware/RF/CPU measurement claim. Only offline synthetic summaries.
