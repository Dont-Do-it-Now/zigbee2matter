/** 소비자별 메시지 진단 집계(T055). */
import type {PlatformConsumerStats} from "../events";

export interface ConsumerDiagnostic extends PlatformConsumerStats {
    id: string;
    platform: string;
    latencyMs?: number;
    lastError?: string;
}

export interface DiagnosticSnapshot {
    generatedAt: number;
    consumers: ConsumerDiagnostic[];
}

const ERROR_INPUT_LIMIT = 2048;
const ERROR_MESSAGE_LIMIT = 512;

function safePrefix(value: string, limit: number): string {
    if (value.length <= limit) return value;
    let end = limit;
    const before = value.charCodeAt(end - 1);
    const after = value.charCodeAt(end);
    if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) end--;
    return value.slice(0, end);
}

// The existing explicit-field redaction treats key names literally.
// JSON permits escaped code units within a quoted key, so normalize only
// recognized credential keys (never arbitrary values or other key names).
const structuredCredentialName =
    /^(?:proxy-authorization|authorization|cookie|set-cookie|x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd)$(?![\s\S])/i;

function normalizeEscapedCredentialKeys(message: string): string {
    // All recognized names are ASCII letters, hyphens and underscores.
    // Only inspect key-shaped tokens containing at least one unicode
    // escape; a literal backslash-u, escaped value, or unrelated quoted
    // text never needs a JSON parse.
    return message.replace(/"[A-Za-z_-]*(?:\\u[0-9A-Fa-f]{4}[A-Za-z_-]*)+"(?=[ \t\r\n]*:)/g, (token: string) => {
        try {
            // Only a single bounded, quoted JSON token is parsed; no
            // object conversion, reviver, evaluation or recursive walk.
            const name: unknown = JSON.parse(token);
            return typeof name === "string" && structuredCredentialName.test(name) ? `"${name}"` : token;
        } catch {
            return token;
        }
    });
}

function diagnosticError(error: unknown): string {
    let message: string;
    try {
        if (typeof error === "string") message = error;
        else if (error instanceof Error) {
            const detail: unknown = error.message;
            if (typeof detail !== "string") return "Unknown diagnostic error";
            message = detail;
        } else if (error === null || (typeof error !== "object" && typeof error !== "function")) message = String(error);
        else return "Unknown diagnostic error";
    } catch {
        return "Unknown diagnostic error";
    }

    // Bound diagnostic processing and remove common explicit credential
    // fields. This is a display safeguard, not a general secret detector.
    const truncated = message.length > ERROR_INPUT_LIMIT;
    message = safePrefix(message, ERROR_INPUT_LIMIT);
    if (message.includes(":") || message.includes("=")) {
        if (message.includes('"') || message.includes("'")) {
            if (message.includes("\\u")) message = normalizeEscapedCredentialKeys(message);
            // Preserve siblings for a complete quoted value or JSON
            // scalar. Containers, malformed and truncated values instead
            // redact the remaining diagnostic; their boundary is unknown.
            message = message.replace(
                /(["'](?:proxy-authorization|authorization|cookie|set-cookie|x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd)["'][ \t\r\n]*:[ \t\r\n]*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)(?=[ \t\r\n]*(?:[,}\]]|$))|[\s\S]*)/gi,
                '$1"[REDACTED]"',
            );
        }
        message = message.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[REDACTED]@");
        // A diagnostic often prefixes an unquoted HTTP header with
        // "request failed: ". Keep the prefix and redact the complete
        // value, including folded continuation lines. Skip the broader
        // header scan when no candidate name is present.
        if (/authorization|cookie|x-api-key/i.test(message)) {
            message = message.replace(
                /(^|[\r\n \t;,:(])([ \t]*(?:proxy-authorization|authorization|cookie|set-cookie|x-api-key)[ \t]*[:=][ \t]*)[^\r\n]*(?:(?:\r\n|\r|\n)[ \t]+[^\r\n]*)*/gi,
                "$1$2[REDACTED]",
            );
        }
        message = message
            .replace(/(\b(?:proxy-)?authorization[ \t]*[:=][ \t]*(?:bearer|basic)[ \t]+)[^\s,;]+/gi, "$1[REDACTED]")
            // Unquoted diagnostic assignments can also contain containers,
            // unterminated quoted values or indented block values. Preserve
            // ordinary complete scalars; fail closed on ambiguous boundaries.
            .replace(
                /(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd)["']?[ \t]*[:=][ \t]*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\[REDACTED\]|["'[{][\s\S]*|(?:[|>](?:[+-][1-9]?|[1-9][+-]?)?[ \t]*)?(?:(?:\r\n|\r(?!\n)|\n)(?:[ \t]+[^\r\n]*|(?=[\r\n])))+|[^\s,;]+)/gi,
                "$1[REDACTED]",
            );
    }
    // If the bounded prefix ends inside a URL authority, the unseen text
    // may contain the userinfo delimiter. Do not display a partial authority.
    if (truncated && message.includes("://")) message = message.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/?#]*$/gi, "$1[REDACTED]");
    if (truncated || message.length > ERROR_MESSAGE_LIMIT) return `${safePrefix(message, ERROR_MESSAGE_LIMIT - 1)}…`;
    return message;
}

function validCounter(value: number): boolean {
    return Number.isSafeInteger(value) && value >= 0;
}

function consumerRecord(
    id: string,
    platform: string,
    queued: number,
    dropped: number,
    errors: number,
    latencyMs?: number,
    lastError?: string,
): ConsumerDiagnostic {
    // Stable literal shapes avoid temporary spread objects and additional
    // hidden-class transitions when optional fields are present.
    if (latencyMs === undefined) {
        return lastError === undefined ? {id, platform, queued, dropped, errors} : {id, platform, queued, dropped, errors, lastError};
    }
    return lastError === undefined
        ? {id, platform, queued, dropped, errors, latencyMs}
        : {id, platform, queued, dropped, errors, latencyMs, lastError};
}

export class DiagnosticRegistry {
    private readonly consumers = new Map<string, ConsumerDiagnostic>();

    record(id: string, platform: string, stats: PlatformConsumerStats, latencyMs?: number, error?: unknown): void {
        if (typeof id !== "string" || !id) throw new Error("diagnostic id is required");
        if (typeof platform !== "string") throw new Error("diagnostic platform must be a string");
        const {queued, dropped, errors} = stats;
        if (!validCounter(queued) || !validCounter(dropped) || !validCounter(errors)) {
            throw new Error("diagnostic counters must be non-negative safe integers");
        }
        if (latencyMs !== undefined && (!Number.isFinite(latencyMs) || latencyMs < 0)) throw new Error("diagnostic latency must be non-negative");
        this.consumers.set(
            id,
            consumerRecord(id, platform, queued, dropped, errors, latencyMs, error === undefined ? undefined : diagnosticError(error)),
        );
    }

    snapshot(now = Date.now()): DiagnosticSnapshot {
        if (!Number.isSafeInteger(now) || now < 0) throw new Error("diagnostic clock must be a non-negative safe integer");
        const consumers = new Array<ConsumerDiagnostic>(this.consumers.size);
        let index = 0;
        for (const {id, platform, queued, dropped, errors, latencyMs, lastError} of this.consumers.values()) {
            consumers[index++] = consumerRecord(id, platform, queued, dropped, errors, latencyMs, lastError);
        }
        return {generatedAt: now, consumers};
    }
}
