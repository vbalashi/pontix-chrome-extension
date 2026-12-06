# Cross-browser code boundaries

Pontix should have one implementation of its translation and dictionary behavior.
Each browser target owns the code that integrates that behavior with its browser.
The current Chrome package continues to build from `src/`. Use this map when
implementing the Firefox port. The choices for Safari depend on the target
Apple platforms and supported Safari versions.

| Area | Shared code | Browser-specific code |
| --- | --- | --- |
| Translation | Provider request and response handling and translation orchestration. The provider code in `src/scripts/background.js` is a candidate for extraction. | Network permissions, request execution in the trusted background context and local secret access. |
| Page selection and provenance | DOM selection and text normalization where the inputs match. Locator creation, source classification and action envelopes in `src/scripts/sourceBinding.js` can be reused. | Content-script injection, frame and tab identity, navigation and delivery of selection events. |
| Messages and privacy | Message schemas, selection limits, TTL, redaction and privacy rules in `src/scripts/security.js`. | Runtime messaging, validation against actual sender metadata and enforcing who can access storage. |
| Panel | Translation results, settings state, and portable HTML/CSS and rendering from `src/html/`, `src/styles/` and `src/scripts/sidebar.js` where they fit the target surface. | Panel entry point, toolbar action, tab association, panel availability and opening behavior. |
| 2000NL Connect and dictionary | PKCE, API request and response handling and session lifecycle from `src/scripts/platformClient.js`. It already accepts identity and storage dependencies. | Auth launch and callback delivery, browser-specific client registration and redirect configuration, and storage implementation. Keep the existing Chrome registration and credentials stable. |
| Preferences and cloud sync | Preference schema, sync payload and the cloud service contract. | Local, session and preference storage APIs and their lifecycle. Browser-native sync is a capability to verify for each target. |
| Packaging | Shared assets and package checks that apply to every target. | Manifest, permissions, background entry point, target build, signing and store submission. |

## Target integration

- **Chrome** uses `side_panel`, `chrome.sidePanel`, a Manifest V3 service worker,
  and the current Chrome identity binding. [Chrome Side Panel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel) · [Manifest background](https://developer.chrome.com/docs/extensions/reference/manifest/background)
- **Firefox** should evaluate `sidebar_action` and use the Firefox background
  entry point. Register the target's extension ID and redirect before testing
  2000NL Connect. [Mozilla's Chrome incompatibilities](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Chrome_incompatibilities) · [Firefox background manifest](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background) · [Firefox identity redirect](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/identity/getRedirectURL)
- **Safari** needs a supported UI surface, a sign-in flow compatible with the
  target platforms, and Safari packaging. Apple documents differences in
  `identity` and `storage.sync`; check them against the versions selected for
  the port. [Safari compatibility](https://developer.apple.com/documentation/safariservices/assessing-your-safari-web-extension-s-browser-compatibility) · [Safari packaging](https://developer.apple.com/documentation/safariservices/packaging-a-web-extension-for-safari)

## First extraction

When Firefox has a concrete caller, extract the smallest reusable unit into
`src/shared/` and have both targets import it. Shared modules should not read
`chrome` or `browser` globals. Pass only the operations they need through the
target's entry point. Keep network calls and token access in a trusted extension
context. Selection snapshots must remain ephemeral and credential data must
stay out of content scripts and sync storage in every browser.

Before moving a module, characterize the existing Chrome behavior. Use common
fixtures to test shared rules and run browser smoke checks for packaging, panel
interaction, messages from page and frame contexts, background restart and auth
callback handling. Current Jest suites import `.cjs` counterparts for several
runtime `.js` modules. When extracting them, verify the tests cover the same
implementation that each browser package loads.
