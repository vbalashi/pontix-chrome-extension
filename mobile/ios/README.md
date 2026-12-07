# Pontix for iOS

This directory is reserved for the iOS app, its system extension, packaging
and device checks. Prototype receiving explicitly shared plain text in an Action
or Share extension. The host app determines what it supplies. Start with a
result shown in the extension and validate any handoff to the containing app
through a supported path before making it part of the flow. Keep this target
separate from the [possible Safari extension](../../browsers/safari/README.md).

[Apple Action extension guide](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/Action.html) · [Text activation rule](https://developer.apple.com/documentation/bundleresources/information-property-list/nsextension/nsextensionattributes/nsextensionactivationrule/nsextensionactivationsupportstext) · [Implementation issue #23](https://github.com/vbalashi/pontix-chrome-extension/issues/23)
