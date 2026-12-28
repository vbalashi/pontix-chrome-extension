# Pontix

Pontix translates selections in the Chrome side panel and connects to the
[2000NL dictionary](https://app.2000nl.app). The current Chrome implementation
is in [src/reader](src/reader), with shared extension modules in
[src/scripts](src/scripts). The npm package is private. The extension version
comes from [identity.json](src/reader/identity.json).

## Private Chrome releases

[Release and update instructions](browsers/chrome/README.md) ·
[Using the panel](docs/reader-test.md) · [Development setup](SETUP.md)

| Target | Package command | Stable unpacked directory |
| --- | --- | --- |
| Pontix, primary ID | `npm run package` | `browsers/chrome/build/store-production/` |
| Pontix Reader, separate test ID | `npm run package:reader` | `browsers/chrome/build/reader-test/` |

The commands above build scratch copies. Run `npm run release:chrome` for
versioned ZIPs, unpacked directories and SHA-256 files under
`releases/chrome/<version>/{production,staging}/`. The output stays local.
Preparing a stable directory and reloading the matching extension in Chrome
are separate steps. Keep the existing ID and path when updating. Store in a
filename identifies the primary client. These packages are for private use.

Both production clients use `https://app.2000nl.app` and separate Connect
registrations. The service worker handles PKCE and account requests. The
current panel requires no Supabase configuration. Guests and Free users can
request Google translation. Signed-in dictionary lookup is separate. Access
to contextual translation and AI drafts comes from 2000NL. Assistant replies
have their own allowance. See [data flow and consent](browsers/chrome/README.md#данные-и-согласие).

## Project map

- [Workspace rules](AGENTS.md) and [runtime boundaries](ARCHITECTURE.md)
- [Browser targets](browsers/README.md) and [mobile plans](mobile/README.md)
- [Product scope](docs/product-specs/index.md), [execution plans](docs/exec-plans/README.md)
  and [technical debt](docs/tech-debt/index.md)
- [Reader dictionary behavior](docs/reader-dictionary.md) and [Connect checks](docs/2000nl-smoke-checklist.md)
- [Legacy 1.x setup](docs/supabase_setup.md) and [historical troubleshooting](docs/archive/)

ISC license. Bundled fonts and icons have their own license files.
