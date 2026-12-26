# Reading in Pontix for Chrome

## Select and compare

Open the side panel, select the language of the page and highlight a word or
phrase. For repeated words, Pontix uses the start and end of the actual
selection. Expand the sentence if the short preview leaves out useful context.

Choose **Dictionary** for entries or **Translate** for a contextual translation
in the language set on the 2000NL account. Either can come first. Examples and
the preview of an AI draft stay with the same selection. Selecting new text,
changing the source language or leaving the document clears the old answers.

In **Settings → Translators**, opt in to automatic personal translations.
Configure each translation block with a provider and target language. AI
providers can receive the sentence. 2000NL requests stay manual. Keys stay
on this device. **Reading preferences** controls system, light and dark
appearance. The Pontix sync account is separate from the 2000NL connection.

## Choose a meaning

Each exact match carries its own actions from 2000NL.

| Intent | Action | Effect |
| --- | --- | --- |
| Study an existing meaning | Start learning | Starts learning that meaning. No grade is recorded. |
| Find it later | Add to collection → Add this meaning | Links it to the selected private collection. Progress stays unchanged. |
| Create a personal copy | Save to my dictionary | Requests a separate dictionary entry when permitted. |
| No matching entry | Draft a card → review → Save to my dictionary | Saves only the confirmed preview. Check the refreshed lookup for available actions. |
| Record a review | Remember or Forgot | Submits an explicit review when enabled for that card. |

To both file and study an existing meaning, add it first and then choose
**Start learning**. Check membership again after an uncertain result. Pontix
does not retry a write on its own.

## Return to practice

Use an existing private collection, or create one with **New collection**.
The suggested name is **From Pontix · NL** for Dutch. You can also name one
after a book or site. Creation and adding the meaning are separate actions.
The chooser checks up to 500 catalog rows, then shows a partial-list notice.

After the add is confirmed, **Open in 2000NL** opens My Words for the selected
collection ID. Choose the matching study language and start training there.
Another route is Library → Collections → the chosen collection. No lesson
starts automatically. Copying an entry is independent of collection membership.

## Limits

The panel needs accessible text in the top-level document. It cannot infer
book identity from a page title, read scanned pages, or inspect a cross-origin
reader frame. Very long or deeply marked up text can yield a shorter excerpt.
The current worker omits query and fragment from the web address attached to
learning actions. Collection writes send neither the web address nor the
sentence. Filtering every saved meaning by page title, domain and date would
need source support in 2000NL. No local browsing-history database is created.

For repeatable validation see the [Chrome smoke checklist](2000nl-smoke-checklist.md).
