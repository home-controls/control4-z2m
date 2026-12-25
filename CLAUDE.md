## This repo is public

Everything committed here (history included), and every issue, PR and Actions log, is public. Never write people's or rooms' names, house names, home hosts, IP
addresses or email addresses into a file, a commit message, an issue or a PR body. Run
`node tools/privacy-check.mjs` before a commit and `node tools/privacy-check.mjs --text <body>`
before posting; CI runs it on every push and pull request. A fork's pull request gets no secrets, so
there CI skips it: before merging one, run `node tools/privacy-check.mjs --range <base>..<head>`.
Install the pre-push hook once per clone: `git config core.hooksPath tools/hooks`.

The wiki (`https://github.com/home-controls/control4-z2m.wiki.git`) holds the user guides, the testing guide, the
device research and the plans. It is public too, and nothing reviews an edit before it goes live: before pushing to
it, run `node tools/privacy-check.mjs --dir <wiki clone> --range origin/master..HEAD`, and commit as the GitHub
no-reply address. `.github/workflows/wiki.yml` checks it again after every edit. See CONTRIBUTING.md, "The wiki".

Pull requests are source-only: they don't commit `dist/` (`git checkout origin/main -- dist` after a
build). Only a release pull request raises `package.json`'s version and commits `dist/` as a fresh build
(`tools/release-check.mjs`, ADR 0008); its merge publishes `v<version>`, a candidate such as `0.4.2-rc.1`
as a pre-release first. See CONTRIBUTING.md.

Issue numbers up to #118 in older docs and commits refer to the archived tracker, not this repo's.

## What lives here, and what doesn't

This repo is the Zigbee side only: the Zigbee2MQTT extension and converter. The Home Assistant blueprints,
packages and the Control4 Studio add-on live in `home-controls/control4-studio`. They are checked against
`contract/home-assistant.json`, which `test/ha-contract.test.ts` writes from the source: never edit it by hand.
A change that alters it is a change to what Home Assistant sees: rewrite it with
`npx vitest run -u test/ha-contract.test.ts` and say in the pull request what changed for the blueprints.
A change that also needs a blueprint gets a control4-studio pull request alongside; they merge in either order
(control4-studio's contract-follow workflow re-pins its copy afterwards).

## Agent skills

### Issue tracker

Issues live in GitHub Issues on `home-controls/control4-z2m`, driven through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The seven default triage labels, plus `wayfinder:map|task|research|prototype|grilling` for planned work. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` at the root, ADRs in `docs/adr/`. See `docs/agents/domain.md`.

### Maintainer loop

A nightly run triages, reviews, merges, fixes and audits; a night that merges `src/` changes cuts a release candidate
with them, and Friday's run promotes the newest one to the week's release. Releases ship only once the maintainer
approves them. Its rules and its Never list are in `docs/agents/maintainer-loop.md`.

### External peers

`claude` mode: the external seat is the claude CLI on claude-opus-5-5 at high effort. See `docs/agents/cross-model.json`.
