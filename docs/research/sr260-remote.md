# The C4-SR260 remote on the wire

What a C4-SR260 (firmware 2.2.50) sends and expects, as seen with an 802.15.4 sniffer on the network's channel
and the extension's own logs, and what the extension does about each part. Frame text below is the Control4
text protocol on profile 0xC25C (`0s` set, `0g` get, `0i` interrupt, `0t` the device's own report, `0r` a
reply); `<seq>` is the frame's sequence number. The SR250 behaves the same where it has the feature; the text
colour and pop-up messages are the SR260's.

How it was captured: an ESP32-C6 sniffer on the network channel, its pcap decrypted with the network key, and
each frame counted once (a relayed frame is heard once per hop: deduplicate on NWK source, destination and
sequence). Profile 0xC25C carries the text frames; 0xC25D carries the check-ins and the identity exchange.

## Commissioning

A remote that joins sits at "waiting for network" until it is commissioned. The extension
(`src/devices/remote.ts`, `bootstrap`) does it four times, about 8 s apart:

1. the identity report on 0xC25D (the coordinator's IEEE and the controller attributes);
2. `0s<seq> c4.zr.tm <hh> <mm> <ss> <dow>`, the clock (local time, day of week);
3. `0s<seq> c4.zr.loc 00 0f "en_US"`, the locale;
4. `0s<seq> c4.ln.ri "<room>" "<source>"`, the two rows;
5. on an SR260 with a text colour saved, `0s<seq> c4.zr.tc <byte>`.

The first time, it also binds endpoints 197 and 1 to the coordinator for cluster 1. Each set is answered with
`0r<seq> 000`.

## Wake

Picking the remote up wakes it. It sends its 0xC25D check-in, then `0t<seq> sa c4.zr.mot`, which the
extension publishes as the `motion_wake` action and answers with the wake refresh: the clock (`c4.zr.tm`),
the rows (`c4.ln.ri`) and, on an SR260, the text colour (`c4.zr.tc`). A wake refresh runs at most once every
5 s. On a wake or a key press, at most every 30 minutes, the extension also asks the battery level (`0g<seq> c4.zr.bl`, answered `0r<seq> 000 c4.zr.bl <hex>`).

A typical wake, with its acknowledgements, is about eight frames:

```
remote  0t.. sa c4.zr.mot
coord   0s.. c4.zr.tm 0d 01 04 05        remote  0r.. 000
coord   0s.. c4.ln.ri "<room>" ""        remote  0r.. 000
coord   0s.. c4.zr.tc e0                 remote  0r.. 000
```

Today the wake refresh doesn't show an open menu again; pull request #4 adds that.

### The controller read after each wake

About a second to half a minute after each wake the remote reads two attributes from the coordinator on 0xC25D
(cluster 1, endpoint 2): `0x000C` and `0x0001`. On the DIM1-Z those are the Zigbee channel and a writable timer,
and the SR260's own status report carries them too (`0x000C` = 25, `0x0001` = 600). Over six wakes the read came
34, 10, 8.4, 0.1, 3.8 and 25.5 s after `c4.zr.mot`, and once more after pairing with no wake before it. It is not a
sign that the remote re-joined or lost its screen: anything that treats it as "the remote needs its screen again"
refreshes the screen a second time on most wakes. That is what review of pull request #4 found; a fix treats such
a read within about a minute of a wake as part of that wake.

The identity itself (attributes 8, 9 and 0x0a) the remote reads from routers around it (keypads, even Hue bulbs),
never from the coordinator, in two days of captures (2026-11-27 and 28).

Up to 0.4.1 the extension answered the coordinator read with the identity, whatever was asked. Zigbee2MQTT's own
SR260 support says that makes it re-join over and over. Since 0.4.2 (#55) the extension answers attributes 8-10
with the identity and anything else as unsupported (`0x86`), as Zigbee2MQTT does. That answer is right, but it
doesn't stop the re-joins (next section).

## Re-joins

The remote re-joins the network about once every ten wakes. Measured with the sniffer on 2026-11-27 and 28 (local
time, UTC-7): 37.6 hours with the identity answer, then 10.2 hours with the unsupported answer from 13:36 on the
28th, when the build with #55 started. A day with the new answer is still to come; 10 hours already settle whether
the re-joins stop.

**The answer to the read makes no difference.** Over the same hours of the day, 13:36 to 23:45:

| | Answer to `0x000C` / `0x0001` | Wakes | Re-joins (device announces) | Per 10 wakes |
|---|---|---|---|---|
| 2026-11-27 | the identity (status `0x00` for `0x0008`) | 129 | 13 | 1.0 |
| 2026-11-28 | unsupported (`0x86` for each) | 32 | 3 | 0.9 |

Over all 37.6 hours before, it was 19 re-joins in 203 wakes (0.9 per 10). There were fewer re-joins on the 28th
because there were fewer wakes. Whether the new answer changes the rate a little would take more days to see; it
doesn't stop them.

**Each re-join is the remote's own choice, not a recovery from a failure.** The 20 rejoin requests in the two days
all look the same:

```
remote  wake, the wake refresh, the read of 0x000C / 0x0001   every frame delivered and MAC-acknowledged
        about 6-12 s of nothing
remote  beacon request (active scan)                           about a dozen routers answer within 40 ms
remote  NWK rejoin request to one of them                      answered at once
remote  device announce, then reads 0x0008-0x000A from its new parent
```

Its MAC sequence numbers run straight from its last acknowledged frame to the beacon request (156 after 155, 158
after 157, 171 after 170 in three cases checked), so no transmission failed in between.

- **It isn't the parent forgetting it during a long sleep:** wakes that ended in a re-join came after a median
  1.8 minutes of silence, wakes that didn't after 1.2 minutes; of the 13 wakes after more than 15 minutes of
  silence, one ended in a re-join.
- **It comes while the remote is awake:** 19 of the 20 rejoin requests came 6-12 s after the remote's previous
  frame (about 9 s in the three cases checked), and 16 within 90 s of a wake. A read of `0x000C` / `0x0001` comes
  with every wake, which is why a re-join usually follows one: 17 of the 22 device announces came within 25 s of a
  read.
- **It often changes parent:** six different routers in two days, a keypad and a light among them, and sometimes
  the same parent again.

**The 55 % "lost" figure isn't the link.** The sniffer add-on's health sensor counts frames sent *to* the remote
that had to be sent again. That is high whenever the remote sleeps, because frames sent to it then can't be
delivered: 57-76 % before the change and 39-96 % after, sampled when it had been silent for 8-60 minutes, against
17-24 % during an evening of heavy use. Many of those frames were `text_color` sets (94 failed deliveries in the two
days; Text colour, below). The remote's own resends were 1-4 % in most samples, near the mesh's baseline of about
2.5 % (higher only in hours with about 20 frames).

## The rows

`c4.ln.ri "<room>" "<source>"` sets both rows at once: row 1 the room (`room_name`), row 2 the source
(`active_source`). The extension caches both and sends them on commissioning, on every wake and on a `/set`
(one made while the remote sleeps waits for its next wake: Sets while it sleeps, below).
It cuts the room to 24 characters, and each text to what fits in one frame (`fitLcd`). On an SR250 the room
row shows 19 characters. At 20 the 20th letter is cut off, and a 26-character row goes blank (read on an SR250,
2026-10-03). 21-25 were never tried, so where it goes blank is not known, and `ROOM_MAX` (24) is in that range.
The SR260's widths haven't been measured.

## Menus

```
coord   0i.. c4.ln.sl <list> <count> <selected> "\x81<title>"
remote  0i.. c4.ln.gi <list> <offset> <count> <icon>        (asks for a page of items)
coord   0r.. 000 "\x01<item>" "\x01<item>" ...
remote  0t.. sa c4.ln.is <list> 0000 <index>                (picked)
remote  0t.. sa c4.ln.ise <list> 0000 <index>
coord   0i.. c4.ln.le                                       (closes the list)
remote  0t.. sa c4.ln.cn <list> <index>                     (cancelled instead)
```

The extension answers `c4.ln.gi` with as many labels as fit one frame. The SR250's answer also carries the
item count, `0r<seq> 000 <n> <items>` (`SR250_GI_TEMPLATE`); the SR260 takes the items alone. A pick is published as `menu_select`
(with the list, index, item and title); the picked item becomes row 2 (`active_source`), and the rows are
sent again before the list closes. A cancel is `menu_cancel`.

**List 0001 is drawn as a heading**, its first item centred, with no title or count, not as a menu. The
extension's list ids start at 2 and wrap back to 2 after 0xffff.

## Text colour

`0s<seq> c4.zr.tc <byte>` sets the LCD text colour: one RGB332 byte, red in bits 7-5, green in 4-2, blue in
1-0, so 256 colours. **The byte also sets how bright the text is**: about 40 % of a colour (green `#006600`,
amber `#664d00`, white `#666666`) is dim but readable in a dark room. The remote keeps the last colour it was
sent while it sleeps; the extension sends it again with every row push anyway, so a remote that lost it gets
it back on its next wake. A colour set while it sleeps waits for that wake (Sets while it sleeps, below).

In the extension it is the SR260's `text_color` key (`rgb332` and `rgb332Hex` in `src/devices/remote.ts`):
`#rrggbb`, `#rgb`, a palette name, `[r, g, b]`, `{r, g, b}`, or the byte itself as a number or decimal string.
Anything else is refused and the saved colour kept. Empty stops sending it, and the remote keeps the last
colour it had. The state shows the `#rrggbb` the byte gives (`#006600` comes back as `#006d00`), so compare
colours as bytes. control4-studio's `blueprints/c4_sr260_screen.yaml` does, and sends only when the byte changes.

A `text_color` set while the remote is asleep isn't delivered (Zigbee2MQTT logs `delivery failed (status 0xc20)`
after the retries): 94 of them on 2026-11-27 and 28, about every 20 minutes in the evening. The remote gets the
colour on its next wake anyway, from the wake refresh.

## Keys

A key press is `0t<seq> sa c4.zr.bb <key> ...`, then `c4.zr.bh <key>` about every 100 ms while held, then
`c4.zr.be <key>` on release. The extension publishes `<button>_press`, `<button>_hold` and `<button>_release`
(the key names are in `src/core/constants.ts`). The page keys page an open menu.

## Pop-up messages

`0i<seq> c4.ln.dm <icon> "<text>"` shows a pop-up over the rows; the extension's `show_message` key sends it
and closes it again after `seconds`.

## Sets while it sleeps

A remote sleeps between uses and takes nothing while it does. How long it stays reachable, from the sniffer
(2026-11-27 and 28, 13:00 to midnight), counting each set the coordinator sent it as answered when the remote's
`0r` with the same sequence came back:

| Since the remote's last frame to the coordinator | Sets | Answered |
|---|---|---|
| under 5 s | 1095 | 1094 |
| 5-20 s | 16 | 8 |
| over 20 s | 320 | 5 |

Of the 272 sent after more than 5 minutes of silence, 213 were the text colour (`c4.zr.tc`), 31 the clock of a
start-up commissioning (`c4.zr.tm`) and 28 the rows (`c4.ln.ri`).

So `room_name`, `active_source`, `set_room_info` and `text_color` go out at once only when the remote sent
something in the last 20 s (`AWAKE_FOR` in `src/devices/remote.ts`). Otherwise the value is saved and waits:
the next wake's refresh sends the rows and the colour anyway, and a key press sends them too. A colour the
remote doesn't take while awake waits the same way instead of failing the set. Menus and pop-up messages still
go out at once, since one shown minutes later would be wrong, and so does the start-up commissioning, which a
remote that has just joined needs.

## Open

- The SR260's row and menu widths, measured as the SR250's were, and the SR250's own 21-25 range.
- Whether an SR250 wakes on pick-up under this extension: in the ZHA era, picking one up sent no `c4.zr.mot`.
- SR250 `c4.zr` names (every 2-letter one swept, ZHA era, 2026-10): `c4.zr.st` = `0f 0e`, its second byte
  following the backlight setting (14 at full, 0 at lowest; the first byte is unknown); `c4.zr.bt` = `00`
  (unknown); `c4.zr.loc` = `"en_US"`. Unknown `c4.zr` names answer `e00`, unknown `c4.sy` names `n01`. The
  3-letter names were not swept.
- Why the remote re-joins about once in ten wakes. Answering `0x000C` and `0x0001` as unsupported doesn't stop it
  (Re-joins, above). Still to try: answering them with the channel and a timer (600), and what it scans for: the
  sniffer can't see how the remote rates its parent's signal.
- Whether `text_color` (and other sets) should wait for the next wake instead of being sent to a sleeping remote,
  which only fails and adds retries.
