<!-- The sections down to "This repository" are the same in every Home Controls repository (control4-studio,
control4-z2m, home-controls-ui, stick-bridge, zigbee-sniffer, zigbee-studio): change them in all six together. -->

# Code style

How code is written and checked here. CI enforces everything a tool can check; the rest is for review.

## Formatting and lint

The configuration files are the source of truth, and they are the same in every Home Controls repository except for
the list of files each one covers:

| Files | Tool | Config | Check | Fix |
| --- | --- | --- | --- | --- |
| TypeScript, JavaScript, CSS, JSON | [Biome](https://biomejs.dev) | `biome.json` | `npm run lint` | `npm run format` |
| Python | [Ruff](https://docs.astral.sh/ruff/) | `ruff.toml` | `ruff check . && ruff format --check .` | `ruff check --fix . && ruff format .` |
| everything else | your editor | `.editorconfig` | review | |

- 4-space indent (2 for JSON, YAML and Markdown), lines up to 160 characters, LF line endings, a final newline.
- TypeScript and JavaScript: double quotes, semicolons, trailing commas, no spaces inside braces
  (`import {a, b} from "./x";`), arrow functions keep their parentheses (`(x) => x`), `import type` for types, `const`
  unless reassigned. Biome sorts imports: Node built-ins, then packages, then relative imports.
- Biome's recommended rules, with two deliberate exceptions everywhere: hex object keys stay hex (`0x0a: 3`, protocol
  tables read like the wire) and `String.raw` stays where it was written. Tests may export helpers other tests use, and
  may name a property `then` (a test language can have one).
- Python: Ruff's formatter (double quotes), and the rule sets `ruff.toml` lists: pycodestyle, Pyflakes, import order,
  pep8-naming, pyupgrade, bugbear, simplify, comprehensions, Ruff's own, Pylint's errors and async pitfalls. Target
  Python 3.12.
- A suppression names its rule and says why, and is used only where the rule is wrong for that line:
  `// biome-ignore lint/suspicious/noExplicitAny: compiled herdsman`, `# noqa: N802 - aiohttp's handler name`.
  `// biome-ignore format: <why>` keeps a table in rows.
- Generated and copied files are not linted: build output that is committed, and `web/src/kit/` (the Home Controls UI
  kit, copied in by its sync tool and checked by its own `check.mjs`). Change the source, then rebuild or resync.

Run the Python tools at the version CI pins (`.github/ci/requirements.txt`): `uvx ruff@<version> check .`, or install
them into a virtual environment as that file's header says.

## Names

- TypeScript and JavaScript: `camelCase` for functions and variables, `PascalCase` for classes, types and components,
  `UPPER_SNAKE_CASE` for module constants. File names are `kebab-case` (`outlet-dimmer.ts`); a file whose one main
  export is a component or class takes its name instead (`DevicePage.tsx`), and a file with several exports stays
  kebab-case. Biome checks that every name is one or the other.
- Python: `snake_case` for functions, variables and modules, `PascalCase` for classes, `UPPER_SNAKE_CASE` for module
  constants; Ruff checks this. Scripts in `tools/` are `snake_case.py`; Node scripts there are `kebab-case.mjs`.
- Protocol values are written as on the wire: hex for codes and ids (`0xc25c`), names as the protocol spells them
  (with a suppression where that breaks a naming rule).
- npm scripts have the same names everywhere: `lint`, `format`, `typecheck`, `test`, `build`, and `check`, which runs
  them all in CI's order.

## CI

Every repository has the same two workflows, `.github/workflows/ci.yml` (`CI`) and `.github/workflows/release.yml`
(`Release`), written the same way:

- CI runs on every pull request and every push to main; the release workflow calls it before it publishes anything.
- Every action is pinned to a commit with its version in a comment; checkouts don't keep credentials
  (`persist-credentials: false`); the workflow has no permissions and each job asks for only what it needs; a value
  from the event reaches a script through `env:`, never `${{ }}` inside `run:`. zizmor audits all of this.
- Installs use the lockfile and run no install scripts (`npm ci --ignore-scripts`, `pip install --require-hashes`).
- A newer push to a pull request cancels its running check; a push to main or a release's run is never cancelled.
- Jobs run on the organisation's self-hosted runners (label `self-hosted`), except those that need Docker or a
  container (add-on lint, images, firmware). Pull requests from forks and from Dependabot always run on GitHub's hosted
  runners, and so does every release.

The jobs, and the names they report as checks (the names the `main` ruleset requires). A repository has the jobs that
apply to it, in this order:

| Job | Check name | What it checks |
| --- | --- | --- |
| `node` | `Node: lint, types, tests, build` | a Node project at the root: Biome, `tsc`, the tests, the build |
| `web` | `Web page: lint, types, tests, build` | a web page in its own folder (`web/`): the same |
| `python` | `Python: tests` | pytest, with the locked libraries |
| `host-tests` | `C: host tests (ASan + UBSan)` | firmware logic compiled for the host, with sanitizers |
| `firmware` | `Firmware` or `Firmware (<variant>)` | the ESP-IDF build in its pinned container |
| `addon` | `Add-on: lint, base images` | Home Assistant's add-on linter; `base-images.yaml` pins `build.yaml`'s bases by digest |
| `image` | `Image (<arch>)` | the add-on image builds for each architecture and runs |
| `repo` | `Repository: version, lint, workflows, privacy` | the version files agree and the changelog has the version; Ruff; zizmor; the privacy check |

A check name lists only the steps that job has (a page without tests is `Web page: lint, types, build`). When the build
output is committed, the `node` or `web` job ends by checking that the build left the checkout unchanged.

The privacy check (`tools/privacy-check.mjs`) reads its patterns from the `PRIVATE_PATTERNS` secret, or locally from
the file its header names. Pull requests from forks and Dependabot get no secrets, so only there may it skip; it runs
again on the push to main.

Dependabot (`.github/dependabot.yml`) opens weekly, grouped updates for the workflows' actions and Python tools
(`ci: ...`) and for the npm packages (`deps: ...`).

## Commits and pull requests

- One logical change per commit. The subject is one line saying what changed, optionally after an area or a type:
  `SR260: text colour (c4.zr.tc)`, `fix(blueprints): ...`, `ci: ...`, `deps: ...`. The body says why, and what was
  checked.
- A pull request passes CI. A change in behaviour comes with a test that fails without it.
- Nothing personal anywhere: no names of people, rooms or houses, no hostnames, IP addresses or email addresses, in
  code, tests, fixtures, commit messages or PR text.

## This repository

One Node project at the repository root: a Zigbee2MQTT external extension and external converter written in
TypeScript, bundled into `dist/`. The Home Assistant blueprints and packages live in control4-studio, checked against
`contract/home-assistant.json`. There is no Python code and no web page.

### CI

Two jobs in `.github/workflows/ci.yml`, on every pull request and every push to `main`:

- `node` (`Node: lint, types, build, tests`): `npm run lint`, `npm run typecheck`, `npm run build`, then `npm test`.
  The build runs before the tests, because the tests load the bundles as Zigbee2MQTT does: a source-only change is
  tested in a fresh build, not in the last release's `dist/`. It ends with `tools/release-check.mjs`: a pull request
  leaves `dist/` and the version alone, or is a release (ADR 0008).
- `repo` (`Repository: lint, workflows, privacy`): Ruff (nothing to check yet), zizmor, and the privacy check on the
  tracked files and the new commits. There are no version files besides `package.json`, so there is no version step.

Pushes and pull requests from this repository run on the project's self-hosted runner; forks and Dependabot run on
GitHub's hosted runners.

`.github/workflows/release.yml` runs on every push to `main` (and by hand): it runs CI on GitHub's hosted runners, then,
if `package.json`'s version has no GitHub release yet, publishes `v<version>` from the committed `dist/`
(CONTRIBUTING.md, "Releases"). `.github/workflows/herdsman-canary.yml` runs nightly: our checks against the
zigbee-herdsman that Zigbee2MQTT `dev` and its newest release pin, opening an issue when they fail.
`.github/workflows/wiki.yml` (`Wiki: privacy`) runs the privacy check on the wiki, which no pull request reviews: after
every wiki edit, daily, and by hand, on GitHub's hosted runners.

### Generated and committed files

- `dist/` is committed, but it is the last release's build: only a release pull request changes it. `npm run build`
  (and `npm run check`) rewrites it, so drop it before committing a source change: `git checkout origin/main -- dist`.
  Biome doesn't check it.
- `contract/home-assistant.json` is written by `test/ha-contract.test.ts` (`npx vitest run -u test/ha-contract.test.ts`);
  never edit it by hand.
- `test/fixtures/` holds recorded traces and expected output, not linted.

### Running the checks

```
npm ci
npm run check        # lint, typecheck, build, tests: what the node job runs
npm run format       # fix formatting and import order
node tools/privacy-check.mjs   # the privacy check (patterns in ~/.config/control4-z2m/private-patterns.txt)
node tools/privacy-check.mjs --dir ../control4-z2m.wiki --range ..HEAD   # the same on a clone of the wiki
uvx zizmor@<version> --persona regular --min-severity medium .github/workflows   # version: .github/ci/requirements.txt
npm run test:z2m     # the built files inside a real Zigbee2MQTT (clones it to the temp dir)
```

### TypeScript

- Strict mode (`tsconfig.json`), ES modules, Node 20 or later. `npm run typecheck` must pass.
- `any` only at a boundary with untyped code (compiled herdsman, Zigbee2MQTT internals, Home Assistant
  messages), with a suppression that says so. Prefer `unknown` and narrow it.
- Names: `camelCase` for functions and variables, `PascalCase` for classes and types, `UPPER_SNAKE_CASE` for
  module constants. File names are lower case, words joined by `-` (`outlet-dimmer.ts`).
- Durations are milliseconds unless the name or its comment says otherwise (`DIAG_POLL = 30 * 60_000`).
  Large numbers use separators: `60_000`.
- Protocol values are written as on the wire: hex for codes and ids (`0xc25c`), the frame text in quotes in
  comments (`0i c4.dm.rb`).
- Errors: refuse bad input from `/set` with `throw new Error("<what was wrong>")`, so Zigbee2MQTT reports it
  and nothing half-applies. Don't swallow errors silently; log them at `debug` when they're expected.
- Log levels: `info` for what a user would want to see (commissioned, rebooted, a device became
  unreachable), `warning` for something they should act on, `debug` for the rest. Every line starts with
  `Control4` (and the device's name when it is about one device).

### Where code goes

- `src/core/`: the protocol, the runtime and the parts every device shares (link health, LEDs, the
  transport, the store, traffic). Zigbee-herdsman is imported only by `src/core/transport.ts` (and for
  types in `src/core/constants.ts`).
- `src/devices/`: one family per file, each a class extending `C4Device` (`base.ts`). A device never
  imports from `src/z2m/`.
- `src/z2m/`: everything that touches Zigbee2MQTT: the extension, the definitions (exposes, `/set`
  keys), the status. Zigbee2MQTT's own modules are imported only here.
- `tools/`: Node scripts (`.mjs`). One that tests import gets a `.d.mts` beside it with its types.
- `contract/`: the Home Assistant contract, written by `test/ha-contract.test.ts`, never edited. The
  blueprints and packages live in control4-studio.
- `dist/`: built by `npm run build`, committed, never edited.

### Comments

- Every exported function, class and constant gets a `/** … */` comment that says what it is or does,
  in a sentence. Say why when the code alone doesn't: a device quirk, a measured timing, a decision.
- Name the evidence for a protocol fact (the research page in the wiki, the capture, the test), not a person.
- Don't narrate the code line by line, and don't leave commented-out code.

### Tests

- Vitest, in `test/`. A change in behaviour comes with a test that fails without it.
- Test names are sentences about behaviour: `it("never uses list 0001 (an SR260 draws it as a heading), and wraps past it")`.
- Use the rig (`test/rig.ts`) and fake timers (`vi.useFakeTimers()`, `tick`) for anything with time in it;
  a test that waits on real time or on `Math.random` is flaky. Pin what you depend on.
- What Home Assistant automations may rely on is pinned in `contract/home-assistant.json` (`test/ha-contract.test.ts`);
  the blueprints' own tests are in control4-studio.

### Commits and pull requests

- A subject's area is often a device or a part: `SR260: text colour (c4.zr.tc)` or
  `fix(sr260): answer a read on 0xC25D record by record`.
- The body says what was checked: tests, and on hardware the model and firmware.
- A pull request closes its issue (`Closes #n`), passes CI, and leaves `dist/` and the version alone;
  only a release pull request changes them (CONTRIBUTING.md).

### Docs

- Plain and precise: short sentences, the facts first, no marketing. British spelling, as in the code
  (`colour`, `behaviour`).
- Words from `GLOSSARY.md`; a new concept gets an entry there.
- File and page names name the subject, not a date. Dates go inside, next to the finding they date.
- User guides, research and plans are wiki pages (CONTRIBUTING.md, "The wiki"); what changes with the code
  (`GLOSSARY.md`, the ADRs, this file) stays in the repo.
- Hardware findings in the wiki's research pages say what was tested, on which model and firmware, and how.
