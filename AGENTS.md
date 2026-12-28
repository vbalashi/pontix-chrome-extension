# Pontix Workspace

This repository owns the Pontix browser extensions and planned mobile clients.
Apply the architecture and privacy boundaries to each target.

## Repo Map

- `src/reader/identity.json` owns the current Chrome version. `build-reader.cjs`
  builds Store and Reader from `src/reader/`, shared scripts and the base
  `src/manifest/manifest.json`. The latter also serves the legacy 1.x build.
- `src/reader/readerWorker.js` and `readerService.js` own current Reader
  commands. `src/reader/readingHome.js` owns the current reading panel.
- [Private Chrome releases](browsers/chrome/README.md) defines local ZIPs,
  stable paths and the separate Chrome reload step. Never mix credentials,
  IDs, staging and production. Keep `releases/` and stable builds local.
- `src/scripts/content.js`: page-observation content script. It must not receive
  tokens, provider API keys, passwords, or arbitrary platform commands.
- `src/scripts/background.js`: service worker and trusted network boundary.
- `src/scripts/sidebar.js`: legacy side panel UI and explicit learner/user intent.
- `src/scripts/supabase-client.template.js`: generated Supabase client template.
- `.build/` and `build/`: generated output, not source of truth.
- `docs/`: policy, privacy, and setup notes.

## Project Documentation

- [Browser targets and placement](browsers/README.md)
- [Mobile targets and placement](mobile/README.md)
- [Architecture and runtime boundaries](ARCHITECTURE.md)
- [Setup and build](SETUP.md)
- [Product scope](docs/product-specs/index.md)
- [Execution plans](docs/exec-plans/) and [technical debt](docs/tech-debt/index.md)

Use the dev workspace agent lifecycle for material work. Keep build and test
output local.

## Related Workspaces

Pontix is tracked with 2000NL and AudioFilms in the shared GitHub Project
`AudioFilms / 2000NL Roadmap`:
https://github.com/users/vbalashi/projects/2.

Before changing behavior that crosses 2000NL platform lookup/translation,
connected-client auth, source provenance, AudioFilms YouTube practice, or shared
extension interaction patterns, read the coordination map:
`../docs/project-map/2000nl-audiofilms-translate-extension.md`.

Related local workspaces:

- `../2000nl` - platform API, dictionary data, user
  dictionaries, card/progress state, and source/provenance storage.
- `../audiofilms` - AudioFilms app, subtitle/practice backend,
  and YouTube shadowing extension.

Each Pontix target uses its own 2000NL Connected Client registration,
trusted token storage and target-specific entry points. Follow the platform
contracts for messages and source binding.

## Safe Change Rules

- Before substantial code changes, new features, contract changes, or refactors,
  read `ARCHITECTURE.md` and identify the owning runtime: content script,
  service worker, side panel, source binding, platform client, storage, or
  manifest/package output. Do not add unrelated responsibilities to a broad
  script when a boundary module already exists.
- Read `ARCHITECTURE.md` before auth, storage, messaging, manifest, or provider
  changes.
- Preserve user changes in `src/scripts/content.js`; this file often has local
  selection-behavior edits.
- Do not commit generated `.build/`, `build/`, `dist/`, `.env`, or
  `node_modules` content.
- Do not log selected text, surrounding sentence, passwords, tokens, provider
  API keys, or full request/response objects.
- Store secrets only in trusted local extension storage. Never place provider
  keys, 2000NL tokens, or passwords in `chrome.storage.sync`.
- Keep legacy Pontix Supabase auth separate from 2000NL Connect auth.
- Add or update tests when changing message validation, storage lifecycle,
  manifest permissions, or token attachment rules.
- When decomposing broad but working extension code, first add tests or smoke
  evidence for current message contracts, token attachment rules, storage
  lifecycle, privacy redaction, and user-visible behavior. Then split by stable
  runtime/domain boundaries.

## Validation

Run:

```bash
npm test -- --runInBand
npm run package
npm run package:reader
npm run test:access
npm run test:release
```

For narrow JS syntax checks during extension work:

```bash
node --check src/scripts/background.js
node --check src/scripts/sidebar.js
node --check src/scripts/security.js
node --check src/scripts/sourceBinding.js
```

If `src/scripts/content.js` already has unrelated local edits, do not reformat
or stage those edits accidentally.
