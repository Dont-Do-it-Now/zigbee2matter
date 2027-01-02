# Offline diagnostic registry allocation paths

The diagnostic registry validated three counters through a temporary array,
constructed optional-field spread objects on every record, and copied
snapshots through an intermediate array of existing consumers. Direct counter
checks and stable literal record shapes now allocate only the returned
records and pre-sized snapshot array. All validation, redaction, identities,
optional-field absence, insertion order, and detached snapshot copies are
preserved; no actual device or routing behavior is involved.

Reproduce against review parent 7944eff (Node with TypeScript stripping):

```sh
git show 7944eff:lib/api/diagnostics.ts > /tmp/zigbee-before-diagnostics.ts
node --experimental-strip-types test/fork/api/diagnostics.benchmark.mjs /tmp/zigbee-before-diagnostics.ts
```

100 alternating pairs after 10 warmup pairs. 10,000 synthetic consumer IDs;
record workloads perform 100,000 updates and a final snapshot, snapshot
workload produces 30 snapshots of 10,000 records. Exact values checked every
sample. Final wall and process CPU P50/P95/P99 milliseconds:

| Workload | Wall before → after | CPU before → after |
| --- | --- | --- |
| Bare record | 14.067/26.806/230.288 → 9.289/13.092/18.850 | 15.109/28.988/214.393 → 9.291/13.126/18.882 |
| Optional fields | 25.039/53.062/102.641 → 14.472/23.447/31.973 | 25.061/52.748/102.394 → 14.500/23.613/32.003 |
| Snapshots | 16.215/26.532/51.825 → 5.610/10.926/14.469 | 16.250/27.131/50.805 → 5.702/11.321/14.955 |

An initial mutable-object candidate improved record writes but did not
consistently improve snapshot CPU/tails; stable literal shapes and explicit
snapshot copies replaced it. Final medians approximately 1.5×, 1.7× and
2.9× faster respectively. Shared-host tails vary. Temporary collections
are removed structurally; heap/idle CPU measurements are not claimed.

Synthetic counter-array dispatch red→green, 1,000-entry ordered serialized
snapshot/copy/optional-field fixture, 14/14 diagnostic, 8/8 resource and
7/7 typed-array JSON tests (29 total). Biome changed-file checks clean.
No real Zigbee devices, pairing, network, releases or deployed service.
