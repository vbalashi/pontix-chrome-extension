# Firefox

This directory is reserved for the planned Firefox extension. Place its
manifest, Firefox-specific integration and packaging configuration here.
Write generated packages to `dist/firefox/` at the repository root.

When implementing the port, document how to load it locally and verify text
selection, the translation panel, provider access, storage and 2000NL Connect
in Firefox. See the [extension architecture](../../ARCHITECTURE.md) for the
runtime and privacy boundaries to preserve.

Use the [cross-browser code boundaries](../architecture.md) when planning
this target.
