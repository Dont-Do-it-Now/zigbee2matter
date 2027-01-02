# Offline unquoted diagnostic credential value boundaries

The existing bounded explicit-field redactor masked only the first
whitespace-delimited portion of an unquoted secret assignment. A diagnostic
such as `password: {value: "fixture", ...}`, an unterminated quoted
multiline token or an indented block value could leave subsequent secret
text visible. This follows the existing conservative structured-value policy:
explicit unquoted containers and incomplete quoted values redact the
remaining bounded diagnostic instead of assuming a trustworthy boundary.
Indented and blank continuation lines after a recognized assignment,
including YAML-style block markers, are masked, retaining the next
ordinary unindented line. Ordinary complete quoted/scalar assignments and
previous header/escaped JSON/URL handling remain unchanged; the existing
redaction marker is recognized so a prior header redaction cannot erase
a following unindented line. This is a display guard for existing explicit
credential names and tested boundaries, not a general secret/YAML parser.

Node v24.24.0/Vitest 4.1.11: original two relevant suites expanded RED
34/36: container text and indented secret leaked. Final three existing
offline suites (diagnostic, typed-array performance, stringify) 43/43,
Biome 2.5.11 clean. Complete ordinary scalar, noncredential container,
prior structured and folded headers, escaped fields, exact prior scalar
outputs and unknown-value boundaries retained. Additional blank-line block
fixture failed an intermediate candidate and now passes. No network,
device, authentication, user data, or deployment exercised.

AB/BA same-process 100 samples of 500 registry records, ns/record,
ordinary output exact. Unpinned ordinary colon median 1869→1933; raw
structured 4052→3859; prefixed inline3177→3073; escaped ordinary
4369→4352; inline scalar1717→1754; new safe container2613→2607;
new safe block2798→2946; bounded ordinary17436→18543.
CPU8 pinned repeat ordinary colon2260→2297; raw structured4453→4466;
prefixed3171→3194; escaped ordinary3953→4017; inline scalar2944→2968;
new safe container1544→1566; block1511→1531; bounded ordinary21351→20770.
P95/P99 noisy, including regressions (pinned container P99 3411→9961ns,
pinned bounded ordinary P95 26851→32238ns; unpinned block P99 4115→8385ns).
No performance gain claimed. This only changes diagnostic display source.
