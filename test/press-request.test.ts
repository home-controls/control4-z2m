// A press request makes up one tap of a button: the run a finger's tap publishes,
// marked `test`, with nothing sent to the device.
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {MODELS} from "../src/core/constants";
import {SETTINGS_READ_KEY} from "../src/devices/dm";
import {buildDefinitions} from "../src/z2m/definitions";
import {showEvent} from "./contract";
import {Rig, tick} from "./rig";

let rig: Rig;
const KP = "0x000fff00000000c1";
const KC = "0x000fff00000000c2";
const KD = "0x000fff00000000c3";
const DIM = "0x000fff00000000b1";
const APD = "0x000fff00000000a1";
const REMOTE = "0x000fff00000000e2";

beforeEach(async () => {
    vi.useFakeTimers();
    rig = new Rig();
    rig.add(KP, "KPZ-3B1");
    rig.add(KC, "C4-KC120277");
    rig.add(KD, "C4-KD120");
    rig.add(DIM, "C4-DIM1-Z");
    rig.add(APD, "C4-APD120");
    rig.add(REMOTE, "C4-SR260", {type: "EndDevice"});
    for (const id of rig.devices.keys()) rig.store.set(id, SETTINGS_READ_KEY, 1);
    rig.start();
    await tick(60_000); // past the start-up sends
});

afterEach(() => {
    rig.stop();
    vi.useRealTimers();
});

const device = (ieee: string) => {
    const dev = rig.runtime.get(ieee);
    if (!dev) throw new Error(`no handler for ${ieee}`);
    return dev;
};
const shown = (from: number) => rig.events.slice(from).map((e) => showEvent(e, e.action, e.test === true ? "test" : ""));
/** A finger's tap on a KP keypad button, with the keypad's own count after it. */
async function tapKeypad(id = "00"): Promise<void> {
    rig.ascii(KP, `0t0041 sa c4.kp.bb ${id}`);
    await tick(100);
    rig.ascii(KP, `0t0042 sa c4.kp.bc ${id}`);
    await tick(1_600);
    rig.ascii(KP, `0t0043 sa c4.kp.cc ${id} 01`);
    await tick(1_000);
}

describe("a made-up tap", () => {
    it("publishes what a finger's tap on the same button does, with only the mark added", async () => {
        await tapKeypad(); // teaches that the button releases
        let from = rig.events.length;
        await tapKeypad();
        const real = rig.events.slice(from);
        from = rig.events.length;
        const actionsFrom = rig.published.length;
        const run = device(KP).pressTap("button_1");
        await tick(2_000);
        expect(rig.events.slice(from)).toEqual(real.map((e) => ({...e, test: true})));
        expect(await run).toEqual(real.map((e) => e.action));
        // Zigbee2MQTT's own `action` goes out too, marked the same way.
        const actions = rig.published.slice(actionsFrom).filter((p) => p.payload.action !== undefined);
        expect(actions.map((p) => p.payload.action)).toEqual(await run);
        expect(actions.every((p) => p.payload.action_test === true)).toBe(true);
    });

    it("is not a known tap on a button never seen releasing, and doesn't teach that it releases", async () => {
        for (let i = 0; i < 2; i++) {
            const from = rig.events.length;
            const run = device(KP).pressTap("button_2");
            await tick(2_000);
            await run;
            expect(shown(from)).toEqual(["button_2_press test", "button_2_release test", "button_2_fast_single test known=false", "button_2_single test"]);
        }
        expect(rig.store.get(KP, "releasing_buttons")).toBeUndefined();
    });

    it("has no release on a DIM1-Z, and is known at the press", async () => {
        rig.store.set(DIM, "ba", 0);
        const from = rig.events.length;
        const run = device(DIM).pressTap("button_2");
        await tick(2_000);
        await run;
        expect(shown(from)).toEqual(["button_2_press test", "button_2_tap_known test #1", "button_2_fast_single test known=true", "button_2_single test"]);
    });

    it("keeps to the device's tap window, the longest too", async () => {
        const kp = rig.devices.get(KP);
        if (kp) kp.options.tap_window = 1.5;
        const from = rig.events.length;
        const run = device(KP).pressTap("button_1");
        await tick(1_400);
        expect(rig.events.length - from).toBe(2);
        await tick(200);
        expect(shown(from).at(-1)).toContain("fast_single");
        await tick(200);
        expect((await run).at(-1)).toBe("button_1_single");
    });

    it("sends the device nothing and leaves its state alone", async () => {
        await tick(10_000);
        const sent = rig.transport.sent.filter((s) => s.nwk === rig.nwk(KP) && !s.text.startsWith("0g")).length;
        const state = {...rig.last(KP)};
        const run = device(KP).pressTap("button_1");
        await tick(3_000);
        await run;
        expect(rig.transport.sent.filter((s) => s.nwk === rig.nwk(KP) && !s.text.startsWith("0g")).length).toBe(sent);
        expect(rig.last(KP)).toEqual(state);
    });
});

describe("a real press during a made-up one", () => {
    it("takes over: the taps are counted together and the rest of the made-up one is dropped", async () => {
        await tapKeypad();
        const from = rig.events.length;
        const run = expect(device(KP).pressTap("button_1")).rejects.toThrow(/real press on button_1 took over/);
        await tick(300);
        await tapKeypad();
        await tick(3_000);
        await run;
        expect(shown(from)).toEqual([
            "button_1_press test",
            "button_1_release test",
            "button_1_tap_known test #1",
            "button_1_press",
            "button_1_release",
            "button_1_tap_known #2",
            "button_1_fast_double known=true",
            "button_1_single", // the keypad's own count: it saw one tap
        ]);
    });

    it("takes over with a hold too, when its press was lost on the way", async () => {
        const from = rig.events.length;
        const run = expect(device(KC).pressTap("button_1")).rejects.toThrow(/real press on button_1 took over/);
        await tick(300);
        rig.ascii(KC, "0t0051 sa c4.dmx.hc 00");
        await tick(3_000);
        await run;
        expect(shown(from).at(-1)).toBe("button_1_hold");
    });

    it("on another button leaves it alone", async () => {
        const run = device(KP).pressTap("button_1");
        await tick(50);
        await tapKeypad("01");
        expect((await run).at(-1)).toBe("button_1_single");
    });
});

describe("a press request is refused", () => {
    const refused = (ieee: string, button: string, why: RegExp) => expect(device(ieee).pressTap(button)).rejects.toThrow(why);

    it("for a button that drives its own load, until it no longer does", async () => {
        const from = rig.events.length;
        await refused(DIM, "button_1", /own load/);
        await refused(APD, "top", /own load/);
        await refused(KD, "button_1", /own load/);
        await refused(KD, "aux_top", /own load/);
        expect(rig.events.length).toBe(from);
        rig.store.set(APD, "top_button_behaviour", "event_only");
        rig.store.set(KD, "button_position_1_behaviour", "event_only");
        const runs = [device(APD).pressTap("top"), device(KD).pressTap("button_1")];
        await tick(2_000);
        await Promise.all(runs);
        await refused(APD, "bottom", /own load/);
        // The id a real top half sends.
        expect(rig.events.slice(from).find((e) => e.action === "top_press")?.button_id).toBe(1);
    });

    it.each(["C4-FS1-Z", "C4-4SF120", "LOZ-5S1-W", "LOZ-5D1-W", "C4-V-ROSW120", "C4-SW120277", "C4-FPD120"])(
        "for every button of a %s out of the box",
        async (model) => {
            const id = rig.add("0x000fff00000000d1", model);
            rig.runtime.seedModel(id, model);
            const buttons = [...device(id).pressTargets().keys()];
            expect(buttons.length).toBeGreaterThan(0);
            for (const b of buttons) await refused(id, b, /own load/);
        },
    );

    it("for a remote, a button it doesn't have, and a second press while one runs", async () => {
        await refused(REMOTE, "select", /no button a press request can press/);
        await refused(KP, "button_4", /no button 'button_4' \(it has button_1, button_2, button_3\)/);
        const run = device(KP).pressTap("button_1");
        await refused(KP, "button_2", /still running/);
        await tick(2_000);
        await run;
    });

    it("while a real tap on the button is still being counted", async () => {
        rig.ascii(KP, "0t0041 sa c4.kp.bb 00");
        await tick(100);
        await refused(KP, "button_1", /still being counted/);
    });

    it("while the button is held, until it is let go", async () => {
        const kc = rig.devices.get(KC);
        if (kc) kc.options = {button_layout: "1, 4, 5", button_numbering: "slots"};
        rig.ascii(KC, "0t0051 sa c4.dmx.bp 00");
        await tick(500);
        rig.ascii(KC, "0t0052 sa c4.dmx.hc 00");
        await tick(5_000);
        const from = rig.events.length;
        await refused(KC, "button_1", /button_1 is being held/);
        expect(rig.events.length).toBe(from);
        const other = device(KC).pressTap("button_4"); // only that button
        await tick(2_000);
        await other;
        rig.ascii(KC, "0t0053 sa c4.dmx.he 00");
        await tick(100);
        const run = device(KC).pressTap("button_1");
        await tick(2_000);
        expect((await run).at(-1)).toBe("button_1_single");
    });

    it("on a held button no longer than a minute, should its let-go be lost", async () => {
        rig.ascii(KC, "0t0052 sa c4.dmx.hc 00");
        await tick(59_000);
        await refused(KC, "button_1", /is being held/);
        await tick(2_000);
        const run = device(KC).pressTap("button_1");
        await tick(2_000);
        expect((await run).at(-1)).toBe("button_1_single");
    });

    it("part way, when the extension stops", async () => {
        const run = expect(device(KP).pressTap("button_1")).rejects.toThrow(/let go of the device/);
        await tick(50);
        rig.stop();
        await run;
    });
});

describe("the buttons a press request can name", () => {
    it("are a KC120277's fitted ones, under its numbering", () => {
        const dev = rig.devices.get(KC);
        if (dev) dev.options = {button_layout: "1, 4, 5", button_numbering: "slots"};
        expect([...device(KC).pressTargets()].map(([name, t]) => [name, t.id])).toEqual([
            ["button_1", 0],
            ["button_4", 3],
            ["button_5", 4],
        ]);
    });

    it.each(MODELS.filter((m) => !["z2io", "sr250", "sr260"].includes(m.family)).map((m) => m.model))("are the ones a %s exposes", (model) => {
        const id = rig.add("0x000fff00000000d2", model);
        rig.runtime.seedModel(id, model);
        const def = buildDefinitions().find((d: {model: string}) => d.model === model);
        const exposes = typeof def.exposes === "function" ? def.exposes({ieeeAddr: id, modelID: model}, {}) : def.exposes;
        const actions: string[] = exposes.find((x: {name?: string}) => x.name === "action").values;
        const names = actions.filter((a) => a.endsWith("_press")).map((a) => a.replace(/_press$/, ""));
        const targets = [...device(id).pressTargets().keys()];
        // While its layout isn't known, a KC120277 or KD120 exposes names its numbering can't send yet.
        if (["C4-KC120277", "C4-KD120"].includes(model)) expect(names).toEqual(expect.arrayContaining(targets));
        else expect(targets.sort()).toEqual(names.sort());
    });
});
