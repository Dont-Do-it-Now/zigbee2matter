/** T070 성능 측정 계약. 실제 benchmark 실행이나 장치 접근은 하지 않는다. */

export const PERFORMANCE_PATHS = ["event", "routing", "scheduling"] as const;
export const PERFORMANCE_SCALES = [50, 100, 250, 500] as const;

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

const METRICS = ["latency", "cpu", "ram", "failureRate", "rfTxCount"] as const;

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
    if (samples.length === 0) throw new Error("latency samples must be finite non-negative numbers");
    // Validate every sample even if its order permits a direct read. Native
    // Float64Array numeric sorting avoids a JS comparator on large unsorted
    // inputs. Retain the original stable zero ordering for -0.
    const useTypedSort = samples.length >= 1024;
    let ordered = true;
    let hasNegativeZero = false;
    let previous = Number.NEGATIVE_INFINITY;
    for (let index = 0; index < samples.length; index++) {
        // Indexed access also rejects holes in a sparse array.
        const value = samples[index];
        if (!Number.isFinite(value) || value < 0) throw new Error("latency samples must be finite non-negative numbers");
        if (ordered && value < previous) ordered = false;
        previous = value;
        if (useTypedSort && value === 0 && Object.is(value, -0)) hasNegativeZero = true;
    }

    const sorted = ordered
        ? samples
        : useTypedSort && !hasNegativeZero
          ? Float64Array.from(samples).sort()
          : [...samples].sort((left, right) => left - right);
    const percentile = (ratio: number): number => sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)];

    return {
        sampleCount: sorted.length,
        unit: "ms",
        p50: percentile(0.5),
        p95: percentile(0.95),
        p99: percentile(0.99),
    };
}

/** 수집된 시도 표본의 자원·RF·실패율을 요약한다. */
export function summarizeResources(samples: ReadonlyArray<PerformanceSample>): ResourceSummary {
    if (samples.length === 0) {
        throw new Error("resource samples must not be empty");
    }

    let failures = 0;
    let cpuSum = 0;
    let cpuCount = 0;
    let ramSum = 0;
    let ramCount = 0;
    let rfTotal = 0;
    let rfCount = 0;

    // Count and validate in one pass, without temporary per-metric arrays.
    for (let index = 0; index < samples.length; index++) {
        const sample = samples[index];
        if (sample === null || typeof sample !== "object" || Array.isArray(sample)) {
            throw new Error("resource samples must be records");
        }
        const failed = sample.failed;
        if (failed === true) failures++;
        else if (failed !== undefined && failed !== false) throw new Error("resource failure indicators must be boolean");
        if (sample.cpuPercent !== undefined) {
            if (!Number.isFinite(sample.cpuPercent) || sample.cpuPercent < 0 || sample.cpuPercent > 100) {
                throw new Error("resource samples must be finite non-negative numbers");
            }
            cpuSum += sample.cpuPercent;
            cpuCount++;
        }
        if (sample.ramMb !== undefined) {
            if (!Number.isFinite(sample.ramMb) || sample.ramMb < 0) {
                throw new Error("resource samples must be finite non-negative numbers");
            }
            ramSum += sample.ramMb;
            ramCount++;
        }
        if (sample.rfTxCount !== undefined) {
            if (!Number.isSafeInteger(sample.rfTxCount) || sample.rfTxCount < 0) {
                throw new Error("resource count samples must be non-negative safe integers");
            }
            rfTotal += sample.rfTxCount;
            if (!Number.isSafeInteger(rfTotal)) throw new Error("resource count total exceeds safe integer range");
            rfCount++;
        }
    }

    // Ordinary samples keep the original arithmetic mean. If large finite
    // values overflow their sum, calculate the mean incrementally instead.
    let ramMean = ramCount === 0 ? undefined : ramSum / ramCount;
    if (ramMean === Number.POSITIVE_INFINITY) {
        ramMean = 0;
        let count = 0;
        for (let index = 0; index < samples.length; index++) {
            const {ramMb} = samples[index];
            if (ramMb !== undefined) {
                count++;
                ramMean += (ramMb - ramMean) / count;
            }
        }
    }

    return {
        cpuPercent: cpuCount === 0 ? undefined : cpuSum / cpuCount,
        ramMb: ramMean,
        rfTxCount: rfCount === 0 ? undefined : rfTotal,
        attempts: samples.length,
        failures,
        failureRate: failures / samples.length,
    };
}

/** 실행자가 수집한 표본을 검증된 RECORDED 측정값으로 변환한다. 장치나 프로세스를 실행하지 않는다. */
export function recordPerformance(input: PerformanceRecordInput): PerformanceMeasurement {
    if (!PERFORMANCE_PATHS.includes(input.path) || !PERFORMANCE_SCALES.includes(input.scale)) {
        throw new Error("unknown performance path or scale");
    }

    return {
        path: input.path,
        scale: input.scale,
        status: "RECORDED",
        latency: summarizeLatency(input.samples.map((sample) => sample.latencyMs)),
        resources: summarizeResources(input.samples),
        environment: input.environment,
        notes: input.notes,
    };
}
