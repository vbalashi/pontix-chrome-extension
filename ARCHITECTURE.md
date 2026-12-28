# Pontix Architecture

The runtime details below describe the current Chrome implementation. The
[mobile product and integration plan](docs/product-specs/mobile.md) defines
mobile ownership and the boundary with 2000NL.

## Engineering Guardrail

Substantial code changes must preserve the runtime boundaries below. Before
adding features or refactoring, identify whether the owner is the content
script, service worker, side panel, source-binding module, platform client,
storage layer, or manifest/package output. Prefer extending the owning module
over growing a broad script with unrelated responsibilities.

For broad but working code, add tests or smoke evidence for current message
contracts, storage behavior, token handling, privacy redaction, and visible UI
behavior before splitting by domain. Do not combine 2000NL Connect/auth,
source-provenance capture, provider cleanup, and UI redesign in one change
unless that combined scope is explicitly requested.

## Browser Targets

The current runtime and packaging described here apply to Chrome. See the
[browser target map](browsers/README.md) for the Firefox and Safari source
locations and the [cross-browser code boundaries](browsers/architecture.md)
for the reuse plan.

## Runtime Boundaries

Pontix has three extension runtimes:

- **Content script** observes pages and captures bounded user-selection
  snapshots. It may send a versioned message to the service worker. It must not
  receive Supabase sessions, provider API keys, 2000NL access/refresh tokens, or
  mutation credentials.
- **Service worker** is the trusted boundary for validated messages, ephemeral
  selection transport, provider network calls that require secrets, 2000NL
  Connect PKCE flow, token refresh/revoke, read-only lookup, phrase translation, and allowlisted
  Platform API action calls.
- **Side panel** owns presentation and explicit user intent. It asks the service
  worker to consume the latest selection or run a defined command. It does not
  construct arbitrary Platform API requests and must not access 2000NL tokens.
  `connectedPanel.js` owns the Connect controls and the choice between
  explicit 2000NL requests and automatic translations with personal providers.

## Identity Boundaries

Pontix Supabase auth remains the legacy Pontix cloud-sync identity. It is not a
2000NL user session and must never be forwarded to 2000NL Platform APIs.

2000NL integration uses a separate Connected Client registration, for example:

- `pontix_chrome_dev`
- `pontix_chrome`

The service worker owns that PKCE flow through `chrome.identity` and stores
opaque access/refresh tokens in trusted local extension storage only.

## Storage Ownership

- `chrome.storage.session`: ephemeral selected text/sentence snapshots with TTL
  and consume semantics.
- `chrome.storage.local`: trusted local-only secrets such as provider API keys,
  2000NL refresh/access tokens, and local-only extension state.
- `chrome.storage.sync`: non-secret preferences only.

User passwords are never persisted. Existing `encrypted_user_password` records
must be removed during startup/migration.

Provider API keys are local-only. Cloud sync may sync non-secret profile
preferences but must not sync keys or move them into Supabase profile/settings
records.

## Message Contract

Internal messages use a versioned contract:

- `version: 1`
- `action`: explicit command/event name
- bounded payload fields only
- `requestId`/correlation id where the caller needs a response
- sender id, tab id, frame id, and URL validation in the service worker

Unknown actions or fields are rejected. Legacy messages are normalized only at
the service-worker boundary during migration.

## Privacy Rules

- Raw selected text and surrounding sentence are ephemeral. They must not
  survive browser restart, sync across devices, or be logged.
- Top-level page selection is the first supported provenance model for future
  2000NL work. Cross-origin iframe provenance is rejected or explicitly modeled
  before use.
- Production logs redact secrets and content-bearing fields.

## Source Binding Contract

`src/scripts/sourceBinding.js` owns the client-side privacy contract for
2000NL provenance. It can classify `web_page`, `text_document`, and supported
`ebook` selections, normalize URL observations, build hash-based bounded
selection locators, invalidate bindings across navigation/tab/frame changes, and
freeze one explicit action envelope.

`src/scripts/platformClient.js` owns the 2000NL Connect and Platform command
boundary. It builds PKCE authorize URLs, exchanges and refreshes opaque Connect
sessions, revokes sessions, performs read-only lookup and contextual translation, and submits explicit
learning actions from a frozen source binding. Bearer tokens are attached only
to allowlisted `https://app.2000nl.app/api/connect/*` and
`https://app.2000nl.app/api/platform/v1/*` routes.

Connect refresh is single-flight per trusted local-storage owner and connected
client in the service worker. Callers re-read local storage before refresh so a
late expired snapshot cannot reuse a consumed refresh credential. Connect and
disconnect advance the lifecycle generation; pending refresh/connect results
cannot overwrite a later login or restore a logged-out session. Session writes
are serialized, and disconnect clears local state before waiting for revocation.
This coordination is in-memory within the worker, not a cross-context storage
lock. A recreated worker restores opaque credentials from local storage; only
the worker is permitted to initiate these network operations.

For DOM selections, the content script derives the sentence and character
offsets from the actual range. The panel sends a bounded selection and sentence
when the user requests a dictionary entry or a phrase translation. The worker
calls the corresponding Platform endpoint and returns display fields to the
panel. Phrase translation uses the account's target language and requires
`platform:write` for server-side translation work.

`readingContext.js` runs before `content.js` in the same isolated world. It
extracts visible runs around the actual Range, including words split by inline
markup. It bounds the traversal and character window before messaging. Only
the top frame participates. The panel highlights a repeated form only when the
offsets refer to the displayed sentence. See the [reading panel](docs/reading-panel.md).

`connectedPanel.js` retains separate responses for one current selection.
`collectionChooser.js` renders the private destination list and requests each
write separately. `panelCollectionClient.js` owns the three worker commands.
The worker checks the account, document, exact lookup capability and owned
private destination before adding a meaning. It never accepts an arbitrary
URL or a sharing confirmation from the panel. Collection membership carries
neither an exercise grade nor a page address.

## External Dependencies

Production extension paths use bundled code. Runtime remote-code/CDN loading is
not allowed for production builds. The Supabase template uses bundled
`supabase.js` and falls back to local-only mode when it is unavailable.

## 2000NL Relation

Pontix is tracked with 2000NL and AudioFilms in the shared GitHub Project
`AudioFilms / 2000NL Roadmap`:
https://github.com/users/vbalashi/projects/2. For cross-repo ownership and
routing, read
`../docs/project-map/2000nl-audiofilms-translate-extension.md`.

Pontix should call 2000NL directly from its service worker using its own
Connected Client. It must not proxy through AudioFilms and must not reuse the
AudioFilms client id, token storage, or source-specific provenance builder.

## Chrome Reader and private releases

Use `https://app.2000nl.app` for the application, Connect and Platform.
Reader 2.0.1 is the last build with the previous origin. Keep the unpacked
installation in `browsers/chrome/build/reader-test/` under the main project root.
The directory is ignored, separate from the standard build lifecycle and stable
across worktree changes. Promote only verified artifacts there. Build and test
in the isolated checkout without overwriting an active installation.

`npm run package:reader` uses `build-reader.cjs` to build a standalone, allowlisted
MV3 tree under `.build/reader/`. The public manifest key in `src/reader/identity.json`
pins the unpacked Reader ID to `odbdniaogfjdkaalmomnjmlnpphhcnad`. The packer
binds its Connect client to `pontix_chrome_reader_test`. The default `npm run package` runs `node build-reader.cjs --store` under
`.build/reader-store/`. It binds the existing store identity to `pontix_chrome`,
limits connections to Google and 2000nl, and always opens the current reading panel.
Legacy translator profiles and local keys remain in Chrome. This target does not
expose the former sync UI. Test installation and upgrade in a disposable profile only.
Run the access smoke with `READER_STORE_SMOKE=1` for this target.
Store and Reader have independent PKCE callbacks, consent and storage.
The legacy 1.x target shares the primary ID. Its disposable output is
`.build/legacy/`. Do not load it over Store. The [release procedure](browsers/chrome/README.md)
builds both production and staging from tracked inputs. Staging rewrites the
worker URL, Connect session and pending keys, origins and billing URL. Use a
separate test profile because switching environments does not change the ID.
See the [installation and usage notes](docs/reader-test.md).

- `src/reader/readerWorker.js` loads the shared background worker. Its one-shot
  panel port validates the extension URL, command, language, account and payload
  in `readerService.js`. Only the worker calls network providers. A catalog
  entry read is scoped to an existing local addition receipt. A write requires
  a current source and a fresh lookup. Account/language locks serialize additions.
  Existing meanings use list membership by ID, never a dictionary copy.
- `readerFrames.js` observes accessible, same-origin frame documents from
  the top content script. The worker's explicit Chrome selection menu treats
  a standalone excerpt as a text document and does not infer a frame URL.
- For Calibre Zen (Chrome 119+), `calibreFrame.js` runs in the isolated
  content world. Only an opaque Calibre srcdoc directly under the
  top page can submit a bounded selection through a dedicated one-shot port.
  Focus must be on the frame or its adjacent Calibre selection toolbar.
  `calibreSelection.js` checks the sender, the active sandbox in the parent
  reader and a per-selection nonce in the originating document. The shared
  top-frame command gate is unchanged. Saving rechecks that document and
  uses private text-document provenance without a book URL. Site grants
  for book frames and ordinary pages are separate.
- `readingConnection.js` probes the active top frame when no selection snapshot
  is available. The response carries readiness only. A trusted panel opening
  may restore an existing selection through the standard capture pipeline.
  Reloads require a click and another check of the active tab.
- `readingControls.js` owns theme selection, favorite languages and explicit
  paste preview. The header reads the clipboard only on a user click. The
  optional clipboardRead permission is requested only on a second explicit
  action after access was denied. The panel persists language codes and theme
  locally, never clipboard content. readingManual.js and readerManual.js use
  a dedicated panel port. The worker checks the live side panel, account,
  input, chosen source language, returned IDs or draft and five-minute TTL.
  Closing the port invalidates the grant. No site or URL is inherited.
- `readingHome.js` owns the default Reader panel. `readingAccess.js` scores the
  selection and sentence locally, scopes in-memory grants to origin, recipient
  and account, and routes requests through the panel port. The worker reads
  `GET /api/platform/v1/reader-access` with the connected account and no text.
  Google receives only the selected text for guests, Free accounts and unknown
  access. The signed-in dictionary lookup works independently of Google.
  An allowed contextual translation uses the account-bound platform route
  and includes the sentence. This also covers noncommercial deployments.
  Returning from billing refreshes access. A change of recipient clears
  ephemeral results and site consent. The platform authorizes each translation.
  Run the Reader smoke with both `READER_ACCESS_SMOKE=1` and
  `READER_PREMIUM_SMOKE=1` to cover these transitions, plus
  `node tests/smoke/preferences.cjs` to check subscription states in settings.
  The worker validates the occurrence,
  the ordered target set and all linked word IDs in the reader-v1 projection.
  A matching single-target platform-text-translation-v3 success supplies the
  first requested translation on older deployments. Only the remaining targets
  need separate calls to that same platform. No alignment is inferred. A click
  requests a word separately. Errors never switch recipients or automatically
  trigger plain fallback. Only reader-v1 deployments guarantee the new 30-day
  cache policy. The open panel retains only the current selection and its views.
  `readingPresentation.js` builds annotated text with DOM nodes and verifies
  offsets before marking a range. A wider clause requires an explicit click.
  `readingLibrary.js` displays an article or a choice of meanings. The
  signed-in page translation grant includes dictionary lookup. The manual
  path requires a separate lookup. Only a confirmed sense or a unique exact
  contextual example can distinguish one result among several. A sole
  result still needs explicit confirmation before writing. The first target
  controls labels. The worker checks cached definitions by entry ID and
  target regardless of account metadata. A cache miss requires a separate
  click to request translation.
  `readingFragment.js` previews a subrange without traffic until requested.
  Reconstructed expressions never claim a literal page offset. The current
  page binding is a freshness guard. `readerArticles.js` prepares an original
  definition, example and optional translation after a successful empty
  lookup and separate consent. The worker rechecks the contextual translation
  entitlement before requesting a new AI draft. A denial on the draft or its
  translation ends preparation. Existing entries and saving a confirmed draft
  retain their own rules. The worker rechecks for existing forms before creation. If linking fails after creation, retry only collection membership.
  Adding a meaning never starts learning. `readingHistory.js` resolves IDs
  to articles on demand. Only the open session can display the selected form.
  The standard smoke uses a personalized
  profile. Set `READER_ACCESS_SMOKE=1` for the default panel and
  `READER_PHRASE_SMOKE=1` for the personal structured-response path.
- `reader.js`, `readerSettings.js`, `readerDictionary.js` and `readerRecent.js`
  own the side panel. Site permission for automatic requests is opt-in. The
  preview uses trusted local storage for preferences, personal keys, private
  notes and up to 100 addition receipts per account and language. Receipts
  store only entry ID, list ID and time. Never persist raw selections.
- Run `npm test -- --runInBand`, then `npm run package:reader` and
  `node tests/smoke/reader.cjs` with Chrome for Testing in `CHROME_BINARY`,
  Node 22+, OpenSSL and playwright-core on NODE_PATH. Smoke fixtures run in
  an isolated profile with external routing blocked. To verify both builds
  together, set `READER_COMPANION_BUILD=.build/legacy` for the Reader smoke after
  preparing the legacy package with local fixture settings.
