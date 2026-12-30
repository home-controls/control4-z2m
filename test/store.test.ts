// The saved settings survive a disk that fails: a file that can't be read is
// never replaced by an empty one, and a save that was cut short never lands.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

import {Store} from "../src/core/store";
import {captureLogger} from "./rig";

const KP = "0x000fff0000006e2a";
let dir: string;
let file: string;

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "c4z2m-store-"));
    file = path.join(dir, "control4.json");
    const store = new Store(file, captureLogger());
    store.set(KP, "button_1_idle_color", "blue");
    store.flushSync();
});

afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, {recursive: true, force: true});
});

const failRead = () =>
    vi.spyOn(fs, "readFileSync").mockImplementationOnce(() => {
        throw Object.assign(new Error("permission denied"), {code: "EACCES"});
    });

describe("Store", () => {
    it("keeps a file it can't read as .corrupt, and says so", () => {
        failRead();
        const log = captureLogger();
        const store = new Store(file, log);
        store.setMeta("x", true);
        store.flushSync();
        expect(fs.readFileSync(`${file}.corrupt`, "utf8")).toContain("blue");
        expect(log.lines.join()).toContain("unreadable");
    });

    it("saves nothing over a file it can neither read nor move", () => {
        failRead();
        const rename = fs.renameSync;
        vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
            if (String(to).endsWith(".corrupt")) throw Object.assign(new Error("not permitted"), {code: "EPERM"});
            rename(from, to);
        });
        const store = new Store(file, captureLogger());
        store.setMeta("x", true);
        store.flushSync();
        expect(fs.readFileSync(file, "utf8")).toContain("blue");
    });

    it("starts empty and quiet when there is no file yet", () => {
        const log = captureLogger();
        const store = new Store(path.join(dir, "new", "control4.json"), log);
        expect(store.knownDevices()).toEqual([]);
        expect(log.lines).toEqual([]);
    });

    it("writes the whole file even when the disk takes it in parts", () => {
        const real = fs.writeSync as (...args: unknown[]) => number;
        vi.spyOn(fs, "writeSync").mockImplementation(((fd: number, data: string | Uint8Array, ...rest: unknown[]) =>
            typeof data === "string" ? real(fd, data.slice(0, 10)) : real(fd, data, ...rest)) as typeof fs.writeSync);
        const store = new Store(file, captureLogger());
        store.set(KP, "button_2_idle_color", "white");
        store.flushSync();
        vi.restoreAllMocks();
        expect(new Store(file, captureLogger()).get(KP, "button_2_idle_color")).toBe("white");
    });
});
