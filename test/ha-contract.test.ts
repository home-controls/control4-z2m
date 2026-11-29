// The Home Assistant contract: what Home Assistant automations can rely on from
// this extension and converter, written to contract/home-assistant.json. The
// blueprints and packages live in control4-studio, which pins a copy of this file
// (its tools/sync-contract.mjs) and checks them against it, so they never import
// this repository's code. `npx vitest run -u test/ha-contract.test.ts` rewrites
// it after a change; CI fails while the committed file is stale.

import fs from "node:fs";
import path from "node:path";

import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {
    DEFAULT_TAP_WINDOW_MS,
    FAN_BUTTONS,
    type Family,
    GESTURES,
    MAX_TAP_WINDOW_MS,
    MIN_TAP_WINDOW_MS,
    MODELS,
    OUTLET_BUTTONS,
    PADDLE_BUTTONS,
    TAP_WINDOW_OPTION,
} from "../src/core/constants";
import {remoteEventType, SHOW_LIST_FIELDS} from "../src/devices/remote";
import {buildDefinitions, COMMON_KEYS, FAMILIES} from "../src/z2m/definitions";
import {commandOf, eventEntityConfig, eventTypeOf, SHARED_TOPIC} from "../src/z2m/extension";
import {CONTRACT_EVENTS} from "./contract";
import {Rig, tick} from "./rig";

const FILE = path.resolve(__dirname, "..", "contract", "home-assistant.json");
/** The IEEE a device not yet known has: a KC120277 then exposes every button. */
const ANY_IEEE = "0x000fff0000000001";

type Expose = {name?: string; values?: string[]};

/** The values of a model's `action` expose. */
function actionsOf(model: string): string[] {
    const def = buildDefinitions().find((d: {model: string}) => d.model === model) as {exposes: Expose[] | ((d: unknown, o: unknown) => Expose[])};
    const exposes = typeof def.exposes === "function" ? def.exposes({ieeeAddr: ANY_IEEE, modelID: model}, {}) : def.exposes;
    return exposes.find((x) => x.name === "action")?.values ?? [];
}

/** Every problem code the extension's status can report (src/z2m/status.ts). */
function problems(): string[] {
    const status = fs.readFileSync(path.resolve(__dirname, "..", "src", "z2m", "status.ts"), "utf8");
    const block = /export type Problem =([\s\S]*?);/.exec(status)?.[1] ?? "";
    return [...block.matchAll(/\|\s*"(\w+)"/g)].map((m) => m[1]);
}

const R250 = "0x000fff00000000e1";
const R260 = "0x000fff00000000e2";

/** One step of a remote run: a frame from a remote, or a list the extension is asked to show. */
type Step = {ieee: string; frame: string} | {ieee: string; showList: {title: string; items: string[]; tag?: string}};

/**
 * Runs on the remotes, each from a fresh start: the steps, and what each one made
 * the extension publish on the shared event topic. The remote blueprints' tests
 * replay these.
 */
const REMOTE_RUNS: Record<string, Step[]> = {
    sr250_key_press_hold_release: [
        {ieee: R250, frame: "0t0001 sa c4.zr.bb 0d 0000 0000 00000000"},
        {ieee: R250, frame: "0t0002 sa c4.zr.bh 0d 0000 0000"},
        {ieee: R250, frame: "0t0003 sa c4.zr.be 0d 0000 0000"},
        {ieee: R260, frame: "0t0004 sa c4.zr.bb 0c 0000 0000 00000000"},
    ],
    sr260_key_press_and_wake: [
        {ieee: R260, frame: "0t0001 sa c4.zr.bb 10 0000 0000 00000000"},
        {ieee: R260, frame: "0t0002 sa c4.zr.mot"},
    ],
    sr250_watch_menu: [
        {ieee: R250, frame: "0t0001 sa c4.zr.bb 02 0000 0000 00000000"},
        {ieee: R250, frame: "0t0002 sa c4.zr.bb 0d 0000 0000 00000000"},
        {ieee: R250, frame: "0t0003 sa c4.ln.is 0002 0002"},
        {ieee: R250, frame: "0t0004 sa c4.ln.cn 0002 0000"},
    ],
    sr260_watch_menu: [
        {ieee: R260, frame: "0t0001 sa c4.zr.bb 01 0000 0000 00000000"},
        {ieee: R260, frame: "0t0002 sa c4.zr.bb 0d 0000 0000 00000000"},
        {ieee: R260, frame: "0t0003 sa c4.ln.is 0002 0002"},
        {ieee: R260, frame: "0t0004 sa c4.ln.cn 0002 0000"},
    ],
    sr260_pick_from_list: [
        {ieee: R260, showList: {title: "Scenes", items: ["Movie", "Dinner"]}},
        {ieee: R260, frame: "0t0001 sa c4.ln.is 0002 0001"},
    ],
    // A pick that opens a sub-menu, whose tag names the entity: each pick says by itself which list it came from.
    sr260_tagged_menu_and_sub_menu: [
        {ieee: R260, showList: {title: "Lights", items: ["Lamp", "Ceiling"], tag: "menu_2"}},
        {ieee: R260, frame: "0t0001 sa c4.ln.is 0002 0000"},
        {ieee: R260, showList: {title: "Lamp", items: ["Off", "50%", "100%"], tag: "levels:light.lamp"}},
        {ieee: R260, frame: "0t0002 sa c4.ln.is 0003 0001"},
    ],
    // Page down re-sends the list with a new list id; the cancel on it still carries the tag.
    sr250_tagged_menu_page_and_cancel: [
        {ieee: R250, showList: {title: "Scenes", items: ["One", "Two", "Three", "Four", "Five", "Six", "Seven"], tag: "menu_1"}},
        {ieee: R250, frame: "0t0001 sa c4.zr.bb 0a 0000 0000 00000000"},
        {ieee: R250, frame: "0t0002 sa c4.ln.cn 0003 0005"},
    ],
    // A pick from a list another one has replaced: no item, no title and no tag.
    sr260_pick_from_replaced_list: [
        {ieee: R260, showList: {title: "Scenes", items: ["Movie", "Dinner"], tag: "menu_1"}},
        {ieee: R260, showList: {title: "Watch", items: ["YouTube", "Netflix"], tag: "menu_2"}},
        {ieee: R260, frame: "0t0001 sa c4.ln.is 0002 0001"},
    ],
};

describe("Home Assistant contract", () => {
    let rig: Rig;

    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        rig?.stop();
        vi.useRealTimers();
    });

    async function record(steps: Step[]): Promise<(Step & {published: Record<string, unknown>[]})[]> {
        rig = new Rig();
        rig.add(R250, "C4-SR250B", {type: "EndDevice"});
        rig.add(R260, "C4-SR260", {type: "EndDevice"});
        rig.start();
        const out: (Step & {published: Record<string, unknown>[]})[] = [];
        for (const step of steps) {
            const from = rig.events.length;
            if ("frame" in step) rig.ascii(step.ieee, step.frame);
            else {
                const shown = rig.runtime.set(step.ieee, "show_list", step.showList, {message: {}});
                await tick(100);
                await shown;
            }
            out.push({...step, published: rig.events.slice(from)});
        }
        rig.stop();
        return out;
    }

    it("is what contract/home-assistant.json holds", async () => {
        const remoteRuns: Record<string, unknown> = {};
        for (const [name, steps] of Object.entries(REMOTE_RUNS)) remoteRuns[name] = await record(steps);

        const contract = {
            about: "What Home Assistant automations can rely on from control4-z2m. Written by test/ha-contract.test.ts; do not edit.",
            sharedTopic: SHARED_TOPIC,
            gestures: GESTURES,
            tapWindow: {defaultMs: DEFAULT_TAP_WINDOW_MS, minMs: MIN_TAP_WINDOW_MS, maxMs: MAX_TAP_WINDOW_MS, option: TAP_WINDOW_OPTION},
            buttons: {paddle: PADDLE_BUTTONS, fan: FAN_BUTTONS, outlet: OUTLET_BUTTONS},
            models: MODELS.map((m) => {
                const actions = actionsOf(m.model);
                const commands = Object.fromEntries(actions.map((a) => [a, commandOf(a, m.family)]));
                return {
                    model: m.model,
                    family: m.family,
                    aliases: m.aliases,
                    description: m.description,
                    // action -> the command it is published with
                    actions: commands,
                    // command -> its type on the device's Control4 events entity, which declares exactly these
                    eventTypes: Object.fromEntries([...new Set(Object.values(commands))].map((c) => [c, eventTypeOf(c, m.family)])),
                };
            }),
            setKeys: {common: COMMON_KEYS, families: Object.fromEntries(Object.entries(FAMILIES).map(([f, d]) => [f, d.keys]))},
            // set key -> the fields its object value takes (show_list so far)
            setFields: {show_list: SHOW_LIST_FIELDS},
            problems: problems(),
            events: CONTRACT_EVENTS,
            remoteRuns,
        };

        // What the file says holds for the code it came from.
        for (const m of contract.models) {
            const types = Object.entries(m.eventTypes);
            for (const [c, t] of types) expect(t, c).toBe(m.family === "sr250" || m.family === "sr260" ? remoteEventType(c) : c);
            const declared = eventEntityConfig(ANY_IEEE, Object.keys(m.actions), m.family as Family).event_types as string[];
            expect([...declared].sort()).toEqual(types.map(([, t]) => t).sort());
        }
        expect(contract.problems).toContain("no_frames");
        expect(Object.values(remoteRuns).flat().length).toBe(Object.values(REMOTE_RUNS).flat().length);

        await expect(`${JSON.stringify(contract, null, 2)}\n`).toMatchFileSnapshot(FILE);
    });
});
