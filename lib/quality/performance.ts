/** T070 성능 측정 계약. 실제 benchmark 실행이나 장치 접근은 하지 않는다. */

// The exported plan contract must stay immutable for JavaScript callers too.
// TypeScript's as const alone does not prevent runtime mutation.
export const PERFORMANCE_PATHS = Object.freeze(["event", "routing", "scheduling"] as const);
export const PERFORMANCE_SCALES = Object.freeze([50, 100, 250, 500] as const);

export type PerformancePath = (typeof PERFORMANCE_PATHS)[number];
export type PerformanceScale = (typeof PERFORMANCE_SCALES)[number];
export type MeasurementStatus = "NOT_RUN" | "RECORDED";

export interface PerformanceEnvironment {
    upstreamSha?: string;
    nodeVersion?: string;
    pnpmVersion?: string;
    sdkVersions?: Readonly<Record<string, string>>;
    hardware?: string;
    coordinator?: string;
    channel?: number;
    firmware?: string;
    location?: string;
}

export interface LatencySummary {
    sampleCount: number;
    unit: "ms";
    p50: number;
    p95: number;
    p99: number;
}

export interface ResourceSummary {
    cpuPercent?: number;
    ramMb?: number;
    rfTxCount?: number;
    attempts?: number;
    failures?: number;
    failureRate?: number;
}

export interface PerformanceMeasurement {
    path: PerformancePath;
    scale: PerformanceScale;
    status: MeasurementStatus;
    latency?: LatencySummary;
    resources?: ResourceSummary;
    environment?: PerformanceEnvironment;
    notes?: ReadonlyArray<string>;
}

export interface PerformancePlan {
    status: "NOT_RUN";
    metrics: ReadonlyArray<"latency" | "cpu" | "ram" | "failureRate" | "rfTxCount">;
    measurements: ReadonlyArray<PerformanceMeasurement>;
}

export interface PerformanceSample {
    latencyMs: number;
    cpuPercent?: number;
    ramMb?: number;
    rfTxCount?: number;
    failed?: boolean;
}

export interface PerformanceRecordInput {
    path: PerformancePath;
    scale: PerformanceScale;
    samples: ReadonlyArray<PerformanceSample>;
    environment?: PerformanceEnvironment;
    notes?: ReadonlyArray<string>;
}

// Plans may share these fixed labels without letting one consumer alter another.
const METRICS = Object.freeze(["latency", "cpu", "ram", "failureRate", "rfTxCount"] as const);

/** 실행자가 채워야 하는 12개(path × scale) 측정 계획을 만든다. */
export function createPerformancePlan(): PerformancePlan {
    const measurements: PerformanceMeasurement[] = [];

    for (const path of PERFORMANCE_PATHS) {
        for (const scale of PERFORMANCE_SCALES) {
            measurements.push({path, scale, status: "NOT_RUN"});
        }
    }

    return {status: "NOT_RUN", metrics: METRICS, measurements};
}

/** 기록된 latency 표본으로 nearest-rank p50/p95/p99를 계산한다. */
export function summarizeLatency(samples: ReadonlyArray<number>): LatencySummary {
    const sampleCount = samples.length;
    if (sampleCount === 0) throw new Error("latency samples must be finite non-negative numbers");
    const rank50 = Math.ceil(sampleCount * 0.5) - 1;
    const rank95 = Math.ceil(sampleCount * 0.95) - 1;
    const rank99 = Math.ceil(sampleCount * 0.99) - 1;
    let nextRank = rank50;
    let p50 = 0;
    let p95 = 0;
    let p99 = 0;
    let previous = Number.NEGATIVE_INFINITY;

    // An ordered input requires no copy or later property access: capture
    // the requested ranks during the same validation pass.
    for (let index = 0; index < sampleCount; index++) {
        const value = samples[index];
        if (!Number.isFinite(value) || value < 0) throw new Error("latency samples must be finite non-negative numbers");
        if (value < previous) return summarizeUnorderedLatency(samples, sampleCount, rank50, rank95, rank99);
        previous = value;
        if (index === nextRank) {
            if (index === rank50) p50 = value;
            if (index === rank95) p95 = value;
            if (index === rank99) p99 = value;
            nextRank = index < rank95 ? rank95 : rank99;
        }
    }
    return {sampleCount, unit: "ms", p50, p95, p99};
}

function summarizeUnorderedLatency(
    samples: ReadonlyArray<number>,
    sampleCount: number,
    rank50: number,
    rank95: number,
    rank99: number,
): LatencySummary {
    // After detecting disorder, capture a bounded final snapshot and
    // validate the values that will actually be sorted. An accessor can
    // change between the discovery pass and snapshot; never sort unchecked
    // replacement values. Sparse arrays likewise fail validation.
    if (sampleCount < 1024) {
        const sorted = new Array<number>(sampleCount);
        for (let index = 0; index < sampleCount; index++) {
            const value = samples[index];
            if (!Number.isFinite(value) || value < 0) throw new Error("latency samples must be finite non-negative numbers");
            sorted[index] = value;
        }
        sorted.sort((left, right) => left - right);
        return {sampleCount, unit: "ms", p50: sorted[rank50], p95: sorted[rank95], p99: sorted[rank99]};
    }

    const sorted = new Float64Array(sampleCount);
    let zeros = 0;
    let zero50 = 0;
    let zero95 = 0;
    let zero99 = 0;
    for (let index = 0; index < sampleCount; index++) {
        const value = samples[index];
        if (!Number.isFinite(value) || value < 0) throw new Error("latency samples must be finite non-negative numbers");
        sorted[index] = value;
        if (value === 0) {
            // Stable numeric Array.sort preserves the input ordering of
            // +0/-0, whereas native Float64Array.sort orders -0 first.
            // All valid samples are non-negative. Zeros occupy the first
            // ranks, so preserve their observed signs at just those ranks.
            if (zeros === rank50) zero50 = value;
            if (zeros === rank95) zero95 = value;
            if (zeros === rank99) zero99 = value;
            zeros++;
        }
    }
    sorted.sort();
    return {
        sampleCount,
        unit: "ms",
        p50: rank50 < zeros ? zero50 : sorted[rank50],
        p95: rank95 < zeros ? zero95 : sorted[rank95],
        p99: rank99 < zeros ? zero99 : sorted[rank99],
    };
}

/** 수집된 시도 표본의 자원·RF·실패율을 요약한다. */
export function summarizeResources(samples: ReadonlyArray<PerformanceSample>): ResourceSummary {
    return summarizeResourceSamples(samples, samples.length);
}

function summarizeResourceSamples(samples: ReadonlyArray<PerformanceSample>, sampleCount: number, latencies?: number[]): ResourceSummary {
    if (sampleCount === 0) {
        throw new Error("resource samples must not be empty");
    }

    let failures = 0;
    let cpuSum = 0;
    let cpuCount = 0;
    let ramSum = 0;
    let ramCount = 0;
    let overflowRamMean = 0;
    let rfTotal = 0;
    let rfCount = 0;

    // Observe each record and metric once. A getter or changing record
    // must not substitute an unvalidated value after a successful check.
    // Optional latency capture uses the same row, not a second traversal.
    for (let index = 0; index < sampleCount; index++) {
        const sample = samples[index];
        if (sample === null || typeof sample !== "object" || Array.isArray(sample)) {
            throw new Error("resource samples must be records");
        }
        if (latencies !== undefined) latencies[index] = sample.latencyMs;
        const failed = sample.failed;
        if (failed === true) failures++;
        else if (failed !== undefined && failed !== false) throw new Error("resource failure indicators must be boolean");
        const cpuPercent = sample.cpuPercent;
        if (cpuPercent !== undefined) {
            if (!Number.isFinite(cpuPercent) || cpuPercent < 0 || cpuPercent > 100) {
                throw new Error("resource samples must be finite non-negative numbers");
            }
            cpuSum += cpuPercent;
            cpuCount++;
        }
        const ramMb = sample.ramMb;
        if (ramMb !== undefined) {
            if (!Number.isFinite(ramMb) || ramMb < 0) {
                throw new Error("resource samples must be finite non-negative numbers");
            }
            ramCount++;
            const nextSum = ramSum + ramMb;
            if (nextSum === Number.POSITIVE_INFINITY) {
                if (ramSum === Number.POSITIVE_INFINITY) {
                    overflowRamMean += (ramMb - overflowRamMean) / ramCount;
                } else {
                    // Switch only on overflow. The preceding sum is still
                    // finite, so use its mean and the already validated new
                    // value without rereading any sample.
                    const previousMean = ramSum / (ramCount - 1);
                    overflowRamMean = previousMean + (ramMb - previousMean) / ramCount;
                }
            }
            ramSum = nextSum;
        }
        const rfTxCount = sample.rfTxCount;
        if (rfTxCount !== undefined) {
            if (!Number.isSafeInteger(rfTxCount) || rfTxCount < 0) {
                throw new Error("resource count samples must be non-negative safe integers");
            }
            rfTotal += rfTxCount;
            if (!Number.isSafeInteger(rfTotal)) throw new Error("resource count total exceeds safe integer range");
            rfCount++;
        }
    }

    return {
        cpuPercent: cpuCount === 0 ? undefined : cpuSum / cpuCount,
        ramMb: ramCount === 0 ? undefined : ramSum === Number.POSITIVE_INFINITY ? overflowRamMean : ramSum / ramCount,
        rfTxCount: rfCount === 0 ? undefined : rfTotal,
        attempts: sampleCount,
        failures,
        failureRate: failures / sampleCount,
    };
}

/** 실행자가 수집한 표본을 검증된 RECORDED 측정값으로 변환한다. 장치나 프로세스를 실행하지 않는다. */
export function recordPerformance(input: PerformanceRecordInput): PerformanceMeasurement {
    const {path, scale} = input;
    if (!PERFORMANCE_PATHS.includes(path) || !PERFORMANCE_SCALES.includes(scale)) {
        throw new Error("unknown performance path or scale");
    }
    const samples = input.samples;
    const sampleCount = samples.length;
    const latencies = new Array<number>(sampleCount);
    const resources = summarizeResourceSamples(samples, sampleCount, latencies);

    return {
        path,
        scale,
        status: "RECORDED",
        latency: summarizeLatency(latencies),
        resources,
        environment: input.environment,
        notes: input.notes,
    };
}
