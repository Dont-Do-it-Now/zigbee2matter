# Bound diagnostic error detail

The diagnostic registry previously retained arbitrary-sized error text
and invoked String(error) on unknown objects, which could throw. It also
preserved obvious credential-bearing headers and connection strings in
returned snapshots. Error detail is now bounded (2,048 UTF-16 units
scanned, at most 512 returned, surrogate-safe truncation), unknown objects
use a fixed message without calling their conversion, and known explicit
credential patterns are masked before display. Ordinary short error text,
identity, counter validation, latency, and snapshot semantics remain.

This masks common explicit URL user-info, authorization/cookie headers
(including folded continuation), and named credential assignments; it
is not a comprehensive secret detector. Existing registry use and
counter semantics are unchanged. No actual device/service or credential
was accessed, and no listener or authorization policy is changed.

Actual Vitest 4.1.11 synthetic regression: baseline existing three pass
and three new failures (raw values, throwing conversion, oversized
message); candidate 7/7 including ordinary text and assignment control.
Biome check and focused strict TS7.0.2 compile using the exact
PlatformConsumerStats shape passed; full project integration and live
device behavior are not claimed.

Paired local benchmark, Node24.24, 50 alternating samples after five
warmups, 10,000 record calls on 100 synthetic IDs and one snapshot.
Ordinary output exactly equal; sensitive fixture masks the intended
values. P50/P95/P99 elapsed ms ordinary 1.619/3.350/10.364 →
1.951/2.714/2.900; credential-bearing error 1.490/1.949/2.975 →
38.495/72.062/112.476. Redaction adds bounded work on error strings,
not a performance improvement. No provider actions were invoked.
