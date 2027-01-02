# Offline latency observation and stable rank integrity

The previous latency summary validated array elements, but then read the
ordered percentile elements again or created an unordered copy without
validating its observations. A getter-backed ordered sample could return
NaN after passing validation; a changing unordered sample could inject
Infinity into the sort. Capture ordered percentile ranks during the same
validation pass, with zero additional sample arrays. Upon the first
inversion, use a fixed-size final snapshot and validate every element
actually copied before sorting. Discovery may read an unordered prefix
twice, but the recorded ranks are from the fully validated final
snapshot, never unchecked later property reads. Sparse and non-finite
inputs remain invalid. This is not an atomic snapshot guarantee for
arbitrary concurrent input mutation.

For large unordered inputs retain native Float64Array numeric sorting
even when signed zeros occur. Since all accepted latencies are
nonnegative, zeros occupy the first ranks; capture the original zero
sign at the requested rank during the validated copy. Return that sign
rather than the native sort's -0-first ordering. This matches previous
stable JS numeric sort results without sorting all such inputs through
a JS comparator. No additional per-sample rank arrays introduced.

Actual Node24.24.0/Vitest4.1.11 all three pure review suites expanded RED
51/53 then candidate53/53, Biome2.5.11 and strict isolated TS check
clean. Ordered getter and n=1 (all ranks coincide) observed once;
unordered short/typed snapshots reject changed invalid values. Existing
signed-zero, sparse/invalid, sorted/unsorted and resource tests retained.
6,000 deterministic generated ordinary and signed-zero rank results
match previous values exactly (Object.is for zero signs).

Two CPU8-pinned AB/BA same-process 80 samples per case, P50 us/call old→new:
short50 16.006→15.771 /5.829→6.728 (one +.899us safety cost);
100k ordered953.093→545.708 /466.464→185.887;
100k reverse9506.579→9097.344 /5705.414→5431.834;
100k random13951.516→14139.021 /14102.667→14413.592 (~1–2% overhead);
100k mixed signed-zero39994.120→10513.747 /37831.967→10406.101;
100k ordered zero451.505→257.741 /238.899→140.091.
Tail timing noisy including reverse first P99 22989→41559us; full logs
local. These are synthetic latency-summary computations, not actual
hardware/CPU/radio latency measurements; no network, hardware or deploy.
