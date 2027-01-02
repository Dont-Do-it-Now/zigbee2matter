# Offline diagnostic identity validation

Review branch parent 1b349e6. The public typed registry method could receive
non-string identity fields at runtime, retaining arbitrary objects (and
nested metadata) in otherwise shallow-copied diagnostic snapshots. Require
a nonempty primitive string ID and a primitive string platform; the prior
empty-platform behavior is retained. Reject invalid values before modifying
the registry and do not stringify or include them in error messages.

Synthetic red case confirms previous acceptance; final 12/12 diagnostic,
8/8 resource summary and 7/7 typed-array JSON tests (27 total),
Biome changed-file checks clean. A previously recorded valid snapshot
remains exact after rejected calls.

Synthetic 10,000 records/sample, 100 fixed IDs, five warm-up and 50 alternating
pairs. Valid snapshots exactly equal before/after. Ordinary P50/P95/P99
1.767/18.507/44.020 → 1.769/16.344/56.346 ms; existing sensitive-regex workload
33.114/40.196/198.003 → 33.044/42.363/72.080 ms. Median effectively unchanged;
shared-host tails noisy, no performance claim. No actual Zigbee device,
pairing, network, release, or authentication behavior used or changed.
