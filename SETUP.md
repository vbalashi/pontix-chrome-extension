# Develop Pontix for Chrome

Use Git, Node.js 18.18 or later with npm, and Python 3.9 or later for the
release tools. Run these commands from the Pontix repository root.

```sh
npm ci
npm test -- --runInBand
npm run package
npm run package:reader
npm run test:access
npm run test:release
```

The two local builds land in `.build/reader-store/` and `.build/reader/`.
The access tests simulate the panel offline with synthetic accounts. The
release suite tests ZIP bytes, both environments, update protection and
rollback copies in temporary directories. The optional `npm run check:connect`
checks public production registration metadata over HTTPS without a session.

Use the [Chrome release guide](browsers/chrome/README.md) to create and check
versioned artifacts and prepare the stable folder for a particular identity.
Neither Chrome target needs an environment file or a cloud-sync account.
`npm run clean` removes only disposable package output. Keep `releases/`,
`browsers/chrome/build/`, `.build/`, worktrees, dependencies and machine-specific
configuration out of Git and file synchronization.

## Legacy regression tests

The 1.x panel, template and tests remain available for compatibility checks.
Run `bash test-build.sh` in an isolated checkout to exercise the old package
with dummy configuration. Its output is `.build/legacy/`. The legacy path
uses the primary ID. Keep it out of an existing Chrome installation.
See [legacy configuration](docs/supabase_setup.md) and the
[isolated smoke checklist](docs/2000nl-smoke-checklist.md). Older root
`build/` and `dist/` folders may hold previous outputs. Current release
commands never consume or replace them.
