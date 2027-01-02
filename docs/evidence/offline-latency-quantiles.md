# Offline latency sample quantiles

The report's nearest-rank p50/p95/p99 uses all validated samples. Already
sorted samples now avoid an unnecessary copy and sort; large unsorted
nonnegative finite arrays use native Float64Array numeric sort rather than
a JS comparator. Inputs with negative zero keep the stable original sort
when unsorted, so the sign of zero at a rank is not changed.
No sampling, approximate statistics, input mutation, or device access.

Vitest 4.1.11, Node 24.24, actual source: 8/8 including exact reference
nearest-rank parity over sorted, reversed, randomized, repeated and
signed-zero frozen inputs across sizes 1–10,000; sparse/invalid and
late nonfinite samples still reject. Biome and focused strict TS 7.0.2 pass.

40 alternating paired synthetic timing samples, after four warmups.
Each sample includes 500 calls for n=64, 50 for n=1024, one for
n=100,000. Exact computed summaries verified. Milliseconds per call,
P50/P95/P99; no actual radio, CPU utilization or end-to-end latency.

| n/type | Baseline | Candidate | Repeat P50 before→after |
|---|---:|---:|---:|
| 64 random | .0076/.0113/.0114 | .0080/.0121/.0159 | .0072→.0072 |
| 64 sorted | .0018/.0036/.0041 | .0002/.0005/.0006 | .0017→.0002 |
| 1024 random | .2354/.8705/2.9377 | .0453/.0776/.0929 | .3150→.0545 |
| 1024 sorted | .0302/.0569/.0850 | .0026/.0086/.0101 | .0357→.0043 |
| 1024 duplicates | .1173/.1918/.1974 | .0329/.0668/.0852 | .1711→.0483 |
| 100000 random | 61.8997/177.3341/259.7340 | 12.6513/14.3184/16.0282 | 65.4491→12.4223 |
| 100000 sorted | 6.9636/15.8021/29.8781 | .5177/1.3670/1.7705 | 3.8563→.3719 |
| 100000 duplicates | 20.9814/32.3315/65.8907 | 9.0089/13.3811/30.3482 | 19.2011→8.1454 |

Small unsorted timings are effectively unchanged with variable tail
latency; no claim for that case. Native typed sort is only used for at
least 1,024 samples. Large-array measurements are offline report
processing, not a measured Zigbee network improvement.
