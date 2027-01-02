# Offline performance plan contract immutability

The TypeScript `as const` tuples for measurement paths, scales and metric
labels were still mutable ordinary JavaScript arrays at runtime. A consumer
could change the accepted path/scale contract for all later records or mutate a
plan's shared metric labels so that later plans silently described different
metrics. These are fixed measurement dimensions, not user configuration.

Freeze the three primitive tuples once at module initialization. This preserves
the exact existing 3 paths, 4 scales, 5 metric labels and 12 NOT_RUN plan
measurements without allocating new shared label arrays per plan. Each plan
still owns its measurement rows; changing a row in one plan does not mutate
another plan. Unknown paths and scales remain rejected. No measurement execution,
hardware access, configuration, production behavior, release or deploy changed.

Node 24 / Vitest 4.1.11: new regressions RED 53/55 (the two runtime mutation
assertions failed), GREEN 55/55 across diagnostics, performance and stringify.
Coverage includes rejected runtime mutation/deletion/length change, exact
plan dimensions and successful valid measurement recording. Strict TypeScript
and Biome checks passed. This is a correctness change, not a measured speedup.
