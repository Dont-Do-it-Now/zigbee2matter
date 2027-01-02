import {runInNewContext} from "node:vm";
import {describe, expect, it} from "vitest";
import {stringify} from "../lib/util/stringify";

describe("stable typed-array JSON", () => {
    it("writes every non-finite Float32 element as JSON null", () => {
        const values = new Float32Array([Number.NaN, 1.25, Number.POSITIVE_INFINITY, -2.5, Number.NEGATIVE_INFINITY, -0]);
        expect(stringify({values})).toBe(JSON.stringify({values}));
    });

    it("writes a first, middle and last non-finite Float64 element as null", () => {
        const values = Object.assign(new Float64Array([Number.POSITIVE_INFINITY, Number.NaN, Number.NEGATIVE_INFINITY]), {unit: "raw"});
        expect(JSON.parse(stringify({values}))).toStrictEqual(JSON.parse(JSON.stringify({values})));
        expect(stringify({values})).toBe('{"values":{"0":null,"1":null,"2":null,"unit":"raw"}}');
    });

    it("handles floating arrays originating in another JavaScript realm", () => {
        const values = runInNewContext("new Float64Array([NaN, 4.5, Infinity])") as Float64Array;
        expect(stringify({values})).toBe(JSON.stringify({values}));
    });

    it("keeps exact finite number, bigint, empty, and extra-property formats", () => {
        const result = stringify({
            u: new Uint8Array([0, 255, 42]),
            i: new Int16Array([-32768, 32767]),
            f: new Float64Array([0, -0, 1e-50, 1e100]),
            b: new BigInt64Array([-9n, 42n]),
            empty: Object.assign(new Uint8Array(0), {unit: "raw"}),
        });
        expect(result).toBe(
            '{"b":{"0":"-9","1":"42"},"empty":{"unit":"raw"},"f":{"0":0,"1":0,"2":1e-50,"3":1e+100},"i":{"0":-32768,"1":32767},"u":{"0":0,"1":255,"2":42}}',
        );
    });

    it("preserves null semantics in nested ordinary and typed numeric arrays", () => {
        const value = {nested: [Number.NaN, new Float32Array([1, Number.POSITIVE_INFINITY, 2]), Number.NEGATIVE_INFINITY]};
        expect(stringify(value)).toBe(JSON.stringify(value));
    });

    it("does not trust spoofed typed-array tags and supports new floating array types", () => {
        const spoofed = Object.defineProperty(new Float64Array([Number.NaN, Number.POSITIVE_INFINITY]), Symbol.toStringTag, {value: "Uint8Array"});
        expect(stringify({spoofed})).toBe(JSON.stringify({spoofed}));
        // Node versions without Float16Array still run all other cases.
        const half = runInNewContext("typeof Float16Array === 'function' ? new Float16Array([NaN, Infinity, -Infinity, 1.5]) : null");
        if (half !== null) expect(stringify({half})).toBe(JSON.stringify({half}));
    });

    it("matches native numeric typed-array JSON on deterministic mixed samples", () => {
        let state = 57791;
        for (let sample = 0; sample < 200; sample++) {
            const values = new Float64Array(47);
            for (let i = 0; i < values.length; i++) {
                state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
                values[i] =
                    i % 9 === 0
                        ? Number.NaN
                        : i % 9 === 1
                          ? Number.POSITIVE_INFINITY
                          : i % 9 === 2
                            ? Number.NEGATIVE_INFINITY
                            : (state - 0x80000000) / 89;
            }
            for (const payload of [values, new Float32Array(values), new Uint8Array(values), new Int16Array(values)]) {
                expect(stringify({payload})).toBe(JSON.stringify({payload}));
            }
        }
    });
});
