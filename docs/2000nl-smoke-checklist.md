# 2000NL Connected Client Smoke Checklist

Use this checklist before closing the Pontix web/text/ebook provenance issue.

## Current private release

Follow the [release checks](../browsers/chrome/README.md) and run
`npm run check:connect` for both registered production callbacks.
The [Reader scenarios](../ARCHITECTURE.md#chrome-reader-and-private-releases)
cover the current panel and access changes. The steps below describe
the original client and companion smoke tests only.

## Isolated legacy Chrome check

From the repository root, build the extension with `bash test-build.sh`. With
Node 22 or newer, OpenSSL, Chrome for Testing, and `playwright-core` available
to Node, run:

```sh
CHROME_BINARY="/path/to/chrome" node tests/smoke/connect-panel.cjs
```

If Playwright is installed outside this repository, set `NODE_PATH` to its
parent `node_modules` directory. The test uses a temporary Chrome profile and
local HTTPS fixtures for consent, token exchange, source-language lookup,
examples, card actions, account and personal-provider translation, and private
collection creation and membership. It checks the destination link without
opening a real learner account.
The following checks cover an installation against a registered live client.

## Reader preview in the same Chrome profile

Build the standard target with fixture credentials, then run `npm run package:reader`
and `READER_COMPANION_BUILD=.build/legacy node tests/smoke/reader.cjs`. The test checks
both workers and isolated storage in a temporary profile. The Reader authorize,
token and revoke requests must use `pontix_chrome_reader_test` and the redirect
must be `https://odbdniaogfjdkaalmomnjmlnpphhcnad.chromiumapp.org/`.
The standard client and callback below are unchanged. Live registration checks
use public Connect metadata only. Each client's own callback must be accepted
and the other callback rejected. No learner grant is needed for this check.

## Standard target prerequisites

- Pontix is loaded from the generated `.build/legacy/` directory.
- The shipped build requests the active 2000NL Connected Client `pontix_chrome`. The manifest contains the public key for the Pontix Chrome Web Store item, so unpacked builds also use extension ID `ofmhmmhipihfilncknbacapjhdfhjnhn`. Verify this ID in Chrome before approving access.
- The registration includes:
  - redirect URI from `chrome.identity.getRedirectURL()`;
  - origin `chrome-extension://ofmhmmhipihfilncknbacapjhdfhjnhn`;
  - scopes `platform:read platform:write offline_access`.
- The extension origin is allowed by the Connect and Platform endpoints. The public metadata request to `/api/connect/clients/pontix_chrome` with the exact `redirect_uri` and space-separated `scope` should return HTTP 200. An `invalid_client` response requires the registration owner to check client status.
- The tester can sign in to 2000NL and approve Connect consent. Set a target translation language on the test account.

## Smoke Cases

1. Connect
   - Open the side panel and start sign-in.
   - Approve 2000NL Connect.
   - Verify `get2000nlSession` reports `connected: true` without exposing token
     values to the side panel or content script.

2. Normal article selection
   - Open an HTTP(S) article page.
   - Select a repeated word occurrence.
   - Consume the selection snapshot.
   - Verify the snapshot includes a `sourceBinding` with `sourceKind:
     "web_page"`, `navigationId`, `selectionHash`, `contextHash`, and character
     offsets.

3. Read-only lookup
   - Submit `platformLookup` for the selected form.
   - Verify the request goes to `/api/platform/v1/lookup`.
   - Verify no mutation endpoint is called during lookup.
   - Confirm the panel shows the matching dictionary entry, or a clear empty result.
   - Select a phrase in a sentence and request translation. Verify one logical
     translation request targets `/api/platform/v1/text-translation` with
     `purpose: "pontix-phrase"` and the surrounding sentence. A pending
     response can require polling. Verify the panel displays the account-language
     translation without prompting for a provider key.
   - Reopen the panel and repeat a request. Verify the same session is used
     without another consent prompt. Enable automatic personal providers in Settings and verify that the dictionary and the configured translation blocks remain available together.

4. Explicit learning action
   - Submit `platformAction` for an available card action.
   - Verify the request goes to `/api/platform/v1/actions`.
   - Verify `sourceContext.contractVersion` is `source-context-v2`.
   - Verify the payload contains selection/context hashes and offsets, not full
     page/document content.

5. Refresh and reconnect
   - Force or wait for an expired access token.
   - Repeat lookup or action.
   - Verify `/api/connect/token` refreshes the token before the Platform call.

6. Disconnect
   - In Settings, choose Disconnect for 2000NL to trigger `disconnect2000nl`.
   - Verify `/api/connect/revoke` is called and `get2000nlSession` reports
     `connected: false`.

7. Unsupported pages
   - Try `chrome://`, extension pages, `file://`, and a cross-origin iframe case.
   - Verify actions fail or degrade explicitly rather than silently attributing
     private content to the wrong source.

8. Private collection (isolated fixtures or an authorized test account)
   - Look up an exact meaning with the add-to-list capability.
   - Choose Add to collection and confirm that shared lists are excluded.
   - Create a private collection. Check that creation alone adds no meanings.
   - Choose Add this meaning and confirm that membership changes once.
   - Open in 2000NL with the matching study language. Confirm that the
     collection is selected and that nothing has started a lesson.
   - Check that switching tabs or accounts clears the chooser.

## Evidence To Record

- Extension ID and registered client id.
- 2000NL environment: local/staging/production.
- Browser console/network proof for connect, lookup, action, refresh, revoke.
- The accepted Platform event id for the explicit action.
- Confirmation that no token values appear in content-script or side-panel logs.
