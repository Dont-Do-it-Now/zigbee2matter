import {describe, expect, it} from "vitest";

import {
    DEFAULT_BUTTON,
    deriveButtons,
    mapButtonAction,
    mapButtonActionSequence,
    splitButtonAction,
    toSwitchEmission,
} from "../../../lib/matter/buttonMapping";
import {mapCoverAction, mapCoverMovement, matterPercent100thsToZigbee, zigbeeToMatterPercent100ths} from "../../../lib/matter/coverMapping";
import {EnergyAccumulator, isKnownElectricalUnit, toMatterElectrical, toWattHours, toWatts} from "../../../lib/matter/energyMapping";
import {
    matterColorToZigbee,
    matterColorXyToZigbee,
    matterLevelToZigbee,
    zigbeeBrightnessToMatter,
    zigbeeColorToMatter,
    zigbeeColorXyToMatter,
} from "../../../lib/matter/lightingMapping";
import {
    authorizeLockCommand,
    celsiusSetpointToMatter,
    matterSetpointToCelsius,
    matterSystemModeToZigbee,
    resolveLockOutcome,
    validateThermostatMode,
    zigbeeLockStateToMatter,
    zigbeeSystemModeToMatter,
} from "../../../lib/matter/lockThermostatMapping";
import {type MappingExpose, planEndpointMapping} from "../../../lib/matter/mappingRegistry";
import {
    booleanSensorBySemantic,
    booleanSensorToMatter,
    celsiusToMatter,
    humidityPercentToMatter,
    occupancyToMatter,
} from "../../../lib/matter/sensorMapping";

const names = (events: ReadonlyArray<{event: string; pressCount?: number}>): string[] =>
    events.map((e) => (e.pressCount === undefined ? e.event : `${e.event}(${e.pressCount})`));

describe("button sequences", () => {
    it("single press -> InitialPress, ShortRelease, MultiPressComplete(1)", () => {
        const result = mapButtonActionSequence("single");
        expect(result).toMatchObject({supported: true, longActive: false});
        if (result.supported) expect(names(result.events)).toEqual(["initialPress", "shortRelease", "multiPressComplete(1)"]);
    });

    it.each([
        ["double", ["initialPress", "shortRelease", "multiPressOngoing(2)", "shortRelease", "multiPressComplete(2)"]],
        [
            "triple",
            ["initialPress", "shortRelease", "multiPressOngoing(2)", "shortRelease", "multiPressOngoing(3)", "shortRelease", "multiPressComplete(3)"],
        ],
    ])("%s press follows the Matter MultiPress order", (action, expected) => {
        const result = mapButtonActionSequence(action);
        expect(result.supported).toBe(true);
        if (result.supported) expect(names(result.events)).toEqual(expected);
    });

    it("hold -> InitialPress, LongPress and release afterwards is LongRelease; without hold it is ShortRelease", () => {
        const hold = mapButtonActionSequence("hold");
        expect(hold).toMatchObject({supported: true, longActive: true});
        if (hold.supported) expect(names(hold.events)).toEqual(["initialPress", "longPress"]);

        const afterHold = mapButtonActionSequence("release", true);
        if (afterHold.supported) expect(names(afterHold.events)).toEqual(["longRelease"]);
        const plain = mapButtonActionSequence("release", false);
        if (plain.supported) expect(names(plain.events)).toEqual(["shortRelease"]);
    });

    it("multi-button remotes: prefix and suffix forms carry the button id", () => {
        expect(mapButtonActionSequence("1_single")).toMatchObject({supported: true, button: "1"});
        expect(mapButtonActionSequence("single_2")).toMatchObject({supported: true, button: "2"});
        expect(mapButtonActionSequence("up_hold")).toMatchObject({supported: true, button: "up", longActive: true});
        expect(mapButtonActionSequence("single")).toMatchObject({supported: true, button: undefined});
    });

    it.each(["brightness_move_up", "brightness_move_down", "brightness_stop", "color_temperature_move", "recall_1", "off", "toggle", "", "single_"])(
        "does not misparse the non-button action %j (no false-positive button)",
        (action) => {
            expect(splitButtonAction(action)).toBeUndefined();
            expect(mapButtonActionSequence(action)).toMatchObject({supported: false});
        },
    );

    it("deriveButtons ignores unparseable values and sorts numerically with the default button first", () => {
        expect(deriveButtons(["1_single", "10_single", "2_hold", "brightness_move_up", "toggle"])).toEqual(["1", "2", "10"]);
        expect(deriveButtons(["single", "double", "1_single"])).toEqual([DEFAULT_BUTTON, "1"]);
        expect(deriveButtons(["brightness_move_up"])).toEqual([DEFAULT_BUTTON]);
        expect(deriveButtons(undefined)).toEqual([DEFAULT_BUTTON]);
    });

    it("mapButtonAction validates pressCount per event and rejects unknown actions", () => {
        expect(mapButtonAction("initial_press")).toEqual({supported: true, value: {event: "initialPress"}});
        expect(mapButtonAction("initial_press", 1)).toMatchObject({supported: false});
        expect(mapButtonAction("multi_press_complete")).toMatchObject({supported: false});
        expect(mapButtonAction("multi_press_complete", 1)).toMatchObject({supported: false});
        expect(mapButtonAction("multi_press_complete", 2)).toEqual({supported: true, value: {event: "multiPressComplete", pressCount: 2}});
        expect(mapButtonAction("MULTI_PRESS_COMPLETE", 3)).toMatchObject({supported: true});
        expect(mapButtonAction("nonsense")).toMatchObject({supported: false});
    });

    it("emits Matter Switch event payloads with momentary positions", () => {
        expect(toSwitchEmission({event: "initialPress"})).toEqual({name: "initialPress", payload: {newPosition: 1}});
        expect(toSwitchEmission({event: "longRelease"})).toEqual({name: "longRelease", payload: {previousPosition: 1}});
        expect(toSwitchEmission({event: "multiPressOngoing", pressCount: 3})).toEqual({
            name: "multiPressOngoing",
            payload: {newPosition: 1, currentNumberOfPressesCounted: 3},
        });
        expect(toSwitchEmission({event: "multiPressComplete", pressCount: 2})).toEqual({
            name: "multiPressComplete",
            payload: {previousPosition: 1, totalNumberOfPressesCounted: 2},
        });
    });
});

describe("cover mapping", () => {
    it("inverts z2m position (100=open) to Matter percent100ths (0=open)", () => {
        expect(zigbeeToMatterPercent100ths(100)).toBe(0);
        expect(zigbeeToMatterPercent100ths(0)).toBe(10000);
        expect(zigbeeToMatterPercent100ths(37)).toBe(6300);
        expect(matterPercent100thsToZigbee(0)).toBe(100);
        expect(matterPercent100thsToZigbee(10000)).toBe(0);
        expect(matterPercent100thsToZigbee(6300)).toBe(37);
    });

    it("invert=true keeps the device value meaning (no inversion) and still round-trips", () => {
        expect(zigbeeToMatterPercent100ths(100, true)).toBe(10000);
        expect(zigbeeToMatterPercent100ths(0, true)).toBe(0);
        expect(matterPercent100thsToZigbee(zigbeeToMatterPercent100ths(25, true), true)).toBe(25);
        expect(matterPercent100thsToZigbee(zigbeeToMatterPercent100ths(25), false)).toBe(25);
    });

    it("rejects out-of-range and non-finite values", () => {
        for (const bad of [-1, 101, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => zigbeeToMatterPercent100ths(bad)).toThrow();
        for (const bad of [-1, 10001, Number.NaN]) expect(() => matterPercent100thsToZigbee(bad)).toThrow();
    });

    it("maps actions and movements case-insensitively and leaves unknown values undefined", () => {
        expect(mapCoverAction(" OPEN ")).toBe("open");
        expect(mapCoverAction("toggle")).toBeUndefined();
        expect(mapCoverMovement("Rising")).toBe("opening");
        expect(mapCoverMovement("declining")).toBe("closing");
        expect(mapCoverMovement("paused")).toBe("stopped");
        expect(mapCoverMovement("wobbling")).toBeUndefined();
    });
});

describe("electrical unit conversion", () => {
    it("converts power and energy to Matter milli-units and rejects unknown units", () => {
        expect(toMatterElectrical("power", 1.5, "W")).toBe(1500);
        expect(toMatterElectrical("power", 2, "kW")).toBe(2_000_000);
        expect(toMatterElectrical("power", 7, "mW")).toBe(7);
        expect(toMatterElectrical("energy", 1.234, "kWh")).toBe(1_234_000);
        expect(toMatterElectrical("energy", 3, "Wh")).toBe(3000);
        expect(toMatterElectrical("voltage", 230.4, "V")).toBe(230_400);
        expect(toMatterElectrical("current", 0.25, "A")).toBe(250);
        expect(() => toMatterElectrical("power", 1, "VA")).toThrow("unsupported power unit");
        expect(() => toMatterElectrical("power", 1, undefined)).toThrow();
        expect(() => toMatterElectrical("current", 1, "kA")).toThrow();
        expect(() => toMatterElectrical("power", Number.NaN, "W")).toThrow();
        expect(() => toMatterElectrical("power", 1e300, "kW")).toThrow();
    });

    it("does not treat prototype keys as units", () => {
        expect(isKnownElectricalUnit("power", "constructor")).toBe(false);
        expect(isKnownElectricalUnit("power", "__proto__")).toBe(false);
        expect(isKnownElectricalUnit("power", "W")).toBe(true);
    });

    it("toWatts/toWattHours scale by the declared unit only", () => {
        expect(toWatts(1500, "mW")).toBeCloseTo(1.5);
        expect(toWatts(2, "kW")).toBe(2000);
        expect(toWattHours(2, "kWh")).toBe(2000);
        expect(() => toWatts(Number.POSITIVE_INFINITY, "W")).toThrow();
    });

    it("EnergyAccumulator flags a counter reset and rejects negative totals", () => {
        const acc = new EnergyAccumulator();
        expect(acc.observe({cumulativeWattHours: 100})).toEqual({value: 100, reset: false});
        expect(acc.observe({cumulativeWattHours: 150})).toEqual({value: 150, reset: false});
        expect(acc.observe({cumulativeWattHours: 5})).toEqual({value: 5, reset: true});
        expect(acc.observe({instantaneousWatts: 3})).toBeUndefined();
        expect(acc.lastCumulativeWattHours).toBe(5);
        expect(() => acc.observe({cumulativeWattHours: -1})).toThrow();
    });
});

describe("sensor mapping (occupancy/contact/temperature/humidity)", () => {
    it("occupancy uses OccupancySensing with a bitmap object and contact uses BooleanState", () => {
        expect(occupancyToMatter(true)).toEqual({occupied: true});
        expect(booleanSensorBySemantic("occupancy", true)).toEqual({
            known: true,
            value: {semantic: "occupancy", cluster: "OccupancySensing", value: true},
        });
        expect(booleanSensorBySemantic("contact", false, true)).toEqual({
            known: true,
            value: {semantic: "contact", cluster: "BooleanState", value: true},
        });
        expect(booleanSensorBySemantic("occupancy", null)).toEqual({known: false});
        expect(booleanSensorToMatter(undefined)).toEqual({known: false});
        expect(booleanSensorToMatter(true, true)).toEqual({known: true, value: false});
    });

    it("scales temperature/humidity to 0.01 units, keeps unknown unknown, clamps humidity and bounds temperature", () => {
        expect(celsiusToMatter(21.57)).toEqual({known: true, value: 2157});
        expect(celsiusToMatter(null)).toEqual({known: false});
        expect(() => celsiusToMatter(400)).toThrow();
        expect(() => celsiusToMatter(Number.NaN)).toThrow();
        expect(humidityPercentToMatter(55.5)).toEqual({known: true, value: 5550});
        expect(humidityPercentToMatter(100.3)).toEqual({known: true, value: 10000});
        expect(humidityPercentToMatter(-2)).toEqual({known: true, value: 0});
        expect(humidityPercentToMatter(undefined)).toEqual({known: false});
    });
});

describe("light, lock and thermostat conversions", () => {
    it("preserves light on/off and brightness boundaries in both directions", () => {
        expect(zigbeeBrightnessToMatter(0)).toEqual({level: 1, on: false});
        expect(zigbeeBrightnessToMatter(254)).toEqual({level: 254, on: true});
        expect(matterLevelToZigbee(1, false)).toBe(0);
        expect(matterLevelToZigbee(254)).toBe(254);
        expect(() => zigbeeBrightnessToMatter(255)).toThrow();
        expect(() => matterLevelToZigbee(0)).toThrow();
    });

    it("converts color endpoints and rejects invalid color values", () => {
        expect(zigbeeColorToMatter(360, 100)).toEqual({hue: 254, saturation: 254});
        expect(matterColorToZigbee(254, 254)).toEqual({hue: 360, saturation: 100});
        expect(zigbeeColorXyToMatter(0, 1)).toEqual({x: 0, y: 65535});
        expect(matterColorXyToZigbee(0, 65535)).toEqual({x: 0, y: 1});
        expect(() => zigbeeColorToMatter(361, 100)).toThrow();
        expect(() => matterColorXyToZigbee(65536, 0)).toThrow();
    });

    it("round-trips every Matter hue through fractional Zigbee hue and rejects non-finite values", () => {
        for (let hue = 0; hue <= 254; hue++) {
            const zigbee = matterColorToZigbee(hue, 100);
            expect(zigbeeColorToMatter(zigbee.hue, zigbee.saturation)).toEqual({hue, saturation: 100});
        }
        for (const hue of [-1, 361, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => zigbeeColorToMatter(hue, 100)).toThrow();
    });

    it("reports lock authorization and observed outcomes without guessing", () => {
        expect(authorizeLockCommand("unlock", true)).toBe("unlock");
        expect(() => authorizeLockCommand("unlock", false)).toThrow();
        expect(resolveLockOutcome(true)).toEqual({status: "confirmed", locked: true});
        expect(resolveLockOutcome(undefined)).toEqual({status: "unknown"});
        expect(resolveLockOutcome(true, true)).toEqual({status: "denied"});
        expect(resolveLockOutcome(true, false, true)).toEqual({status: "timeout"});
        expect(zigbeeLockStateToMatter("LOCKED")).toBe(1);
        expect(zigbeeLockStateToMatter("UNLOCKED")).toBe(2);
        expect(zigbeeLockStateToMatter("unknown")).toBeUndefined();
    });

    it("maps thermostat modes and validates setpoint bounds", () => {
        for (const [mode, value] of [
            ["off", 0],
            ["auto", 1],
            ["cool", 3],
            ["heat", 4],
            ["emergency_heating", 5],
        ] as const) {
            expect(zigbeeSystemModeToMatter(mode)).toBe(value);
            expect(matterSystemModeToZigbee(value)).toBe(mode);
        }
        expect(zigbeeSystemModeToMatter("fan_only")).toBeUndefined();
        expect(matterSystemModeToZigbee(2)).toBeUndefined();
        expect(validateThermostatMode("heat", ["off", "heat"])).toBe("heat");
        expect(() => validateThermostatMode("cool", ["off", "heat"])).toThrow();
        expect(celsiusSetpointToMatter(21.5, 5, 30)).toEqual({known: true, value: 2150});
        expect(matterSetpointToCelsius(2150, {min: 5, max: 30})).toBe(21.5);
        expect(() => celsiusSetpointToMatter(31, 5, 30)).toThrow();
        expect(() => matterSetpointToCelsius(400, {min: 5, max: 30})).toThrow();
    });
});

describe("planEndpointMapping", () => {
    const temperature: MappingExpose = {type: "numeric", name: "temperature", unit: "°C", access: 1};
    const occupancy: MappingExpose = {type: "binary", name: "occupancy", access: 1};
    const power: MappingExpose = {type: "numeric", name: "power", unit: "W", access: 1};

    it.each<[MappingExpose, string, string, string]>([
        [{type: "light"}, "light", "light", "Light"],
        [{type: "switch"}, "switch", "switch", "OnOffPlugInUnit"],
        [{type: "cover"}, "cover", "cover", "WindowCovering"],
        [{type: "lock"}, "lock", "lock", "DoorLock"],
        [{type: "climate"}, "thermostat", "thermostat", "Thermostat"],
        [{type: "enum", name: "action", values: ["single"]}, "button", "button", "GenericSwitch"],
        [{type: "numeric", name: "temperature"}, "temperature", "temperature", "TemperatureSensor"],
        [{type: "numeric", name: "humidity"}, "humidity", "humidity", "HumiditySensor"],
        [{type: "binary", name: "contact"}, "contact", "contact", "ContactSensor"],
        [{type: "binary", name: "presence"}, "occupancy", "presence", "OccupancySensor"],
        [{type: "binary", name: "occupancy"}, "occupancy", "occupancy", "OccupancySensor"],
        [{type: "numeric", name: "illuminance", unit: "lx"}, "illuminance", "illuminance", "LightSensor"],
        [{type: "binary", name: "water_leak"}, "waterLeak", "water-leak", "WaterLeakDetector"],
        [{type: "numeric", name: "power", unit: "W"}, "power", "power", "ElectricalMeter"],
        [{type: "numeric", name: "energy", unit: "kWh"}, "energy", "energy", "ElectricalMeter"],
        [{type: "numeric", name: "voltage", unit: "V"}, "voltage", "voltage", "ElectricalMeter"],
        [{type: "numeric", name: "current", unit: "A"}, "current", "current", "ElectricalMeter"],
    ])("maps $0 to the expected Matter device type", (expose, capability, ruleId, matterDeviceType) => {
        const plan = planEndpointMapping([expose]);
        expect(plan.capabilities).toHaveProperty(capability, expose);
        expect(plan.mappings).toContainEqual({ruleId, matterDeviceType, exposeName: expose.name ?? expose.type, supported: true});
    });

    it("keeps contact and excludes water leak when both share an endpoint", () => {
        const contact: MappingExpose = {type: "binary", name: "contact"};
        const leak: MappingExpose = {type: "binary", name: "water_leak"};
        const plan = planEndpointMapping([leak, contact]);
        expect(plan.capabilities.contact).toBe(contact);
        expect(plan.capabilities.waterLeak).toBeUndefined();
        expect(plan.mappings.some((mapping) => mapping.ruleId === "water-leak")).toBe(false);
    });

    it("maps occupancy and temperature on the primary endpoint", () => {
        const plan = planEndpointMapping([temperature, occupancy]);
        expect(Object.keys(plan.capabilities).sort()).toEqual(["occupancy", "temperature"]);
        expect(plan.mappings.find((m) => m.ruleId === "occupancy")).toMatchObject({matterDeviceType: "OccupancySensor", supported: true});
    });

    it("maps mmWave `presence` to occupancy, with `occupancy` taking precedence when both exist", () => {
        const presence: MappingExpose = {type: "binary", name: "presence", access: 1};
        expect(planEndpointMapping([presence]).capabilities.occupancy).toBe(presence);
        expect(planEndpointMapping([presence, occupancy]).capabilities.occupancy).toBe(occupancy);
    });

    it("does not map battery voltage (mV) to ElectricalPowerMeasurement", () => {
        const battery: MappingExpose = {type: "numeric", name: "battery", unit: "%", access: 1};
        const voltage: MappingExpose = {type: "numeric", name: "voltage", unit: "mV", access: 1};
        expect(Object.keys(planEndpointMapping([{type: "binary", name: "contact", access: 1}, battery, voltage]).capabilities)).toEqual(["contact"]);
        expect(planEndpointMapping([{type: "numeric", name: "voltage", unit: "V", access: 1}]).capabilities.voltage).toBeDefined();
    });

    it("non-primary endpoints do not receive unlabeled shared exposes, but keep endpoint-labeled ones", () => {
        const labeled: MappingExpose = {type: "binary", name: "contact", endpoint: "l2", access: 1};
        const primary = planEndpointMapping([temperature, power, labeled], {isPrimaryEndpoint: true});
        expect(Object.keys(primary.capabilities).sort()).toEqual(["contact", "power", "temperature"]);

        const secondary = planEndpointMapping([temperature, power, labeled], {isPrimaryEndpoint: false});
        expect(Object.keys(secondary.capabilities)).toEqual(["contact"]);
    });

    it("skips an electrical capability whose unit is unknown instead of guessing", () => {
        const plan = planEndpointMapping([{type: "numeric", name: "power", unit: "VA", access: 1}]);
        expect(plan.capabilities.power).toBeUndefined();
        expect(planEndpointMapping([{type: "numeric", name: "power", access: 1}]).capabilities.power).toBeUndefined();
    });

    it("derives buttons from the action enum and ignores brightness_move_up style values", () => {
        const action: MappingExpose = {
            type: "enum",
            name: "action",
            access: 1,
            values: ["1_single", "1_double", "2_hold", "brightness_move_up", "brightness_stop"],
        };
        const plan = planEndpointMapping([action]);
        expect(plan.capabilities.button).toBeDefined();
        expect(plan.buttons).toEqual(["1", "2"]);
    });

    it("returns no button list without an action enum", () => {
        expect(planEndpointMapping([temperature]).buttons).toEqual([]);
    });

    it("maps illuminance only in lux and water leak to the Matter water leak detector", () => {
        const illuminance: MappingExpose = {type: "numeric", name: "illuminance", unit: "lx", access: 1};
        const waterLeak: MappingExpose = {type: "binary", name: "water_leak", access: 1};
        const plan = planEndpointMapping([illuminance, waterLeak]);

        expect(plan.capabilities.illuminance).toBe(illuminance);
        expect(plan.capabilities.waterLeak).toBe(waterLeak);
        expect(plan.mappings.find((mapping) => mapping.ruleId === "water-leak")).toMatchObject({
            matterDeviceType: "WaterLeakDetector",
            supported: true,
        });
        expect(planEndpointMapping([{...illuminance, unit: "raw"}]).capabilities.illuminance).toBeUndefined();
    });
});
