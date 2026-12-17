// z2m-fork: fabric lifecycle at the SDK boundary; controller subscriptions require an integration test.
import {describe, expect, it, vi} from "vitest";
import "../../mocks/data";
import type {FabricChangeAction} from "../../../lib/matter/commissioning";
import {MatterSdkRuntime} from "../../../lib/matter/sdkRuntime";

describe("Matter SDK fabric lifecycle", () => {
    it("tracks committed fabrics independently through removal and restart", async () => {
        const fabrics: Record<string, {fabricIndex: number; fabricId: bigint; nodeId: bigint; rootVendorId: number; label: string}> = {};
        const listeners = new Set<(index: number, action: FabricChangeAction) => void>();
        const emit = (index: number, action: FabricChangeAction) => {
            for (const listener of listeners) listener(index, action);
        };
        const managerType = {};
        const node = {
            start: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
            state: {commissioning: {fabrics}},
            events: {
                commissioning: {
                    fabricsChanged: {
                        on: (listener: (index: number, action: FabricChangeAction) => void) => listeners.add(listener),
                        off: (listener: (index: number, action: FabricChangeAction) => void) => listeners.delete(listener),
                    },
                },
            },
            env: {
                get: () => ({
                    maybeFor: ({fabricIndex}: {fabricIndex: number}) =>
                        fabrics[fabricIndex] && {
                            delete: () => {
                                delete fabrics[fabricIndex];
                                emit(fabricIndex, "deleted");

                                return Promise.resolve();
                            },
                        },
                }),
            },
        };
        const runtime = new MatterSdkRuntime();
        // Inject the SDK boundary so no network or persistent credentials are needed.
        Object.assign(runtime, {node, protocol: {FabricManager: managerType}});
        await runtime.start();
        const backend = runtime.commissioningBackend();
        const changed = vi.fn();
        const unsubscribe = backend.onFabricsChanged?.(changed);

        fabrics[1] = {fabricIndex: 1, fabricId: 11n, nodeId: 101n, rootVendorId: 1, label: "first"};
        expect(backend.listFabrics()).toEqual([]);
        emit(1, "added");
        fabrics[2] = {fabricIndex: 2, fabricId: 22n, nodeId: 202n, rootVendorId: 2, label: "second"};
        emit(2, "added");
        expect(backend.listFabrics()).toEqual([
            {fabricIndex: 1, fabricId: "11", nodeId: "101", rootVendorId: 1, label: "first"},
            {fabricIndex: 2, fabricId: "22", nodeId: "202", rootVendorId: 2, label: "second"},
        ]);

        expect(await backend.removeFabric(1)).toBe(true);
        expect(backend.listFabrics().map((fabric) => fabric.fabricIndex)).toEqual([2]);
        expect(await backend.removeFabric(1)).toBe(false);
        expect(changed.mock.calls).toEqual([
            [1, "added"],
            [2, "added"],
            [1, "deleted"],
        ]);
        unsubscribe?.();

        await runtime.stop();
        const restarted = new MatterSdkRuntime();
        Object.assign(restarted, {node, protocol: {FabricManager: managerType}});
        await restarted.start();
        expect(
            restarted
                .commissioningBackend()
                .listFabrics()
                .map((fabric) => fabric.fabricIndex),
        ).toEqual([2]);
        emit(2, "updated");
        expect(changed).toHaveBeenCalledTimes(3);
        await restarted.stop();
    });
});
