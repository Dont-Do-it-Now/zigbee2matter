# Offline structured diagnostic redaction

Review branch parent b3eb273c. Pure DiagnosticRegistry display tests reproduced
three leaks: quoted Authorization/Cookie headers, structured Set-Cookie arrays,
and URL authority text cut by the 2,048-character input cap before its userinfo
delimiter. The added pass masks explicit quoted credential values; nested
credential containers redact the remaining diagnostic rather than guessing an
untrusted boundary. A truncated authority is not displayed. Ordinary complete
URL paths and neighboring non-secret scalar fields remain visible. Existing
512-character display cap and counter validation are unchanged.

Node 24.24.0/Vitest 4.1.11: 11/11 diagnostic tests, 8/8 resource summary tests,
7/7 typed-array JSON tests (26 total). Biome changed-file checks passed. These
are synthetic fixtures only, not a general secret detector. No pairing,
network, device, release, or authentication behavior was exercised or changed.

A 50-pair synthetic run of 10,000 records per sample, alternating exact parent
and candidate (100 fixed consumer IDs, five warmup pairs), showed ordinary
message P50/P95/P99 2.189/2.574/5.801 → 2.186/2.390/3.113 ms and existing
sensitive URL/header message 33.688/62.224/206.456 → 34.366/53.387/154.385 ms.
The earlier unconditional structured regex was gated to quoted diagnostics
after observing approximately 12% sensitive-message median overhead. No speed
improvement is claimed; this is a privacy correction with noisy timings.

Final-source repeat ordinary P50/P95/P99 1.298/2.003/2.927 →
1.425/2.579/2.778 ms; existing sensitive 30.454/53.095/67.421 →
36.213/58.251/114.342 ms. The sensitive overhead varies between runs and
is accepted for the demonstrated privacy fix, not reported as performance gain.
