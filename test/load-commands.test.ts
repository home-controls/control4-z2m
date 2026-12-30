// What reaches a load: a command that failed is not sent again over a newer one,
// and a /set that says neither on nor off switches nothing.
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {HA_PROFILE} from "../src/core/constants";
import {SETTINGS_READ_KEY} from "../src/devices/dm";
import {DeliveryError, Rig, tick} from "./rig";

let rig: Rig;
const DIM = "0x000fff00000000b1";
const FIRE = "0x000fff00000000b2";
const APD = "0x000fff00000000a1";
const SW = "0x000fff00000000a2";
const OUTLET = "0x000fff00000000a3";
const FAN = "0x000fff00000000a4";
const ROSW = "0x000fff00000000a5";

beforeEach(async () => {
    vi.useFakeTimers();
    rig = new Rig();
    rig.add(DIM, "C4-DIM1-Z");
    rig.add(FIRE, "C4-FS1-Z");
    rig.add(APD, "C4-APD120");
    rig.add(SW, "C4-SW120277");
    rig.add(OUTLET, "LOZ-5S1-W");
    rig.add(FAN, "C4-4SF120");
    rig.add(ROSW, "C4-V-ROSW120");
    for (const id of rig.devices.keys()) rig.store.set(id, SETTINGS_READ_KEY, 1);
    rig.store.set(FAN, "fan_provisioned", true);
    rig.start();
    await tick(60_000); // past the start-up sends
});

afterEach(() => {
    rig.stop();
    vi.useRealTimers();
});

const set = (ieee: string, message: Record<string, unknown>, endpoint?: string) => {
    const key = Object.keys(message)[0];
    return rig.runtime.set(ieee, key, message[key], {message, endpoint});
};
/** The levels sent to a device in ZCL Move-to-Level frames. */
const levels = (ieee: string, from: number) =>
    rig.transport.sent
        .slice(from)
        .filter((s) => s.nwk === rig.nwk(ieee) && s.frame.profile === HA_PROFILE && s.frame.cluster === 8)
        .map((s) => s.frame.data[3]);
/** Fail the first frame `match` accepts. */
const failOnce = (match: (data: Buffer) => boolean) => {
    let done = false;
    rig.transport.failWith = (frame) => {
        if (done || !match(frame.data)) return undefined;
        done = true;
        return new DeliveryError("no delivery confirmation", "unconfirmed");
    };
};

describe("a load command a newer one overtook", () => {
    it("is not sent again over it, and publishes nothing", async () => {
        const from = rig.transport.sent.length;
        failOnce((d) => d[2] === 0x04 && d[3] > 0);
        const on = set(DIM, {state: "ON"});
        await tick(100);
        const off = set(DIM, {state: "OFF"});
        await tick(5_000);
        expect(levels(DIM, from)).toEqual([0]);
        expect(await on).toBeUndefined();
        expect(await off).toEqual({state: "OFF"});
    });

    /** Every frame that turns a load off fails, on the retry too. */
    const failOff = (off: (data: Buffer) => boolean) => {
        rig.transport.failWith = (frame) => (off(frame.data) ? new DeliveryError("no delivery confirmation", "unconfirmed") : undefined);
    };
    const levelOff = (d: Buffer) => d[2] === 0x04 && d[3] === 0;
    const zclOff = (d: Buffer) => d.length === 3 && d[2] === 0x00;

    it.each<[string, string, (d: Buffer) => boolean, string | undefined]>([
        ["C4-DIM1-Z", DIM, levelOff, undefined],
        ["C4-APD120", APD, levelOff, undefined],
        ["C4-SW120277", SW, zclOff, undefined],
        ["LOZ-5S1-W", OUTLET, (d) => d.toString("latin1").includes("c4.dm.tv 00 00 00"), "l1"],
        ["C4-4SF120", FAN, (d) => d.toString("latin1").includes("c4.dmx.fsc 00 00"), undefined],
    ])("but reached a %s still says what the load does when the newer one never got there", async (_model, ieee, isOff, endpoint) => {
        rig.transport.latency = 200;
        failOff(isOff);
        const on = set(ieee, {state: "ON"}, endpoint);
        await tick(50);
        const off = expect(set(ieee, {state: "OFF"}, endpoint)).rejects.toThrow(DeliveryError);
        await tick(10_000);
        await off;
        expect(await on).toMatchObject({state: "ON"});
    });

    it("and reached the load publishes nothing when a newer one got there, though the newest did not", async () => {
        rig.transport.latency = 200;
        failOff(levelOff);
        const first = set(DIM, {brightness: 100});
        await tick(10);
        const second = set(DIM, {brightness: 200});
        await tick(10);
        const third = expect(set(DIM, {state: "OFF"})).rejects.toThrow(DeliveryError);
        await tick(10_000);
        await third;
        expect(await first).toBeUndefined();
        expect(await second).toEqual({state: "ON", brightness: 200});
    });

    it("is still sent again when nothing newer came", async () => {
        const from = rig.transport.sent.length;
        failOnce((d) => d[2] === 0x04);
        const on = set(DIM, {brightness: 100});
        await tick(5_000);
        expect(levels(DIM, from)).toEqual([100]);
        expect(await on).toEqual({state: "ON", brightness: 100});
    });

    it("is one for the same outlet: the other outlet's command doesn't count", async () => {
        const from = rig.transport.sent.length;
        failOnce((d) => d.toString("latin1").includes("c4.dm.tv 00 00 64"));
        const one = set(OUTLET, {state: "ON"}, "l1");
        await tick(100);
        const two = set(OUTLET, {state: "OFF"}, "l2");
        await tick(5_000);
        expect(await one).toEqual({state: "ON"});
        expect(await two).toEqual({state: "OFF"});
        expect(rig.cmds(from).filter((c) => c.startsWith("c4.dm.tv"))).toEqual(["c4.dm.tv 01 00 00", "c4.dm.tv 00 00 64"]);
    });
});

describe("a /set state", () => {
    const loads: [string, string][] = [
        ["C4-DIM1-Z", DIM],
        ["C4-FS1-Z", FIRE],
        ["C4-APD120", APD],
        ["C4-SW120277", SW],
        ["LOZ-5S1-W", OUTLET],
        ["C4-4SF120", FAN],
        ["C4-V-ROSW120", ROSW],
    ];

    it.each(loads)("that is neither on nor off is refused, and sends a %s nothing", async (_model, ieee) => {
        const from = rig.transport.sent.length;
        for (const state of ["", "of", "0", 1, null]) {
            await expect(set(ieee, {state})).rejects.toThrow(/ON, OFF or TOGGLE|needed/);
        }
        await tick(5_000);
        // Its keep-alive Gets go out at a random time, so only the commands count.
        expect(rig.transport.sent.slice(from).filter((s) => s.nwk === rig.nwk(ieee) && !s.text.startsWith("0g"))).toEqual([]);
    });

    it.each(loads)("false turns a %s off, not on", async (_model, ieee) => {
        const p = set(ieee, {state: false});
        await tick(5_000);
        expect(await p).toMatchObject({state: "OFF"});
    });

    it("takes a null brightness as absent, and refuses a blank one", async () => {
        const from = rig.transport.sent.length;
        const p = set(DIM, {state: "ON", brightness: null});
        await tick(3_000);
        expect(await p).toMatchObject({state: "ON"});
        expect(levels(DIM, from)[0]).toBeGreaterThan(0);
        const n = rig.transport.sent.length;
        await expect(set(DIM, {brightness: null})).rejects.toThrow(/needed/);
        await expect(set(DIM, {brightness: ""})).rejects.toThrow(/not a number/);
        await expect(set(DIM, {transition: 2})).rejects.toThrow(/needed/);
        expect(levels(DIM, n)).toEqual([]);
    });

    it("checks both ramps before it writes either", async () => {
        const from = rig.transport.sent.length;
        await expect(set(DIM, {set_on_off_ramps: {on_time_ms: 500, off_time_ms: "soon"}})).rejects.toThrow(/not a number/);
        await tick(1_000);
        expect(rig.cmds(from).filter((c) => c.startsWith("c4.dm.tv 00 0"))).toEqual([]);
    });
});

describe("the link", () => {
    it("counts a device that answered as answering, though the Get's acknowledgement was lost", async () => {
        rig.transport.failWith = (frame) => {
            const text = frame.data.toString("latin1");
            if (!text.includes("c4.sy.fwv")) return undefined;
            rig.ascii(DIM, `0r${text.slice(2, 6)} 000 c4.sy.fwv 03.22.41`);
            return new DeliveryError("no ack", "failed");
        };
        const ping = rig.runtime.honestPing(DIM);
        await tick(10_000);
        expect(await ping).toBe(true);
    });

    it("keeps sending when the system clock steps back an hour", async () => {
        const first = set(DIM, {state: "ON"});
        await tick(1_000);
        await first;
        vi.setSystemTime(Date.now() - 3_600_000);
        const from = rig.transport.sent.length;
        void set(DIM, {state: "OFF"});
        await tick(1_000);
        expect(levels(DIM, from)).toEqual([0]);
    });
});

describe("the fan's set-up", () => {
    it("is done again at the next start when the fan could not be reached", async () => {
        const r = new Rig();
        r.add(FAN, "C4-4SF120");
        r.transport.failWith = () => new DeliveryError("no ack", "failed");
        r.start();
        await tick(60_000);
        expect(r.store.get(FAN, "fan_provisioned")).toBeUndefined();
        r.stop();
    });
});
