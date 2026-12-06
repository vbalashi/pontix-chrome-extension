# Technical debt

- Track live web, document, and ebook provenance wiring in [issue #18](https://github.com/vbalashi/pontix-chrome-extension/issues/18).
- Reconcile the existing [Markdown privacy template](../PRIVACY_POLICY.md) and [HTML privacy copy](../../privacy-policy.html) with the current runtime before the next Chrome Web Store release.
- Review dependency updates for the Supabase client. The production-only npm audit on 2026-12-06 reported two low-severity findings in `@supabase/auth-js` and `@supabase/supabase-js` and one high-severity finding in transitive `ws`. Check browser-bundle exposure and retest Connect and cloud sync when upgrading.
