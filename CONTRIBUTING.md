# Contributing

control4-z2m is developed in this repo: code, issues, pull requests and releases. Everything in it is
public: the history, every issue and PR, and the Actions logs.

## Keep personal details out

Never put people's names, room names that identify a household, house names, home hostnames, IP
addresses or email addresses into a file, a commit message, an issue, a PR or a log you attach. Use the
device's model and a neutral name ("a DIM1-Z", "the kitchen keypad") instead.

`tools/privacy-check.mjs` enforces the list the maintainer keeps:
- CI runs it on every push and pull request. A pull request from a fork gets no secrets, so there it is
  skipped, and it runs again on `main` after the merge. Before merging a fork's PR, the maintainer runs
  it on the PR's range: `node tools/privacy-check.mjs --range <base>..<head>`.
- `tools/hooks/pre-push` runs it before a push. Install it once per clone with
  `git config core.hooksPath tools/hooks`. Without the pattern list it says so and lets the push through.
- Check an issue or PR body before posting it: `node tools/privacy-check.mjs --text body.md`.
- The wiki is checked after every edit (The wiki, below).

It reports where a hit is and which pattern matched, never the text.

## Questions

Ask in [GitHub Discussions](https://github.com/home-controls/control4-z2m/discussions): how to set
something up, a setup to share, an idea not yet ready to be an issue. Issues are for bugs, device reports
and planned work.

## Reporting a device

Follow the wiki's [Testing a device](https://github.com/home-controls/control4-z2m/wiki/Testing-a-device): what to
do with each device, and what to put in the issue.

## Making a change

Fork the repo, push a branch to your fork, and open a pull request against `main`. For anything bigger
than a fix, open an issue first so the approach can be agreed.

```
npm install
npm run check        # lint + typecheck + unit tests + build
npm run format       # fix formatting and import order (Biome)
npm run test:z2m     # the built files inside a real Zigbee2MQTT (clones it to the temp dir)
npm run canary -- dev   # our checks against the herdsman that Zigbee2MQTT dev pins (or `release`)
```

- **Pull requests are source-only.** `dist/` is committed, but it is the last release's build: a change
  to `src/` leaves `dist/` and the version alone. `npm run check` rebuilds `dist/` (the tests load the
  bundles), so drop it before committing: `git checkout origin/main -- dist`. CI builds and tests the
  bundle fresh, and fails a pull request that changes `dist/` without being a release.
- **Releases are pull requests of their own** (Releases, below), so several changes ship together and a
  release candidate is tested before the release (ADR 0008).
- **Tests:** vitest, in `test/`. `test/rig.ts` drives a whole runtime with a fake radio. Tools, below, lists
  the scripts in `tools/`.
- **The Home Assistant contract:** `contract/home-assistant.json` lists what the blueprints and packages in
  [control4-studio](https://github.com/home-controls/control4-studio) can rely on: models, event types, `/set`
  keys, real events. `test/ha-contract.test.ts` writes it, so never edit it by hand.
  - If your change alters it, CI fails until you run `npx vitest run -u test/ha-contract.test.ts` and commit
    the new file.
  - Say in the pull request what changed for the blueprints. If a blueprint needs the change, open its
    control4-studio pull request at the same time; the two can merge in either order, and control4-studio's
    contract-follow workflow moves its pin to this repository's `main` or release afterwards.
  - Bug reports about what a blueprint or package does go to control4-studio; reports about what a device sends
    come here.
- **Code style:** [docs/CODE_STYLE.md](docs/CODE_STYLE.md): formatting and lint rules (Biome, `biome.json`;
  Ruff, `ruff.toml`; `.editorconfig`), names, CI, and for this repo TypeScript, where code goes, comments, tests,
  commits. CI fails on anything `npm run lint` reports.
- **Words:** use the terms in [GLOSSARY.md](GLOSSARY.md). A decision that would surprise a reader gets an
  ADR in `docs/adr/`.
- **Docs:** what a user reads (installing, pairing, the devices, the MQTT API), what a device does on the wire, and
  plans live in the [wiki](https://github.com/home-controls/control4-z2m/wiki) (The wiki, below). What changes with
  the code stays here: `README.md`, this file, `GLOSSARY.md`, the ADRs and `docs/CODE_STYLE.md`. Page and file names
  name the subject, not a date.

A pull request says what changed and why, names the issue it closes, and says how it was checked
(tests, and on hardware if it touches a device). CI (`.github/workflows/ci.yml`) must pass: `node` (lint,
typecheck, build, tests, and `dist/` left alone or released as a fresh build) and `repo` (Ruff, the zizmor workflow
audit, and the privacy check). Pushes and pull requests from this repo run on the project's self-hosted runner; a
fork's pull request runs on GitHub's hosted runners, so its code never runs on project hardware; so do Dependabot's
dependency updates (`.github/dependabot.yml`), which leave zigbee-herdsman and its converters pinned. Releases
(`.github/workflows/release.yml`) run CI and publish on GitHub's hosted runners.

## Tools

Building and testing needs Node.js 20 or later (CI uses 24).

```
npm run check        # lint + typecheck + build + unit tests
npm run lint         # the code convention (Biome; docs/CODE_STYLE.md)
npm run format       # fix formatting and import order
npm run build        # bundle src/ into dist/
npm test             # unit tests (vitest)
npm run typecheck    # tsc --noEmit
npm run test:z2m     # the built files inside a real Zigbee2MQTT 2.14.2 (clones it to the temp dir)
npm run canary -- dev   # the checks against the herdsman Zigbee2MQTT dev pins (or `release`)
```

| Tool | |
|---|---|
| `tools/build.mjs` | esbuild bundles into `dist/` (zigbee-herdsman stays external) |
| `tools/release.mjs rc [patch\|minor\|major] \| final` | cut a release pull request: the next release candidate, or promote the tested one (`npm run release -- …`, Releases, below) |
| `tools/build-id.mjs [<dir>]` | the build an instance running `dist/`'s two files (or `<dir>`'s) reports in its status |
| `tools/deploy.mjs [--dry-run]` | push `dist/` to every instance on a site without a restart, **by hand only**, through its Home Assistant (`HA_URL=… HA_TOKEN_FILE=…`): finds the instances from their retained `bridge/info` and file lists, first checks that Home Assistant carries both files unchanged, then saves the converter and the extension on each one in turn, proves the push by the build in its status, sends `republish`, and rolls back and stops when a push isn't proven (the wiki's [Install](https://github.com/home-controls/control4-z2m/wiki/Install#a-build-that-isnt-a-release)) |
| `tools/z2m-harness.mjs [ref]` | runs `test/z2m-harness/control4.test.ts` inside a Zigbee2MQTT checkout with its own mocks: loading, HA discovery for every family, `/set`, model learning, events, bridge requests |
| `tools/herdsman-canary.mjs dev\|release` | the herdsman drift canary: installs the zigbee-herdsman and converters that Zigbee2MQTT `dev` or its newest release pins (not saved), runs typecheck, the unit tests and the harness at that ref, then puts the repo's pins back. Nightly in `.github/workflows/herdsman-canary.yml`, where a red opens one issue here per target and pin set and a green closes it |
| `tools/privacy-check.mjs [--dir d] [--range a..b] [--text f]` | keeps personal details (names, rooms, hostnames, addresses) out of the repo and the wiki: checks the tracked files (of this repo, or of the checkout `--dir` names), and a range's commit messages, or one issue or PR body, against a pattern list the maintainer keeps, the `PRIVATE_PATTERNS` secret in CI or `~/.config/control4-z2m/private-patterns.txt` locally; it reports where and which pattern, never the text. Keep personal details out, above |
| `tools/import-zha.mjs` | the settings importer (the wiki's [Moving from ZHA](https://github.com/home-controls/control4-z2m/wiki/Moving-from-ZHA)) |
| `tools/move-c4-settings.mjs` | move devices' saved settings between instances, with both stopped: only for a device whose old instance is down (otherwise the handoff does it) |

Source layout: `src/core` (protocol, transport, link health, fast taps, LEDs, animation engine, store, runtime),
`src/devices` (one class per family), `src/z2m` (definitions, extension, converter entry points).

## The wiki

The [wiki](https://github.com/home-controls/control4-z2m/wiki) holds the user guides (Install, Pairing, Supported
devices, MQTT API, …), the testing guide, the research on each device and the plans. It is a git repository of its
own, `https://github.com/home-controls/control4-z2m.wiki.git`, one Markdown file per page. Only people with push
access to this repo can edit it, and nothing reviews an edit before it is public, so:

- **Keep personal details out**, as everywhere here. `.github/workflows/wiki.yml` runs the privacy check on the
  wiki's pages and its commits after every edit, daily and by hand, but by then the edit is public. Before you
  push from a clone, run it yourself from this repo:
  `node tools/privacy-check.mjs --dir ../control4-z2m.wiki --range origin/master..HEAD`
  (`--range ..HEAD` checks every commit). Set the clone's commit identity to your GitHub no-reply address.
- **Behaviour changes:** a pull request that changes what a page says names the page, and its author edits the page
  once the pull request merges, saying from which release it applies while that release isn't out yet.
- **Page names** are the file names with hyphens for spaces (`Supported-devices.md` is "Supported devices"). A
  hyphen that must show, as in `DIM1-Z`, is written `‐` (U+2010) in the file name, which is what GitHub does for a
  page made on the web. Link a page as `[Supported devices](Supported-devices)`, and a page here as a full
  `https://github.com/home-controls/control4-z2m/blob/main/…` URL.

## Releases

Source-only pull requests gather on `main`; a release is a pull request of its own that raises
`package.json`'s version and commits `dist/` as a fresh build, nothing else. `tools/release.mjs` cuts one:

```
npm run release -- rc          # 0.4.1 -> 0.4.2-rc.1, or rc.1 -> rc.2 (add minor / major for those releases, from a candidate too)
npm run release -- final       # promote the tested candidate: 0.4.2-rc.2 -> 0.4.2
```

It branches `release/<version>` from `origin/main`, raises the version, builds, runs `npm run check`,
commits, and prints the push and `gh pr create` commands. Patch for fixes, minor for features, major for a
breaking change to the `/set` keys, topics or the Home Assistant contract.

1. **Release candidate.** Its merge publishes a GitHub pre-release, which the latest-release link below
   skips. Install it on real Zigbee2MQTT instances and test it: Control4 Studio's Zigbee2MQTT tab offers
   release candidates, or copy the files by hand (the wiki's
   [Install](https://github.com/home-controls/control4-z2m/wiki/Install#by-hand)). A fix found there is a source-only pull
   request, then the next candidate.
2. **Release**, every week, from the newest candidate, however new it is. Only from its own candidate, and only
   while `src/` is unchanged since that candidate was published, so a release ships exactly the candidate's code; CI
   refuses anything else (`tools/release-check.mjs`). Its notes list every change since the last full release, as the candidate's do.

A merge to `main` that raises the version publishes it (`.github/workflows/release.yml`) once CI passes and the
maintainer approves the deployment: a release candidate waits in the `release-candidate` environment, a release in
`production`, so nothing ships, whoever merged it, until the maintainer says so. Publishing is then:
tag `v<version>`, titled "control4-z2m <version>", with `control4-z2m.zip`, both `.mjs` files and
`SHA256SUMS`. The notes give the build id, a hash of the two files that the extension reports in its status
next to the version (`tools/build-id.mjs`), and list the commits since the last release. Releases before 0.2.0 were named `build-<id>` only. The newest is always at
`https://github.com/home-controls/control4-z2m/releases/latest/download/control4-z2m.zip`.

## Issues

A nightly maintainer loop triages issues, reviews and merges source-only pull requests, fixes issues labelled
`ready-for-agent`, audits the code and cuts the releases: a night that merges `src/` changes cuts a release candidate with them, and
Friday's run promotes the newest one. Its rules, and what it may never do, are in `docs/agents/maintainer-loop.md`, and it logs each run on the issue labelled `maintainer-log`.

- Labels: `bug`, `enhancement`, `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`,
  `wontfix`, and `wayfinder:map` / `wayfinder:task` / `wayfinder:research` for planned work.
- #6 is the map of what is left to make every model complete; its children list their evidence, and
  whether they need someone at a device.
- The herdsman drift canary (`.github/workflows/herdsman-canary.yml`, nightly) opens an issue when our
  checks fail against the herdsman a coming Zigbee2MQTT pins, and closes it when they pass again.
- Issue numbers up to #118 in older docs and commit messages refer to an archived tracker, not this
  repo's.

## Code of conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
