/**
 * C4-SR250B / C4-SR260 remotes (ports of control4_sr250.py,
 * control4_remote.py, c4_display_cluster.py and C4RemoteButtonCluster).
 *
 * Buttons: c4.zr.bb (press) / bh (hold, repeats) / be (release).
 * LCD: c4.ln.ri "<room>" "<source>" (rows 1/2), c4.ln.sl (menu header), the
 * remote's c4.ln.gi page requests answered with the item labels, c4.ln.is /
 * cn (pick / cancel), c4.ln.le (close), c4.ln.dm <seconds> "<text>" (pop-up).
 * SR260 also: c4.zr.fr 01 <seconds> (beep), c4.zr.blb (screen backlight 0-100),
 * c4.zr.st (awake time, seconds), c4.ln.sc 0a 0 64 <level> "<label>" (volume bar).
 * The remote sits at "waiting for network" until it is commissioned
 * (identity, clock, locale, room) and needs cluster 0x0001 bound to us.
 */

import {parseColour} from "../core/animation";
import {C4_CLUSTER, type Gesture, REMOTE_COMMANDS, SR250_BUTTONS, SR260_BUTTONS} from "../core/constants";
import {isDeliveryFailure} from "../core/link";
import {buildFrame, hex2, hex4, type ParsedFrame, parseHex, sanitize} from "../core/protocol";
import {C4Device, type Payload, type SetMeta, toNumber} from "./base";

/**
 * What every event type on a remote's Control4 events entity starts with
 * (ADR 0005). Its key commands already do (the ZHA remote quirks'
 * `remote_button_*` names); its other events get it. Zigbee2MQTT's own event
 * entity, with `experimental_event_entities` on, keeps `menu_select`,
 * `menu_cancel` and `motion_wake` as they are, and `event.received` on the
 * remote hears both entities: without the prefix each would run twice.
 */
export const REMOTE_EVENT_PREFIX = "remote_";

/**
 * The type a remote's event has on its Control4 events entity: `menu_select`
 * -> `remote_menu_select`, `remote_button_short_press` as it is. The event's
 * `command` keeps its name on both topics.
 */
export function remoteEventType(command: string): string {
    return command.startsWith(REMOTE_EVENT_PREFIX) ? command : `${REMOTE_EVENT_PREFIX}${command}`;
}

export const DEFAULT_ROOM = "Home";
const LOCALE = "en_US";
const WAKE_REFRESH_MIN = 5_000;
/**
 * How long after a wake, a key or a re-join a controller read still refreshes the screen. The read
 * came 0.1-34 s after a wake (2026-11-28); with none of them that recent, it is the read that comes
 * with each check-in (about every 10.6 minutes), while the screen is off (#95).
 */
const READ_REFRESH_WINDOW = 60_000;
/**
 * The gaps before each try of a wake's clock, rows and open menu: right at a
 * wake the first sends can fail at once (DELIVERY_FAILED) while the remote
 * re-joins, so an undelivered refresh goes out again about 1.5, 5.5 and 13.5 s
 * after the first try.
 */
const WAKE_TRIES = [0, 1_500, 4_000, 8_000];
/**
 * How long after the extension last heard from a remote a set still reaches it. Between uses a remote
 * sleeps and takes nothing: of the sets sniffed on 2026-11-27 and 28, 1094 of 1095 sent within 5 s of
 * the remote's last frame were answered, 8 of 16 at 5-20 s, and 5 of 320 later than that.
 */
export const AWAKE_FOR = 20_000;
const DIAG_POLL = 30 * 60_000;
const PAGE_SIZE = 5;
const GI_MAX_FRAME = 70;
/** Longest frame (bytes, with CR LF) sent to a remote's LCD - the bound the menu pages already use. */
export const LCD_MAX_FRAME = GI_MAX_FRAME;
/** Room row length; the rest of the frame goes to the source row. */
export const ROOM_MAX = 24;
/** Sequence placeholder of the same width as a real one, for measuring. */
const SEQ0 = "0000";

/** `text`, shortened until `build(text)` fits one frame. */
export function fitLcd(build: (text: string) => string, text: string): string {
    let s = text;
    while (s && buildFrame(build(s)).length > LCD_MAX_FRAME) s = s.slice(0, -1);
    return s;
}
/**
 * How long a pop-up stays up when no time is given. c4.ln.dm's first byte is the time in seconds (the
 * Director's DisplayMessage(text, seconds)), not an icon: 0x5a, the byte every pop-up has had so far, is 90 s.
 */
const DM_DEFAULT_SECONDS = 0x5a;
// Probe Gets never go out for names that look like reset / reboot / firmware commands.
const GET_BLOCKED = ["rst", "rb", "reset", "fw", "boot", "er" + "ase", "fac"];
const GET_ALLOWED = ["c4.sy.fwv"];

export const SR250_GI_TEMPLATE = "0r{seq} 000 {n} {items}";
export const SR260_GI_TEMPLATE = "0r{seq} 000 {items}";
export const GI_ITEM_TEMPLATE = '"{icon}{label}"';

/**
 * An SR260 menu item's icons by name. The label's first byte is an icon code: the remote draws the glyph
 * its firmware table holds at code - 2; 00, 01 and anything past 0x31 draw none. Names as seen on a
 * 2.2.50 remote, every one checked on its screen.
 */
export const LIST_ICONS: Record<string, number> = {
    right_arrow: 0x02,
    check: 0x03,
    info: 0x04,
    warning: 0x05,
    star: 0x06,
    dot: 0x07,
    dash: 0x08,
    music: 0x09,
    light_on: 0x0a,
    light_off: 0x0b,
    fan_on: 0x0c,
    fan_off: 0x0d,
    fireplace_on: 0x0e,
    fireplace_off: 0x0f,
    fountain_on: 0x10,
    fountain_off: 0x11,
    irrigation_on: 0x12,
    irrigation_off: 0x13,
    contact_open: 0x14,
    contact_closed: 0x15,
    unlocked: 0x16,
    locked: 0x17,
    door_open: 0x18,
    door_closed: 0x19,
    garage_open: 0x1a,
    garage_closed: 0x1b,
    fence_open: 0x1c,
    fence_closed: 0x1d,
    window_open: 0x1e,
    window_closed: 0x1f,
    curtains_open: 0x20,
    curtains_closed: 0x21,
    blinds_up: 0x22,
    blinds_down: 0x23,
    lift_up: 0x24,
    lift_down: 0x25,
    screen_up: 0x26,
    screen_down: 0x27,
    glass_broken: 0x28,
    glass_not_broken: 0x29,
    sensor_active_1: 0x2a,
    sensor_inactive_1: 0x2b,
    sensor_active_2: 0x2c,
    sensor_inactive_2: 0x2d,
    circle_check: 0x2e,
    circle: 0x2f,
    light_dot_on: 0x30,
    light_dot_off: 0x31,
};

const GLYPH = /^\[([^\]]+)\]/;

/**
 * A `[xx]` (hex byte) or, with `names`, `[name]` (LIST_ICONS, any case, spaces or _) prefix off `text`;
 * an unknown name stays in the text. Titles take bytes only: the names are item icons.
 */
export function splitGlyph(text: string, names = true): [number | undefined, string] {
    const m = GLYPH.exec(text);
    if (!m) return [undefined, text];
    const code = /^[0-9a-f]{2}$/i.test(m[1])
        ? Number.parseInt(m[1], 16)
        : names
          ? LIST_ICONS[
                m[1]
                    .trim()
                    .toLowerCase()
                    .replace(/[\s_-]+/g, "_")
            ]
          : undefined;
    return code === undefined ? [undefined, text] : [code, text.slice(m[0].length)];
}

function format(template: string, fields: Record<string, string>): string {
    return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
        if (!(name in fields)) throw new Error(`unknown placeholder ${whole}`);
        return fields[name];
    });
}

/**
 * The fields a `show_list` /set takes; the Home Assistant contract lists them. `tag` is the caller's own
 * string, given back on the list's `menu_select` or `menu_cancel`, so a pick says which list it came from
 * when a title can't (two lists can share one, and an entity's name can change).
 */
export const SHOW_LIST_FIELDS = ["title", "items", "selected_index", "tag"] as const;

/** A `show_list` /set's value: only the fields SHOW_LIST_FIELDS names can be read from it. */
type ShowListRequest = Partial<Record<(typeof SHOW_LIST_FIELDS)[number], unknown>>;

/** A `show_list`'s tag: "" when it has none; a string, number or boolean as its text; anything else refused. */
function listTag(raw: unknown): string {
    if (raw === undefined || raw === null) return "";
    if (typeof raw === "object") throw new Error("show_list: tag must be a string");
    return String(raw);
}

interface Menu {
    listId: number;
    title: string;
    /** The caller's tag for the list ("" for none): kept through a page turn and a wake's re-show. */
    tag: string;
    items: string[];
    icons?: (number | undefined)[];
    selectedIndex: number;
    cursor?: number;
    /** The c4.ln.sl that showed it, without the sequence: re-sent after a wake. */
    header?: string;
    /** When the remote last took it (ctx.now()); undefined while it is going out. */
    sentAt?: number;
}

export class Remote extends C4Device {
    protected buttons: Record<number, string> = SR250_BUTTONS;
    protected pageKeys: Record<string, number> = {"04": -1, "0a": 1};
    protected giTemplate = SR250_GI_TEMPLATE;
    protected titleIcon = 0x81;
    menu: Menu | undefined;
    private listId = 0;
    /** Rows (and an SR260's text colour) the remote hasn't got: its next key press refreshes the screen too. */
    protected screenPending = false;
    private lastRefresh = Number.NEGATIVE_INFINITY;
    private refreshing = false;
    private lastWake = Number.NEGATIVE_INFINITY;
    /** The last wake or key, and the last re-join (announce): a controller read soon after one refreshes the screen. */
    private lastActive = Number.NEGATIVE_INFINITY;
    private lastRejoin = Number.NEGATIVE_INFINITY;
    /** Its last Control4 frame, and the last send it didn't take (awake). */
    private lastFrame = Number.NEGATIVE_INFINITY;
    private lastLost = Number.NEGATIVE_INFINITY;
    private lastDiag = Number.NEGATIVE_INFINITY;
    private bootstrapped = false;
    /** Sends (beep, backlight, awake time) asked for while the remote slept, by key: they go out with its next wake. */
    private held = new Map<string, () => Promise<void>>();
    /** The Gets the first diagnostic poll after a start sends; later ones (every 30 minutes) read only the battery. */
    protected diagGets = ["c4.zr.bl"];
    private diagRead = false;

    override start(hotLoad = false): void {
        if (this.bootstrapped) return;
        this.bootstrapped = true;
        // Commissioned before the hot-load: its next wake re-pushes the clock and the rows.
        if (!hotLoad) this.after(16_000, () => this.bootstrap());
    }

    // -- LCD rows -----------------------------------------------------------------

    room(): string {
        const v = this.setting<string>("room_name");
        if (v) return v;
        const opt = this.option("lcd_default_room");
        return typeof opt === "string" && opt.trim() ? opt.trim() : DEFAULT_ROOM;
    }

    source(): string {
        return this.setting<string>("active_source", "");
    }

    async sendRoomInfo(room: string, source: string): Promise<void> {
        const r = fitLcd((s) => `0s${SEQ0} c4.ln.ri "${s}" ""`, sanitize(room).slice(0, ROOM_MAX));
        const src = fitLcd((s) => `0s${SEQ0} c4.ln.ri "${r}" "${s}"`, sanitize(source));
        await this.set(`c4.ln.ri "${r}" "${src}"`);
    }

    /**
     * Whether the remote sent a Control4 frame (a key, a wake, a reply) in the last AWAKE_FOR, and took
     * what was sent since: if not, it is asleep and a set can't reach it. Its check-ins don't count: it
     * sends one, with its controller read, every 10.6 minutes while asleep.
     */
    protected awake(): boolean {
        return this.lastFrame > this.lastLost && this.ctx.now() - this.lastFrame < AWAKE_FOR;
    }

    /** Every send, noting whether the remote took it (awake). */
    override async sendText(text: string, dstEp?: number, srcEp?: number, options?: {ack?: boolean}): Promise<void> {
        const askedAt = this.ctx.now();
        try {
            await super.sendText(text, dstEp, srcEp, options);
            this.lastLost = Number.NEGATIVE_INFINITY;
        } catch (error) {
            // A frame since then: it woke while this send was failing.
            if (isDeliveryFailure(error) && this.lastFrame <= askedAt) this.lastLost = this.ctx.now();
            throw error;
        }
    }

    /** The last of the changes asked for (inTurn), while any is under way. */
    private turn: Promise<void> | undefined;

    /**
     * `run` once the changes asked for before it are done, so it sees awake() as it is when its
     * send would go out: a remote may fall asleep with several waiting, and each send it then
     * misses takes about 3 s.
     */
    protected inTurn<T>(run: () => Promise<T>): Promise<T> {
        const done = this.turn ? this.turn.then(run) : run();
        const turn: Promise<void> = done
            .then(
                () => undefined,
                () => undefined,
            )
            .then(() => {
                if (this.turn === turn) this.turn = undefined;
            });
        this.turn = turn;
        return done;
    }

    /** The screen parts with a send on its way, and whether another was asked for meanwhile. */
    private pushing = new Map<string, boolean>();

    /**
     * One send of a screen part (`what`) at a time: those asked for meanwhile become one more, which
     * reads the newest setting, or wait for the wake when the remote didn't take the first.
     */
    protected async pushLatest(what: string, push: () => Promise<unknown>): Promise<void> {
        if (this.pushing.has(what)) {
            this.pushing.set(what, true);
            return;
        }
        this.pushing.set(what, false);
        try {
            do {
                await this.inTurn(async () => {
                    this.pushing.set(what, false);
                    if (!this.holdForWake(what)) await push();
                });
            } while (this.pushing.get(what) && this.alive);
        } finally {
            this.pushing.delete(what);
        }
    }

    /**
     * True when the remote is asleep: `what` (a /set's change to its screen) then waits for its next
     * wake, whose refresh sends the rows and colour anyway, instead of a send that only fails.
     */
    protected holdForWake(what: string): boolean {
        if (this.awake()) return false;
        this.screenPending = true;
        this.log.debug(`Control4 ${this.name}: ${what} held for the remote's next wake (asleep)`);
        return true;
    }

    /** `send` now when the remote is awake; otherwise (or when it fails) at its next wake, the latest per `key`. */
    protected sendOrHold(key: string, send: () => Promise<void>): Promise<void> {
        // This one is newer than whatever waits for the wake.
        this.held.delete(key);
        return this.inTurn(async () => {
            // And than one that failed while this one waited its turn.
            this.held.delete(key);
            if (this.awake()) {
                try {
                    await send();
                    return;
                } catch (error) {
                    if (!isDeliveryFailure(error)) throw error;
                }
            }
            this.held.set(key, send);
            this.screenPending = true;
            this.log.debug(`Control4 ${this.name}: ${key} held for the remote's next wake`);
        });
    }

    /** The held sends; one that fails again stays held. */
    private async sendHeld(): Promise<void> {
        for (const [key, send] of this.held) {
            try {
                await send();
                if (this.held.get(key) === send) this.held.delete(key); // a newer one held meanwhile stays
            } catch (error) {
                this.log.debug(`Control4 ${this.name}: held ${key} failed: ${error}`);
                return;
            }
        }
    }

    /** Push the cached rows; false when the remote did not take it (re-sent on wake). */
    async pushRoomInfo(): Promise<boolean> {
        // Before the send: a change held while it goes out sets it again.
        this.screenPending = false;
        try {
            await this.sendRoomInfo(this.room(), this.source());
        } catch (error) {
            this.screenPending = true;
            this.log.warning(`Control4 ${this.name}: LCD rows undelivered (${(error as Error).message}) - will re-send when the remote wakes`);
            return false;
        }
        return true;
    }

    async sendTime(): Promise<void> {
        const now = new Date();
        const dow = now.getDay() === 0 ? 7 : now.getDay();
        await this.set(`c4.zr.tm ${hex2(now.getHours())} ${hex2(now.getMinutes())} ${hex2(now.getSeconds())} ${hex2(dow)}`);
    }

    async sendLocale(): Promise<void> {
        await this.set(`c4.zr.loc 00 0f "${LOCALE}"`);
    }

    async clearDisplay(): Promise<void> {
        await this.sendText(`0i${hex4(this.nextSeq())} c4.ln.le`);
    }

    /** A pop-up for `seconds` (1-255; the remote takes it down itself). */
    async displayMessage(message: string, seconds = DM_DEFAULT_SECONDS): Promise<void> {
        const secs = Math.max(1, Math.min(255, Math.round(seconds)));
        const text = fitLcd((s) => `0i${SEQ0} c4.ln.dm ${hex2(secs)} "${s}"`, sanitize(message));
        await this.sendText(`0i${hex4(this.nextSeq())} c4.ln.dm ${hex2(secs)} "${text}"`);
    }

    // -- commissioning -------------------------------------------------------------

    async bootstrap(): Promise<void> {
        for (let attempt = 0; attempt < 4 && this.alive; attempt++) {
            try {
                await this.ctx.sendIdentity(this, `${this.family}_bootstrap`);
                await this.sleep(400);
                await this.sendTime();
                await this.sleep(400);
                await this.sendLocale();
                await this.sleep(400);
                await this.sendRoomInfo(this.room(), this.source());
                this.screenPending = false;
                this.log.info(`Control4 ${this.name}: commissioned (identity, clock, locale, room '${this.room()}') [${attempt + 1}/4]`);
                if (attempt === 0) {
                    await this.sleep(400);
                    for (const ep of [197, 1]) {
                        try {
                            await this.ctx.bind(this.ieee, ep, C4_CLUSTER);
                        } catch (error) {
                            this.log.debug(`Control4 ${this.name}: bind ep ${ep} failed: ${error}`);
                        }
                    }
                }
            } catch (error) {
                this.log.debug(`Control4 ${this.name}: bootstrap send failed [${attempt + 1}/4]: ${error}`);
            }
            await this.sleep(6_000);
        }
    }

    // -- receive -------------------------------------------------------------------

    override handleAscii(frame: ParsedFrame): void {
        const t = frame.tokens;
        this.lastFrame = this.ctx.now();
        if (frame.kind === "init" && t[1] === "c4.ln.gi" && t.length >= 5) {
            const listId = parseHex(t[2]);
            const offset = parseHex(t[3]);
            const count = parseHex(t[4]);
            if (listId !== undefined && offset !== undefined && count !== undefined) {
                this.spawn(this.answerGi(listId, offset, count, frame.seq));
                return;
            }
        }
        if (frame.kind === "reply" && t.length >= 4 && t[1] === "000") {
            if (t[2] === "c4.zr.bl") this.setBattery(parseHex(t[3]));
            const read = READBACK[t[2]];
            const v = parseHex(t[3]);
            // A held set (not out yet) wins over the remote's old value.
            if (read && v !== undefined && !this.held.has(read[0])) this.publish({[read[0]]: read[1] ? v !== 0 : v});
        }
        super.handleAscii(frame);
    }

    private setBattery(level: number | undefined): void {
        if (level !== undefined && level >= 0 && level <= 100) this.publish({battery: level});
    }

    private fireKey(hex: string | undefined, gesture: Gesture): void {
        const id = parseHex(hex);
        if (id === undefined) return;
        const name = this.buttons[id];
        if (name === undefined) {
            this.log.warning(`Control4 ${this.name}: unmapped button 0x${hex2(id)}`);
            return;
        }
        const command = REMOTE_COMMANDS[gesture];
        this.emitAction(name, gesture, {action_button_id: id, ...(command ? {action_command: command} : {})}, false);
    }

    protected override onAnnounce(ns: string, data: string[]): void {
        switch (ns) {
            case "c4.zr.bb":
                this.fireKey(data[0], "press");
                break;
            case "c4.zr.bh":
                this.fireKey(data[0], "hold");
                break;
            case "c4.zr.be":
                this.fireKey(data[0], "release");
                break;
            case "c4.ln.is":
                this.menuSelect(parseHex(data[0]) ?? 0, parseHex(data[1]) ?? 0);
                break;
            case "c4.ln.ise":
                break; // release of the matching `is`
            case "c4.ln.cn":
                this.menuCancel(parseHex(data[0]) ?? 0, parseHex(data[1]) ?? 0);
                break;
            case "c4.zr.mot":
                this.emitEvent("motion_wake");
                break;
            case "c4.zr.bl":
                this.setBattery(parseHex(data[0]));
                break;
            default:
                this.log.debug(`Control4 ${this.name}: ${ns} ${data.join(" ")}`);
        }
        // What the Director does on wake: re-push the clock and the rows.
        const key = (data[0] ?? "").toLowerCase();
        if (ns === "c4.zr.bb" && key in this.pageKeys) this.pageList(this.pageKeys[key]);
        if (ns === "c4.zr.mot" || ns === "c4.zr.bb") {
            this.lastActive = this.ctx.now();
            this.diagPoll();
        }
        if (ns === "c4.zr.mot") {
            this.lastWake = this.ctx.now();
            this.wakeRefresh({sendTime: true});
        } else if (ns === "c4.zr.bb" && this.screenPending) this.wakeRefresh({sendTime: false});
    }

    /**
     * An SR260 reads attributes from its controller (0x000C and 0x0001) as it wakes, and after a re-join (which it does
     * on a wake after a few minutes asleep, with no announce): then its screen says
     * "rejoining network" until the clock and rows come again, and it has dropped any open
     * menu. So the read refreshes the screen, inside the wake debounce, unless a refresh is
     * already under way. It also reads them with every check-in, asleep with its screen off:
     * a read with no wake, key or re-join in the last READ_REFRESH_WINDOW sends nothing, and
     * the next wake refreshes the screen.
     */
    override onControllerRead(): void {
        if (this.refreshing) return;
        // Usually a second after the motion wake: that wake is when the screen was last lost.
        const now = this.ctx.now();
        if (now - Math.max(this.lastActive, this.lastRejoin) > READ_REFRESH_WINDOW) return;
        this.wakeRefresh({sendTime: true, force: true, wokeAt: now - this.lastWake < WAKE_REFRESH_MIN ? this.lastWake : now});
    }

    /** It announced itself: it re-joined, so the controller read that follows refreshes the screen. */
    override noteRejoined(): void {
        this.lastRejoin = this.ctx.now();
    }

    /**
     * One refresh at a time: the clock (with `sendTime`) and rows, then the open menu, each
     * tried again (WAKE_TRIES) until delivered, or until the remote has sent nothing for
     * AWAKE_FOR: the rest then waits for its next wake. `force` skips the wake debounce.
     */
    private wakeRefresh(opts: {sendTime: boolean; force?: boolean; wokeAt?: number}): void {
        const now = this.ctx.now();
        if (this.refreshing || (!opts.force && now - this.lastRefresh < WAKE_REFRESH_MIN)) return;
        this.lastRefresh = now;
        this.refreshing = true;
        const wokeAt = opts.wokeAt ?? now;
        this.spawn(
            (async () => {
                let rows = false;
                try {
                    for (const delay of WAKE_TRIES) {
                        if (delay) await this.sleep(delay);
                        // `now`: what started the refresh may be a controller read, not a Control4 frame.
                        if (!this.alive || this.ctx.now() - Math.max(this.lastFrame, now) >= AWAKE_FOR) return;
                        // Again, too, when a change was held since the last try.
                        if (!rows || this.screenPending) rows = await this.refreshRows(opts.sendTime);
                        if (rows) await this.sendHeld();
                        if (rows && (await this.reshowMenu(wokeAt)) && !this.screenPending) return;
                    }
                } finally {
                    this.refreshing = false;
                }
            })(),
        );
    }

    /** Clock (when asked) and rows; false when the rows were not delivered. */
    private async refreshRows(sendTime: boolean): Promise<boolean> {
        if (sendTime) {
            try {
                await this.sendTime();
            } catch (error) {
                this.log.debug(`Control4 ${this.name}: wake tm failed: ${error}`);
            }
            await this.sleep(200);
        }
        return this.pushRoomInfo();
    }

    /**
     * The open menu again, which the remote drops while asleep: only one it last took
     * before `wokeAt`. One shown since (or still going out) is on its screen already, and
     * one picked or closed meanwhile must stay shut. False when not delivered.
     */
    private async reshowMenu(wokeAt: number): Promise<boolean> {
        const stale = (m: Menu | undefined): m is Menu & {header: string} => !!m?.header && m.sentAt !== undefined && m.sentAt < wokeAt;
        if (!stale(this.menu)) return true;
        const menu = this.menu;
        await this.sleep(200);
        if (this.menu !== menu || !stale(menu)) return true;
        try {
            await this.sendText(`0i${hex4(this.nextSeq())} ${menu.header}`);
            menu.sentAt = this.ctx.now();
        } catch (error) {
            this.log.debug(`Control4 ${this.name}: menu re-show failed: ${error}`);
            return false;
        }
        return true;
    }

    private diagPoll(): void {
        const now = this.ctx.now();
        if (now - this.lastDiag < DIAG_POLL) return;
        this.lastDiag = now;
        this.spawn(
            (async () => {
                for (const name of this.diagRead ? ["c4.zr.bl"] : this.diagGets) await this.sendText(`0g${hex4(this.nextSeq())} ${name}`);
                this.diagRead = true;
            })().catch(() => {
                this.lastDiag = Number.NEGATIVE_INFINITY; // asleep: retry on the next wake
            }),
        );
    }

    // -- menus -------------------------------------------------------------------

    /**
     * Never 0x0001: an SR260 draws list 1 as a centred heading (its first item)
     * with no title or count, not as a menu. 2 and up give the normal menu (the
     * Director's own lists start higher).
     */
    private nextListId(): number {
        const next = this.listId + 1;
        this.listId = next > 0xffff ? 2 : Math.max(next, 2);
        return this.listId;
    }

    async showList(
        title: string,
        items: string[],
        selectedIndex: number,
        opts: {titleIcon?: number; tag?: string; icons?: (number | undefined)[]; cursor?: number} = {},
    ): Promise<void> {
        if (!items.length) throw new Error("show_list: items must contain at least one entry");
        const sel = Math.max(0, Math.min(items.length - 1, Math.trunc(selectedIndex) || 0));
        const listId = this.nextListId();
        // Whole before it goes out: the remote may ask for the labels before the send is confirmed,
        // and another list may be shown meanwhile.
        const menu: Menu = {listId, title, tag: opts.tag ?? "", items, selectedIndex: sel, icons: opts.icons, cursor: opts.cursor};
        this.menu = menu;
        const head = `c4.ln.sl ${hex4(listId)} ${hex4(items.length)} ${hex4(sel)} "${String.fromCharCode((opts.titleIcon ?? this.titleIcon) & 0xff)}`;
        const shown = fitLcd((s) => `0i${SEQ0} ${head}${s}"`, sanitize(title));
        menu.header = `${head}${shown}"`;
        try {
            await this.sendText(`0i${hex4(this.nextSeq())} ${menu.header}`);
            menu.sentAt = this.ctx.now();
        } catch (error) {
            // A newer list may be up by now: it stays.
            if (this.menu === menu) this.menu = undefined;
            if (isDeliveryFailure(error)) {
                this.log.warning(`Control4 ${this.name}: menu undelivered - the remote is probably asleep; press a key and retry`);
                return;
            }
            throw error;
        }
    }

    async closeList(): Promise<void> {
        this.menu = undefined;
        try {
            await this.clearDisplay();
        } catch (error) {
            this.log.debug(`Control4 ${this.name}: close_list undelivered: ${error}`);
        }
    }

    private pageList(direction: number): void {
        const menu = this.menu;
        if (!menu?.items.length) return;
        const cur = menu.cursor ?? menu.selectedIndex;
        const next = Math.max(0, Math.min(menu.items.length - 1, cur + direction * PAGE_SIZE));
        if (next === cur) return;
        this.spawn(this.showList(menu.title, menu.items, next, {tag: menu.tag, icons: menu.icons, cursor: next}));
    }

    private menuSelect(listId: number, idx: number): void {
        const menu = this.menu?.listId === listId ? this.menu : undefined;
        const item = menu && idx >= 0 && idx < menu.items.length ? menu.items[idx] : null;
        this.menu = undefined;
        const tag = menu?.tag ?? "";
        this.emitEvent("menu_select", {
            action_list_id: listId,
            action_selected_index: idx,
            action_item: item,
            action_title: menu?.title ?? "",
            action_tag: tag,
        });
        this.log.info(`Control4 ${this.name}: menu_select list=0x${hex4(listId)} idx=${idx} item=${item}${tag ? ` tag=${tag}` : ""}`);
        // Keep the room on row 1 and show the pick as the source, as the Director does.
        this.spawn(
            (async () => {
                if (item) {
                    this.saveSetting("active_source", item);
                    this.publish({active_source: item});
                }
                try {
                    await this.sendRoomInfo(this.room(), this.source());
                } catch {
                    // asleep
                }
                // A list shown while the rows went out (a sub-menu the pick opened) stays up.
                if (!this.menu) await this.closeList();
            })(),
        );
    }

    private menuCancel(listId: number, idx: number): void {
        const menu = this.menu?.listId === listId ? this.menu : undefined;
        this.menu = undefined;
        this.emitEvent("menu_cancel", {action_list_id: listId, action_selected_index: idx, action_title: menu?.title ?? "", action_tag: menu?.tag ?? ""});
        this.spawn(this.closeList());
    }

    giSetting(key: "gi_icon" | "gi_max_items" | "gi_reply_ep"): number {
        const defaults = {gi_icon: 0x01, gi_max_items: 0, gi_reply_ep: 1};
        const v = Number(this.setting<number>(key, defaults[key]));
        return Number.isFinite(v) ? v : defaults[key];
    }

    /** Answer a c4.ln.gi page request with as many labels as fit one frame. */
    async answerGi(listId: number, offset: number, count: number, seq: string): Promise<void> {
        const menu = this.menu;
        if (!menu || menu.listId !== listId) {
            this.log.debug(`Control4 ${this.name}: gi for list 0x${hex4(listId)} with no matching menu`);
            return;
        }
        const icon = this.giSetting("gi_icon");
        const maxItems = this.giSetting("gi_max_items");
        const replyEp = this.giSetting("gi_reply_ep") || 1;
        const prefix = icon <= 0xff ? String.fromCharCode(icon) : "";
        let items = count ? menu.items.slice(offset, offset + count) : menu.items.slice(offset);
        if (maxItems) items = items.slice(0, maxItems);
        const template = this.setting<string>("gi_template") || this.giTemplate;
        const itemTemplate = this.setting<string>("gi_item_template") || GI_ITEM_TEMPLATE;
        const fields = {seq, list: hex4(listId), offset: hex4(offset), count: hex4(count)};
        const render = (parts: string[]) => {
            const f = {...fields, n: hex4(parts.length), items: parts.join(" ")};
            try {
                return format(template, f).trimEnd();
            } catch {
                this.log.warning(`Control4 ${this.name}: bad gi_template '${template}'`);
                return format(this.giTemplate, f).trimEnd();
            }
        };
        const parts: string[] = [];
        for (let i = 0; i < items.length; i++) {
            const text = sanitize(items[i]);
            const glyph = menu.icons?.[offset + i];
            const ic = glyph !== undefined ? String.fromCharCode(glyph) : prefix;
            const partFor = (label: string) => {
                try {
                    return format(itemTemplate, {icon: ic, label, index: hex4(offset + i)});
                } catch {
                    return format(GI_ITEM_TEMPLATE, {icon: ic, label});
                }
            };
            const over = (label: string) => render([...parts, partFor(label)]).length + 2 - GI_MAX_FRAME;
            let label = text;
            if (over(label) > 0) {
                if (parts.length) break;
                // First on its page and too long for a frame of its own: cut to what fits, or the page stays empty.
                while (label && over(label) > 0) label = label.slice(0, -1);
            }
            parts.push(partFor(label));
        }
        try {
            await this.sendText(render(parts), replyEp);
        } catch (error) {
            this.log.warning(`Control4 ${this.name}: menu labels undelivered: ${error}`);
        }
    }

    // -- control -----------------------------------------------------------------

    protected async showListFromPayload(data: ShowListRequest): Promise<void> {
        const raw = data.items;
        const items = Array.isArray(raw) ? raw.map((x) => String(x ?? "")) : String(raw ?? "").split("|");
        await this.showList(String(data.title ?? ""), items, Number(data.selected_index ?? 0), {tag: listTag(data.tag)});
    }

    override async setValue(key: string, value: unknown, meta: SetMeta): Promise<Payload | undefined> {
        const obj = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
        switch (key) {
            case "room_name":
            case "active_source": {
                const text = value === null || value === undefined ? "" : String(value);
                this.saveSetting(key, text);
                await this.pushLatest("LCD rows", () => this.pushRoomInfo());
                return {[key]: key === "room_name" ? this.room() : text};
            }
            case "set_room_info": {
                if (obj.room !== undefined) this.saveSetting("room_name", String(obj.room ?? ""));
                if (obj.source !== undefined) this.saveSetting("active_source", String(obj.source ?? ""));
                await this.pushLatest("LCD rows", () => this.pushRoomInfo());
                return {room_name: this.room(), active_source: this.source()};
            }
            case "show_list":
                await this.showListFromPayload(obj);
                return undefined;
            case "close_list":
                await this.closeList();
                return undefined;
            case "display_message": {
                const text = String(value ?? "");
                if (!text) await this.clearDisplay();
                else await this.displayMessage(text);
                return {display_message: text};
            }
            case "display_icon": {
                // Ignored: c4.ln.dm has no icon (its byte is the time). Still taken, so automations that set it keep working.
                const icon = Math.round(toNumber(value, 0, 255));
                this.saveSetting(key, icon);
                return {display_icon: icon};
            }
            case "gi_icon":
            case "gi_max_items":
            case "gi_reply_ep":
                this.saveSetting(key, Math.round(toNumber(value, 0, 0xffff)));
                return undefined;
            case "gi_template":
            case "gi_item_template":
                this.saveSetting(key, value ? String(value) : undefined);
                return undefined;
            case "c4_send":
            case "send_raw":
                throw new Error("raw Set frames are disabled on remotes (an SR250 once lost its firmware to a bad Set)");
            case "c4_get":
            case "send_get": {
                const cmd = String(value && typeof value === "object" ? (value as {cmd?: unknown}).cmd : value).trim();
                const name = cmd.split(" ")[0].toLowerCase();
                if (!cmd || (!GET_ALLOWED.includes(name) && GET_BLOCKED.some((b) => (name.split(".").pop() ?? "").includes(b)))) {
                    throw new Error(`refused probe Get '${cmd}'`);
                }
                break;
            }
        }
        return super.setValue(key, value, meta);
    }

    override initialState(): Payload {
        return {room_name: this.room(), active_source: this.source()};
    }
}

export class Sr260 extends Remote {
    protected override buttons = SR260_BUTTONS;
    protected override pageKeys = {"09": -1, "0a": 1};
    protected override giTemplate = SR260_GI_TEMPLATE;
    protected override diagGets = ["c4.zr.bl", "c4.zr.blb", "c4.zr.st", "c4.zr.kbl", "c4.zr.ls", "c4.zr.wom"];

    /** A title may start with a `[xx]` icon byte; items also take an icon name (LIST_ICONS). */
    protected override async showListFromPayload(data: ShowListRequest): Promise<void> {
        const tag = listTag(data.tag);
        const [titleIcon, title] = splitGlyph(String(data.title ?? ""), false);
        const raw = data.items;
        const rawItems = Array.isArray(raw) ? raw.map((x) => String(x ?? "")) : String(raw ?? "").split("|");
        const icons: (number | undefined)[] = [];
        const labels = rawItems.map((r) => {
            const [g, label] = splitGlyph(r);
            icons.push(g);
            return label;
        });
        await this.showList(title, labels, Number(data.selected_index ?? 0), {
            titleIcon: titleIcon ?? 0x81,
            tag,
            icons: icons.some((g) => g !== undefined) ? icons : undefined,
        });
    }

    /** A pop-up for `seconds` (0: the default 90 s); the remote takes it down itself. */
    async showMessage(message: string, seconds: number): Promise<void> {
        if (!message) {
            await this.clearDisplay();
            return;
        }
        try {
            await this.displayMessage(message, seconds > 0 ? seconds : DM_DEFAULT_SECONDS);
        } catch (error) {
            this.log.warning(`Control4 ${this.name}: message undelivered (${error})`);
        }
    }

    /**
     * The rows, then the text colour when one is set: every path that pushes rows (setup,
     * wake, /set) re-applies it. The colour going undelivered doesn't make the rows count as
     * undelivered; the next push sends it again.
     */
    override async sendRoomInfo(room: string, source: string): Promise<void> {
        await super.sendRoomInfo(room, source);
        const color = this.setting<number>("text_color_byte");
        if (typeof color === "number") await this.trySet(`c4.zr.tc ${hex2(color)}`);
    }

    /** The text colour now; one the remote didn't take waits for its next wake like the rows. */
    private async sendColour(): Promise<void> {
        const byte = this.setting<number>("text_color_byte");
        if (typeof byte !== "number") return;
        try {
            await this.set(`c4.zr.tc ${hex2(byte)}`);
        } catch (error) {
            if (!isDeliveryFailure(error)) throw error;
            this.screenPending = true;
            this.log.warning(`Control4 ${this.name}: text colour undelivered (${(error as Error).message}) - will re-send when the remote wakes`);
        }
    }

    override async setValue(key: string, value: unknown, meta: SetMeta): Promise<Payload | undefined> {
        if (key === "text_color") {
            const byte = rgb332(value); // throws on what isn't a colour, keeping the saved one
            this.saveSetting("text_color_byte", byte);
            if (byte !== undefined) await this.pushLatest("text colour", () => this.sendColour());
            return {text_color: byte === undefined ? "" : rgb332Hex(byte)};
        }
        if (key === "show_message") {
            // `icon` is still taken and ignored: a pop-up has none (c4.ln.dm's byte is the time).
            const obj = value && typeof value === "object" ? (value as Record<string, unknown>) : {message: value};
            await this.showMessage(String(obj.message ?? ""), Number(obj.seconds ?? 0) || 0);
            return undefined;
        }
        switch (key) {
            case "beep": {
                const secs = Math.round(toNumber(value, 1, 255));
                await this.sendOrHold("beep", () => this.sendText(`0i${hex4(this.nextSeq())} c4.zr.fr 01 ${hex2(secs)}`));
                return undefined;
            }
            case "backlight": {
                const level = Math.round(toNumber(value, 0, 100));
                await this.sendOrHold("backlight", () => this.set(`c4.zr.blb ${hex2(level)}`));
                return {backlight: level};
            }
            case "awake_time": {
                const secs = Math.round(toNumber(value, 1, 255));
                await this.sendOrHold("awake_time", () => this.set(`c4.zr.st ${hex2(secs)}`));
                return {awake_time: secs};
            }
            case "volume_bar": {
                // A moment's overlay, as the Director sends on each volume press: no use once the remote sleeps.
                const obj = value && typeof value === "object" ? (value as Record<string, unknown>) : {level: value};
                const level = Math.round(toNumber(obj.level, 0, 100));
                const head = `c4.ln.sc 0a 0 64 ${hex2(level)} "`;
                const label = fitLcd((s) => `0i${SEQ0} ${head}${s}"`, sanitize(String(obj.label ?? "Volume")));
                await this.inTurn(async () => {
                    if (this.awake()) await this.sendText(`0i${hex4(this.nextSeq())} ${head}${label}"`).catch(() => undefined);
                });
                return undefined;
            }
        }
        return super.setValue(key, value, meta);
    }
}
/** Get replies published as state: name -> [key, boolean]. */
const READBACK: Record<string, [string, boolean]> = {
    "c4.zr.blb": ["backlight", false],
    "c4.zr.st": ["awake_time", false],
    "c4.zr.kbl": ["key_backlight", false],
    "c4.zr.ls": ["light_sensor", true],
    "c4.zr.wom": ["wake_on_motion", true],
};

/**
 * The SR260's text colour (c4.zr.tc) is one RGB332 byte: red bits 7-5, green
 * 4-2, blue 1-0 (256 colours; it also sets the text brightness). Takes the byte
 * (a number, or a decimal string as a text entity sends it), or anything
 * parseColour does ("#rrggbb", "#rgb", a palette name, [r, g, b]) or {r, g, b}.
 * Empty gives undefined; anything else throws.
 */
export function rgb332(value: unknown): number | undefined {
    if (value === undefined || value === null || (typeof value === "string" && !value.trim())) return undefined;
    if (typeof value === "number" || (typeof value === "string" && /^\s*\d+\s*$/.test(value))) {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 0 || n > 255) throw new Error(`text colour byte ${value} is not 0-255`);
        return n;
    }
    const obj = value as {r?: unknown; g?: unknown; b?: unknown};
    const rgb = typeof value === "object" && !Array.isArray(value) ? [obj.r, obj.g, obj.b] : value;
    if (Array.isArray(rgb) && rgb.some((c) => c === undefined || c === null || !Number.isFinite(Number(c)))) {
        throw new Error(`text colour ${JSON.stringify(value)} needs numeric r, g and b`);
    }
    const [r, g, b] = parseColour(rgb);
    return (r & 0xe0) | ((g & 0xe0) >> 3) | (b >> 6);
}

/** The RGB332 byte as the "#rrggbb" it shows, each component scaled to 0-255. */
export function rgb332Hex(byte: number): string {
    const part = (v: number, max: number) => hex2(Math.round((v * 255) / max));
    return `#${part((byte >> 5) & 7, 7)}${part((byte >> 2) & 7, 7)}${part(byte & 3, 3)}`;
}
