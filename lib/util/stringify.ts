// Stable stringify inspired by https://github.com/BridgeAR/safe-stable-stringify
// Takes advantage of Node env and Z2M's object-only use-case.

// biome-ignore lint/suspicious/noControlCharactersInRegex: escape regex
const STR_ESC_SEQ_REGEXP = /[\u0000-\u001f\u0022\u005c\ud800-\udfff]/;

// Escape C0 control characters, double quotes, the backslash and every code
// unit with a numeric value in the inclusive range 0xD800 to 0xDFFF.
function strEscape(str: string): string {
    // Some magic numbers that worked out fine while benchmarking with v8 8.0
    if (str.length < 5000 && !STR_ESC_SEQ_REGEXP.test(str)) {
        return `"${str}"`;
    }

    return JSON.stringify(str);
}

function sort(array: string[]) {
    // Insertion sort is very efficient for small input sizes, but it has a bad
    // worst case complexity. Thus, use native array sort for bigger values.
    if (array.length > 2e2) {
        return array.sort();
    }

    for (let i = 1; i < array.length; i++) {
        const currentValue = array[i];
        let position = i;

        while (position !== 0 && array[position - 1] > currentValue) {
            array[position] = array[position - 1];
            position--;
        }

        array[position] = currentValue;
    }
}

// The intrinsic tag works across realms and cannot be spoofed by an own
// Symbol.toStringTag property. Integer typed arrays cannot contain NaN/Infinity.
const typedArrayPrototype = Object.getPrototypeOf(Uint8Array.prototype);
const typedArrayTag = Object.getOwnPropertyDescriptor(typedArrayPrototype, Symbol.toStringTag)?.get;
const typedArrayLength = Object.getOwnPropertyDescriptor(typedArrayPrototype, "length")?.get;

function stringifyTypedArray(array: unknown[], length: number, tag: string): string {
    if (length === 0) {
        return "";
    }

    if (tag === "BigInt64Array" || tag === "BigUint64Array") {
        let res = `"0":"${array[0]}"`;
        for (let i = 1; i < length; i++) {
            res += `,"${i}":"${array[i]}"`;
        }
        return res;
    }

    if (
        tag === "Int8Array" ||
        tag === "Uint8Array" ||
        tag === "Uint8ClampedArray" ||
        tag === "Int16Array" ||
        tag === "Uint16Array" ||
        tag === "Int32Array" ||
        tag === "Uint32Array"
    ) {
        let res = `"0":${array[0]}`;
        for (let i = 1; i < length; i++) {
            res += `,"${i}":${array[i]}`;
        }
        return res;
    }

    // Match scalar number JSON semantics: Float arrays can hold NaN or
    // Infinity, neither of which is a valid JSON number.
    const first = array[0];
    let res = `"0":${Number.isFinite(first) ? first : "null"}`;
    for (let i = 1; i < length; i++) {
        const value = array[i];
        res += `,"${i}":${Number.isFinite(value) ? value : "null"}`;
    }

    return res;
}

function stringifySimple(key: string, value: unknown, stack: unknown[]): string | undefined {
    switch (typeof value) {
        case "string":
            return strEscape(value);
        case "object": {
            if (value === null) {
                return "null";
            }

            if ("toJSON" in value && typeof value.toJSON === "function") {
                value = value.toJSON(key);

                // Prevent calling `toJSON` again
                if (typeof value !== "object") {
                    return stringifySimple(key, value, stack);
                }

                if (value === null) {
                    return "null";
                }
            }

            if (stack.indexOf(value) !== -1) {
                return '"[Circular]"';
            }

            let res = "";

            if (Array.isArray(value)) {
                if (value.length === 0) {
                    return "[]";
                }

                stack.push(value);

                let i = 0;

                for (; i < value.length - 1; i++) {
                    const tmp = stringifySimple(`${i}`, value[i], stack);
                    res += tmp !== undefined ? tmp : "null";
                    res += ",";
                }

                const tmp = stringifySimple(`${i}`, value[i], stack);
                res += tmp !== undefined ? tmp : "null";

                stack.pop();

                return `[${res}]`;
            }

            let keys = Object.keys(value);
            const keysLength = keys.length;

            if (keysLength === 0) {
                return "{}";
            }

            let separator = "";
            let propsToStringify = keysLength;

            if (ArrayBuffer.isView(value)) {
                // The intrinsic tag also distinguishes DataView across
                // realms. Never use a shadowed own length to fabricate
                // indices, omit metadata or invoke a hidden getter.
                const tag: unknown = typedArrayTag?.call(value);
                if (typeof tag === "string") {
                    const length: unknown = typedArrayLength?.call(value);
                    // A resizable buffer's extent may differ from the key
                    // snapshot. Only use the numeric fast path when the
                    // observed keys contain that consecutive prefix.
                    if (typeof length === "number" && length <= keysLength && (length === 0 || keys[length - 1] === String(length - 1))) {
                        res += stringifyTypedArray(value as unknown as unknown[], length, tag);
                        keys = keys.slice(length);
                        propsToStringify -= length;
                        // Only separate from something actually written.
                        separator = length > 0 ? "," : "";
                    }
                }
            }

            sort(keys);
            stack.push(value);

            for (let i = 0; i < propsToStringify; i++) {
                const valKey = keys[i];
                const tmp = stringifySimple(valKey, (value as Record<string, unknown>)[valKey], stack);

                if (tmp !== undefined) {
                    res += `${separator}${strEscape(valKey)}:${tmp}`;
                    separator = ",";
                }
            }

            stack.pop();

            return `{${res}}`;
        }
        case "number":
            return Number.isFinite(value) ? `${value}` : "null";
        case "boolean":
            return value === true ? "true" : "false";
        case "undefined":
            return undefined;
        case "bigint":
            return `"${value}"`;
        default:
            return undefined;
    }
}

export function stringify(value: object): string {
    return stringifySimple("", value, []) ?? "null";
}
