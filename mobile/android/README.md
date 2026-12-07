# Pontix for Android

This directory is reserved for the Android application, its Android manifest,
target integration, packaging and device checks. Validate `ACTION_PROCESS_TEXT`
for the selection menu and `ACTION_SEND` with plain text for the Sharesheet.
Route both through the same validation and result flow. Treat incoming text as
untrusted input and keep Connect credentials in trusted app storage.

[Android Intent reference](https://developer.android.com/reference/android/content/Intent) · [Receiving shared data](https://developer.android.com/develop/ui/compose/sharing/receive) · [Implementation issue #22](https://github.com/vbalashi/pontix-chrome-extension/issues/22)
