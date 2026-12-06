# Browser targets

| Browser | Source placement | Local build output | Status |
| --- | --- | --- | --- |
| Chrome | [`src/`](../src/), with the manifest in [`src/manifest/`](../src/manifest/) | `build/` | Existing target |
| Firefox | [`browsers/firefox/`](firefox/README.md) | `dist/firefox/` | Planned |
| Safari | [`browsers/safari/`](safari/README.md) | `dist/safari/` | Possible future target |

Keep browser-specific manifests, adapters, packaging configuration and smoke
checks in the corresponding browser source directory when that target is
implemented. Treat any cross-browser move of existing source as an explicit
implementation decision. Verify behavior and compatibility before sharing code
that touches extension permissions, selection, the panel, storage, or auth.

See the [shared and browser-specific code map](architecture.md) before
implementing a port. Each target will have its own package and validation
instructions. Generated
files under `build/` and `dist/` stay local.
