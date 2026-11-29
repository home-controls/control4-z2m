# control4-z2m

Control4 Zigbee devices on **stock Zigbee2MQTT** — a port of
control4-zha-quirks, a ZHA quirks package for the same devices, that behaves the
same way: same devices, same buttons and gestures, same LED engine, same
remote LCD menus, same settings.

This repository is the Zigbee side only. What the devices *do* in Home Assistant
(the blueprints, the packages and the Control4 Studio editor) lives in
[control4-studio](https://github.com/home-controls/control4-studio). See Home Assistant, below.

It is two files dropped into the Zigbee2MQTT data directory — no fork, no
custom Docker image, so it works with the Home Assistant add-on:

| File | What it does |
|---|---|
| `dist/external_extensions/control4.mjs` | The runtime: receives the Control4 profiles (0xC25C / 0xC25D / 0xC25E) straight from the Ember stack, answers check-ins with the controller identity, learns each device's model, link health, LED engine, remote LCD, Z2IO, bridge requests. |
| `dist/external_converters/control4.mjs` | The device definitions: exposes, actions and `/set` keys for every model. Each converter hands the request to the extension. |

**The documentation is in the [wiki](https://github.com/home-controls/control4-z2m/wiki)**: installing, pairing,
every supported device, the MQTT API, the instance status, several coordinators, moving from ZHA, testing a device,
and the research and plans behind it.

## Requirements

- **Zigbee2MQTT 2.x** (tested in-process against 2.14.2).
- **An Ember coordinator** (Silicon Labs EFR32: SkyConnect / ZBT-1, Sonoff
  ZBDongle-E, …) with `serial.adapter: ember`. Control4 devices speak on
  their own profiles; the extension reads and writes those through the Ember
  stack. Older EmberZNet firmware (before 7.4, e.g. EM35x NCPs on EZSP 8)
  works through the legacy `serial.adapter: ezsp` driver. zstack (TI),
  deCONZ and zigate are **not** supported — the extension logs an error and
  stays passive there.

## Install

Each instance's `configuration.yaml` needs

```yaml
serial:
  adapter: ember
advanced:
  enable_external_js: true
```

(a fresh install of Zigbee2MQTT 2.11 or later writes `enable_external_js` off; restart Zigbee2MQTT after changing
either). Then install a [release](https://github.com/home-controls/control4-z2m/releases) one of two ways:

- **With [Control4 Studio](https://github.com/home-controls/control4-studio)**, the Home Assistant add-on: its
  **Zigbee2MQTT** tab installs and updates every instance on the broker from one page, without restarting
  Zigbee2MQTT, checking the files and each instance's build, and putting the old files back if an instance doesn't
  come up on the new one.
- **By hand:** unzip `control4-z2m.zip` (always the newest at
  https://github.com/home-controls/control4-z2m/releases/latest/download/control4-z2m.zip) into the Zigbee2MQTT
  data directory, the folder holding `configuration.yaml` (`/config/zigbee2mqtt` in the Home Assistant add-on), so
  that it holds `external_extensions/control4.mjs` and `external_converters/control4.mjs`. Restart Zigbee2MQTT.

The wiki's [Install](https://github.com/home-controls/control4-z2m/wiki/Install) page has the details of both,
checksums, updating, pushing a build that isn't a release, and what a hot-load skips. Then
[pair](https://github.com/home-controls/control4-z2m/wiki/Pairing) each device: 13-4-13 taps to reset it, then
4 taps on top.

## Supported devices

Dimmers (C4-DIM1-Z, C4-APD120, C4-FPD120, LOZ-5D1-W), switches (C4-SW120277, C4-FS1-Z, C4-V-ROSW120), the
C4-4SF120 fan speed controller, the LOZ-5S1-W outlet, keypads (C4-KC120277, KPZ-3B1 / C4-KP3-Z, KPZ-6B1 / C4-KP6-Z,
C4-KP2-Z), keypad dimmers (C4-KD120, C4-KD277, C4-KD240), the C4-Z2IO-ZP I/O module and the C4-SR250 / C4-SR260
remotes. Some run on code written from notes, with no unit to try it on yet: the wiki's
[Supported devices](https://github.com/home-controls/control4-z2m/wiki/Supported-devices) page says which, and what
each model exposes. A model not listed still pairs, as a generic **C4-Zigbee** device that logs what it sends;
[Testing a device](https://github.com/home-controls/control4-z2m/wiki/Testing-a-device) says how to help add it.

## Home Assistant

Install this first. It gives each device a **Control4 events** entity in Home Assistant, which the blueprints listen
to. Then take the blueprints and packages from control4-studio: its
[docs/blueprints.md](https://github.com/home-controls/control4-studio/blob/main/docs/blueprints.md) explains each one
and how to install it, with or without the Studio add-on. What the blueprints can rely on is written down in
`contract/home-assistant.json`; the wiki's [Home Assistant](https://github.com/home-controls/control4-z2m/wiki/Home-Assistant)
page explains it.

**Upgrading from 0.4.1 or earlier?** The blueprints and packages used to be in
this repository. They are the same files in control4-studio. Automations you
already made keep working, and you don't need to move or rename anything in
Home Assistant.

## Questions, bugs and contributing

Questions, setups to share and ideas go in [GitHub Discussions](https://github.com/home-controls/control4-z2m/discussions);
bugs, device reports and planned work in [issues](https://github.com/home-controls/control4-z2m/issues).

Contributions come as pull requests from a fork. [CONTRIBUTING.md](CONTRIBUTING.md) has the workflow, the tools,
releases, the wiki, and the privacy check: install its pre-push hook once per clone
(`git config core.hooksPath tools/hooks`), and keep people's names, room names, hostnames and addresses out of files,
commits, issues, PRs and the wiki. The repo is public, history included. Code style:
[docs/CODE_STYLE.md](docs/CODE_STYLE.md); the words used here: [GLOSSARY.md](GLOSSARY.md); decisions: `docs/adr/`.

## Code of conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## License

Apache License 2.0: see `LICENSE` and `NOTICE`.

Control4 is a trademark of its respective owner. This project is not affiliated
with or endorsed by Control4.
