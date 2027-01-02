# Offline stable JSON typed-array identity and extent

The stable serializer classified ArrayBuffer views using a local
`instanceof DataView` test and then read the public `length` property
as the typed-array extent. A DataView created in another realm and
carrying enumerable diagnostic properties instead produced a fabricated
`{"0":null}`. A typed array with a shadowed public length of 5 but
three elements generated invalid JSON containing `undefined` indices;
a hidden length getter could throw or be invoked despite being
non-enumerable. This change uses the built-in typed-array prototype tag
getter to distinguish DataView across realms and the built-in length
getter for actual extent. Capture loop bounds once and keep a public
enumerable length as an ordinary extra property, reading it only once.
An inconsistent extent/key prefix falls back to the ordinary key path
rather than inventing indices. This is not a claim of atomic snapshots
of concurrent shared-buffer content; no live data/device/network used.

Node24.24.0, Vitest4.1.11 three pure review suites: expanded RED43/46
(three exact reproduced defects), candidate46/46; Biome2.5.11 clean.
Existing finite/nonfinite, signed-zero, cross-realm typed, spoofed tag,
BigInt, empty and deterministic typed-array cases retained. New tests
include local/foreign DataView metadata, null/string/long/short/shadowed
length, hidden throwing getter and one-read enumerable getter. All
2,000 generated ordinary envelopes exactly match the previous serializer.

Two CPU8-pinned AB/BA same-process runs, 100 samples per case, ns/call
(with repeated batches); P50 previous→candidate:
ordinary object955→911 /636→630;
12-byte1535→1501 /1195→1076;
4096-byte350857→349733 /215151→219502;
4096-float1055869→1037006 /785591→789620;
512-BigInt47366→47442 /46172→46485;
nested mixed928→855 /1038→945;
local DataView384→378 /394→372.
Large workload medians near parity; tails noisy, including pinned
4096-float P99 1.80→11.00ms in repeat and BigInt P99 .75→1.88ms;
no general speed claim. Synthetic local serialization only; no device,
network, authentication or deployment.
