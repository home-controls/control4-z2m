// The two LED layers on one LED: a stored colour set while a status colour shows
// must not paint over it, and a borrowed follow-load LED is always given back.
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {SETTINGS_READ_KEY} from "../src/devices/dm";
import {DeliveryError, Rig, tick} from "./rig";

let rig: Rig;
const KP3 = "0x000fff00000000c1";
const DIM = "0x000fff00000000b1";
const APD = "0x000fff00000000a1";
const KC = "0x000fff00000000a2";
/** No background polls: they go out at random times, and these tests check exactly what is sent. */
const NO_POLLS = {options: {power_poll: 0, ambient_light_poll: 0}};

beforeEach(async () => {
    vi.useFakeTimers();
    rig = new Rig();
    rig.add(KP3, "KPZ-3B1");
    rig.add(DIM, "C4-DIM1-Z");
    rig.add(APD, "C4-APD120", NO_POLLS);
    rig.add(KC, "C4-KC120277", NO_POLLS);
    for (const id of rig.devices.keys()) {
        rig.store.set(id, SETTINGS_READ_KEY, 1);
        rig.store.set(id, "led_defaults", "existing");
    }
    rig.store.set(APD, "led_top_mode", "follow_load");
    rig.start();
    await tick(35_000);
});

afterEach(() => {
    rig.stop();
    vi.useRealTimers();
});

const set = async (ieee: string, key: string, value: unknown) => {
    const p = rig.runtime.set(ieee, key, value, {message: {[key]: value}});
    await tick(500);
    return p;
};
/** Lose the first frame holding `text`. */
const loseOnce = (text: string) => {
    let lost = false;
    rig.transport.failWith = (frame) => {
        if (lost || !frame.data.toString("latin1").includes(text)) return undefined;
        lost = true;
        return new DeliveryError("no ack", "failed");
    };
};

describe("a stored colour set under a status colour", () => {
    it("is stored on a keypad without showing over the status, and shows at the clear", async () => {
        await set(KP3, "button_2_idle_color", "blue");
        await set(KP3, "led_status", {buttons: 2, color: "red"});
        const from = rig.transport.sent.length;
        await set(KP3, "led_brightness", 50);
        expect(rig.cmds(from)).toEqual(["c4.kp.lf 01 00007f"]);
        await set(KP3, "led_status", {buttons: 2, clear: true});
        expect(rig.cmds().at(-1)).toBe("c4.kp.lv 01 00007f");
    });

    it("does not show over it on a KC120277 or a DIM1-Z either, nor does its read-back", async () => {
        await set(KC, "led_status", {buttons: 3, color: "red"});
        await set(DIM, "led_status", {color: "red"});
        await tick(5_000);
        const from = rig.transport.sent.length;
        await set(KC, "led_3_idle_color", "blue");
        await set(DIM, "led_top_on_color", "blue");
        await tick(5_000);
        expect(rig.cmds(from).filter((c) => c.includes("0000ff"))).toEqual([]);
        await set(KC, "led_status", {buttons: 3, clear: true});
        await set(DIM, "led_status", {clear: true});
        await tick(5_000);
        expect(rig.cmds(from)).toEqual(expect.arrayContaining(["c4.dmx.led 02 04 0000ff", "c4.dm.l0o 0000ff"]));
    });

    it("stops a fade the status overtakes", async () => {
        await set(KP3, "led_transition", 5);
        await set(KP3, "button_2_idle_color", "green");
        await set(KP3, "button_2_idle_color", "blue");
        await set(KP3, "led_status", {buttons: 2, color: "red"});
        await tick(10_000);
        expect(
            rig
                .cmds()
                .filter((c) => c.startsWith("c4.kp.lv 01"))
                .at(-1),
        ).toBe("c4.kp.lv 01 ff0000");
    });

    it("lets a later status go out that equals what the status layer last sent", async () => {
        await set(KP3, "led_status", {buttons: 2, color: "red"});
        await set(KP3, "led_status", {buttons: 2, clear: true}); // black: no idle colour yet
        await set(KP3, "button_2_idle_color", "blue");
        await set(KP3, "led_status", {buttons: 2, color: "off"});
        expect(rig.cmds().at(-1)).toBe("c4.kp.lv 01 000000");
    });
});

describe("a follow-load LED borrowed for a status colour", () => {
    it("is given back at a clear though its switch to programmed was not confirmed", async () => {
        loseOnce("c4.dmx.led 01 01 00");
        await set(APD, "led_status", {buttons: 1, color: "red"});
        const from = rig.transport.sent.length;
        await set(APD, "led_status", {buttons: 1, clear: true});
        expect(rig.cmds(from)).toContain("c4.dmx.led 01 01 01");
        expect(rig.store.get(APD, "led_borrowed")).toEqual([]);
    });

    it("gets the mode again with its next paint when that was not confirmed", async () => {
        loseOnce("c4.dmx.led 01 01 00");
        await set(APD, "led_status", {buttons: 1, color: "red"});
        const from = rig.transport.sent.length;
        await set(APD, "led_status", {buttons: 1, color: "red"});
        expect(rig.cmds(from)).toEqual(["c4.dmx.led 01 01 00", "c4.dmx.led 01 05 ff0000"]);
    });

    it("is given back again when only the colour of the pair was lost", async () => {
        await set(APD, "led_status", {buttons: 1, color: "red"});
        loseOnce("c4.dmx.led 01 05");
        await set(APD, "led_status", {buttons: 1, clear: true});
        const from = rig.transport.sent.length;
        await tick(40_000); // the self-repaint
        expect(rig.cmds(from).filter((c) => c.startsWith("c4.dmx.led 01"))).toEqual(["c4.dmx.led 01 01 01", expect.stringMatching(/^c4\.dmx\.led 01 05 /)]);
    });

    it("stays borrowed when a mode picked for it is refused or lost", async () => {
        await set(APD, "led_status", {buttons: 1, color: "red"});
        await expect(rig.runtime.set(APD, "led_top_mode", "sideways", {message: {}})).rejects.toThrow(/unknown LED mode/);
        expect(rig.store.get(APD, "led_borrowed")).toEqual([1]);
    });
});

describe("LED input that makes no sense", () => {
    it("is refused, and nothing is sent", async () => {
        const from = rig.transport.sent.length;
        const bad = (key: string, value: unknown) => expect(rig.runtime.set(KP3, key, value, {message: {}})).rejects.toThrow();
        await bad("led_status", {color: ["x", 0, 0]});
        await bad("led_status", {state: "constructor"});
        await bad("led_status", {color: "red", effect: "toString"});
        await bad("led_effect", {effect: "constructor"});
        await tick(1_000);
        expect(rig.cmds(from)).toEqual([]);
    });
});
