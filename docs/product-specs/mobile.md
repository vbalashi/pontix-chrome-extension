# Pontix mobile product scope

Pontix owns the workflow from reading in another app to getting an explanation
or a translation. 2000NL owns the dictionary, collections, personal entries,
learning cards and progress. Mobile apps fit in this repository alongside the
browser extensions because they serve the same lookup-to-learning workflow.
See the [mobile target map](../../mobile/README.md) for directory placement.

## User flow

1. Select a word or expression in a host app and choose Pontix through a
   supported system action. Pontix receives the supplied text and opens the
   result surface for that target.
2. Look up the text in 2000NL and surface an AI translation on request. Show
   dictionary findings and generated translations as distinct results. An
   expression can receive an AI translation even when lookup has no matches.
3. Reopen previous results in recent history, with item deletion and a clear
   history control. Start with device-local history and keep source context out
   of the history unless a later feature has a specific need for it.
4. After connecting 2000NL, choose an available action for the exact result.
   Add an existing entry to a collection, start learning an existing entry, or
   review and save a personal entry and then choose whether to start learning.
   Each action is explicit and its outcome comes from 2000NL.

## Code and data ownership

| Owner | Scope |
| --- | --- |
| Shared Pontix behavior | Selection normalization, lookup/translation result semantics, action eligibility presentation, data minimization and retry behavior. Reuse contracts and test fixtures across runtimes. Extract portable code only when both consumers can use the same implementation. |
| iOS and Android targets | Receiving external text, result surface and app lifecycle, local history and secure storage, Connect callback integration, signing and packaging. Each target has its own Connected Client registration and redirect settings. |
| Browser targets | DOM selection, tab/frame provenance, panel integration, extension storage and packaging. The [browser architecture](../../browsers/architecture.md) describes those boundaries. |
| 2000NL | Account authorization, dictionary results, collection membership, persisted entries and learning state. Treat returned platform capabilities as authoritative and refresh after writes. |

Lookup is a read operation. The documented entry translation endpoint accepts a
dictionary entry ID, so verify a separately supported translation path for
arbitrary text before wiring the no-match experience. Verify native Connect
redirect registration and allowed scopes in a test environment. Confirm
collection discovery and writes, and the draft/save contract for Connected
Clients, against the supported platform API. Any missing server contract belongs
in the owning 2000NL repository.

Mobile selections may arrive with text alone. Treat source app names and URLs
as optional. Apply source provenance only when supported metadata is available.
Keep selected text out of logs. Retain the minimum needed for user-visible
history and keep credentials out of incoming or shared payloads. Use an
idempotent platform action with a stable event identifier where the contract
supports it.

## Work tracking

The [mobile roadmap issue](https://github.com/vbalashi/pontix-chrome-extension/issues/21)
links the rollout. Android and iOS can validate intake, lookup and translation
independently. History and each 2000NL action can follow as soon as one target
has a working result flow.

- [Android selection to lookup and AI translation](https://github.com/vbalashi/pontix-chrome-extension/issues/22)
- [iOS selected text to lookup and AI translation](https://github.com/vbalashi/pontix-chrome-extension/issues/23)
- [Mobile placement and ownership](https://github.com/vbalashi/pontix-chrome-extension/issues/24)
- [Recent results and deletion](https://github.com/vbalashi/pontix-chrome-extension/issues/25)
- [Start learning an existing entry](https://github.com/vbalashi/pontix-chrome-extension/issues/26)
- [Add an entry to a collection](https://github.com/vbalashi/pontix-chrome-extension/issues/27)
- [Review and create a personal entry](https://github.com/vbalashi/pontix-chrome-extension/issues/28)
