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

It reports where a hit is and which pattern matched, never the text.

## Questions

Ask in [GitHub Discussions](https://github.com/home-controls/control4-z2m/discussions): how to set
something up, a setup to share, an idea not yet ready to be an issue. Issues are for bugs, device reports
and planned work.

## Reporting a device

Follow [docs/TESTING.md](docs/TESTING.md): what to do with each device, and what to put in the issue.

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
- **Tests:** vitest, in `test/`. `test/rig.ts` drives a whole runtime with a fake radio. The README's
  Development section lists the tools.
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
- **Docs:** what a device does on the wire goes in `docs/research/`, plans in `docs/plans/`, how to set
  something up in `docs/guides/`. File names name the subject, not a date.

A pull request says what changed and why, names the issue it closes, and says how it was checked
(tests, and on hardware if it touches a device). CI (`.github/workflows/ci.yml`) must pass: `node` (lint,
typecheck, build, tests, and `dist/` left alone or released as a fresh build) and `repo` (Ruff, the zizmor workflow
audit, and the privacy check). Pushes and pull requests from this repo run on the project's self-hosted runner; a
fork's pull request runs on GitHub's hosted runners, so its code never runs on project hardware; so do Dependabot's
dependency updates (`.github/dependabot.yml`), which leave zigbee-herdsman and its converters pinned. Releases
(`.github/workflows/release.yml`) run CI and publish on GitHub's hosted runners.

## Releases

Source-only pull requests gather on `main`; a release is a pull request of its own that raises
`package.json`'s version and commits `dist/` as a fresh build, nothing else. `tools/release.mjs` cuts one:

```
npm run release -- rc          # 0.4.1 -> 0.4.2-rc.1, or rc.1 -> rc.2 (add minor / major for those releases)
npm run release -- final       # promote the tested candidate: 0.4.2-rc.2 -> 0.4.2
```

It branches `release/<version>` from `origin/main`, raises the version, builds, runs `npm run check`,
commits, and prints the push and `gh pr create` commands. Patch for fixes, minor for features, major for a
breaking change to the `/set` keys, topics or the Home Assistant contract.

1. **Release candidate.** Its merge publishes a GitHub pre-release, which the latest-release link below
   skips. Install it on real Zigbee2MQTT instances and test it: Control4 Studio's Zigbee2MQTT tab offers
   release candidates, or copy the files by hand (README, Install). A fix found there is a source-only pull
   request, then the next candidate.
2. **Release.** Only from its own candidate, and only while `src/` is unchanged since that candidate was
   published, so a release ships exactly the code that was tested; CI refuses anything else
   (`tools/release-check.mjs`). Its notes list every change since the last full release, as the candidate's do.

A merge to `main` that raises the version publishes it (`.github/workflows/release.yml`, after CI passes):
tag `v<version>`, titled "control4-z2m <version>", with `control4-z2m.zip`, both `.mjs` files and
`SHA256SUMS`. The notes give the build id, a hash of the two files that the extension reports in its status
next to the version (`tools/build-id.mjs`), and list the commits since the last release. Releases before 0.2.0 were named `build-<id>` only. The newest is always at
`https://github.com/home-controls/control4-z2m/releases/latest/download/control4-z2m.zip`.

## Issues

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
