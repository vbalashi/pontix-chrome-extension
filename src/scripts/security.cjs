const PONTIX_MESSAGE_VERSION = 1;
const PONTIX_SELECTION_TTL_MS = 5 * 60 * 1000;
const PONTIX_SECRET_STORAGE_KEYS = [
    'translatorSecrets',
    'pontix2000nlConnectSession',
    'encrypted_user_password',
];

const SECRET_FIELD_PATTERN = /(api[-_]?key|token|password|authorization|secret|refresh)/i;
const CONTENT_FIELD_PATTERN = /(selectedText|sentence|text|prompt|request|response)/i;

function redactForLog(value) {
    if (Array.isArray(value)) return value.map((item) => redactForLog(item));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => {
            if (SECRET_FIELD_PATTERN.test(key)) return [key, '[redacted-secret]'];
            if (CONTENT_FIELD_PATTERN.test(key)) return [key, '[redacted-content]'];
            return [key, redactForLog(entry)];
        })
    );
}

function sanitizeSettingsForSync(settings = {}) {
    const sanitized = { ...settings };
    delete sanitized.apiKeys;
    return sanitized;
}

function extractLocalSecrets(settings = {}) {
    return {
        apiKeys: { ...(settings.apiKeys || {}) },
        updatedAt: Date.now(),
    };
}

function boundedSelectionSnapshot(payload = {}, sender = {}, now = Date.now()) {
    const selectedText = boundText(payload.selectedText, 2000);
    const sentence = boundText(payload.sentence, 4000);
    return {
        version: PONTIX_MESSAGE_VERSION,
        action: 'textSelected',
        selectedText,
        sentence,
        ...(payload.restored === true && { restored: true }),
        error: boundText(payload.error, 500),
        requestId: boundText(payload.requestId, 120) || `selection-${now}`,
        tabId: Number.isInteger(sender.tab?.id) ? sender.tab.id : null,
        frameId: Number.isInteger(sender.frameId) ? sender.frameId : 0,
        url: boundText(sender.url || sender.tab?.url || '', 2048),
        createdAt: now,
        expiresAt: now + PONTIX_SELECTION_TTL_MS,
        source: 'pontix-service-worker',
    };
}

function isSelectionFresh(snapshot, now = Date.now()) {
    return Boolean(snapshot?.expiresAt && snapshot.expiresAt > now);
}

const panelCommandFields = new Map([
    ['connect2000nl', []],
    ['disconnect2000nl', []],
    ['get2000nlSession', []],
    ['platformLookup', ['query', 'languageCode', 'contextText']],
    ['platformSearch', ['query', 'languageCode']],
    ['platformTextTranslation', ['text', 'contextText', 'sourceLanguageCode', 'targetLanguageCode']],
    ['platformCardDraft', ['text', 'languageCode', 'contextText']],
    ['platformSaveDraft', ['draft']],
    ['platformCollections', ['ownerId', 'languageCode']],
    ['platformCreateCollection', ['ownerId', 'languageCode', 'name', 'sourceBinding']],
    ['platformAddToCollection', ['ownerId', 'languageCode', 'listId', 'entryId', 'sourceBinding']],
    ['platformCardAction', ['entryId', 'ownerId', 'operation', 'clientEventId', 'sourceBinding']],
    ['platformAction', ['sourceBinding', 'clientEventId', 'platformAction', 'learningAction', 'result', 'entryId', 'cardTypeId']],
]);

const languagePattern = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validUuid(value) {
    return typeof value === 'string' && uuidPattern.test(value);
}

function boundedString(value, max) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function validPanelDraft(draft) {
    if (!draft || !boundedString(draft.ownerId, 128) || !boundedString(draft.headword, 2000) ||
        !boundedString(draft.definition, 8000) || !boundedString(draft.candidateId, 160) ||
        !boundedString(draft.draftSetId, 160) || !Number.isSafeInteger(draft.revision) || draft.revision < 1 ||
        typeof draft.languageCode !== 'string' || !languagePattern.test(draft.languageCode)) return false;
    const limits = { notes: 4000, example: 4000, partOfSpeech: 100, model: 160, provider: 160, promptVersion: 160, contentFingerprint: 160 };
    const fields = ['ownerId', 'headword', 'definition', 'candidateId', 'draftSetId', 'languageCode', 'revision', ...Object.keys(limits)];
    return Object.keys(draft).every(key => fields.includes(key)) &&
        Object.entries(limits).every(([key, max]) => typeof draft[key] === 'string' && draft[key].length <= max);
}

function validActionBinding(binding) {
    return binding?.bindingVersion === 'pontix-selection-v1' && binding.frameId === 0 &&
        Number.isSafeInteger(binding.tabId) && boundedString(binding.navigationId, 4096) &&
        boundedString(binding.selectedText, 2000) && boundedString(binding.selectionHash, 160) &&
        boundedString(binding.contextHash, 160) && Number.isSafeInteger(binding.charStart) &&
        Number.isSafeInteger(binding.charEnd) && binding.charStart >= 0 && binding.charEnd >= binding.charStart &&
        ['web_page', 'text_document', 'ebook'].includes(binding.source?.kind) && JSON.stringify(binding).length <= 16384;
}

function validatePanelCommand(message, sender, runtimeId, action) {
    if (!runtimeId || sender.id !== runtimeId || sender.url !== `chrome-extension://${runtimeId}/html/sidebar.html` || sender.frameId > 0) {
        return { ok: false, error: 'invalid_panel_sender' };
    }
    const fields = ['version', 'action', 'requestId', ...panelCommandFields.get(action)];
    if (message.version !== 1 || Object.keys(message).some((key) => !fields.includes(key))) {
        return { ok: false, error: 'invalid_command' };
    }
    if (message.requestId !== undefined && (typeof message.requestId !== 'string' || message.requestId.length > 120)) {
        return { ok: false, error: 'invalid_request_id' };
    }
    if (['platformCollections', 'platformCreateCollection', 'platformAddToCollection'].includes(action)) {
        if (!boundedString(message.ownerId, 128) || !boundedString(message.languageCode, 16) ||
            !/^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(message.languageCode) ||
            (action !== 'platformCollections' && !validActionBinding(message.sourceBinding))) {
            return { ok: false, error: 'invalid_collection_command' };
        }
        if (action === 'platformCreateCollection' &&
            (!boundedString(message.name, 100) || /[\u0000-\u001f\u007f]/.test(message.name))) {
            return { ok: false, error: 'invalid_collection_name' };
        }
        if (action === 'platformAddToCollection' && (!validUuid(message.entryId) || !validUuid(message.listId))) {
            return { ok: false, error: 'invalid_collection_reference' };
        }
    }
    if (action === 'platformCardAction' && (
        !boundedString(message.ownerId, 128) || !validUuid(message.entryId) || !validUuid(message.clientEventId) ||
        !['save', 'train', 'remember', 'forgot'].includes(message.operation) || !validActionBinding(message.sourceBinding))) {
        return { ok: false, error: 'invalid_card_action' };
    }
    if (action === 'platformSaveDraft' && !validPanelDraft(message.draft)) return { ok: false, error: 'invalid_draft' };
    if (['platformLookup', 'platformSearch', 'platformTextTranslation', 'platformCardDraft'].includes(action)) {
        const input = action === 'platformLookup' || action === 'platformSearch' ? message.query : message.text;
        if (!boundedString(input, 2000) ||
            (message.contextText !== undefined && (typeof message.contextText !== 'string' || message.contextText.length > 4000))) {
            return { ok: false, error: 'invalid_selection' };
        }
        if (action === 'platformCardDraft' && (!message.languageCode || !boundedString(message.contextText, 4000))) {
            return { ok: false, error: 'missing_draft_context' };
        }
        const languages = [message.sourceLanguageCode === 'auto' ? undefined : message.sourceLanguageCode, message.targetLanguageCode, message.languageCode];
        if (languages.some(code => code !== undefined && (typeof code !== 'string' || !languagePattern.test(code)))) {
            return { ok: false, error: 'invalid_language' };
        }
    }
    return { ok: true, action };
}

function validateInternalMessage(message = {}, sender = {}, runtimeId = '') {
    if (runtimeId && sender.id && sender.id !== runtimeId) {
        return { ok: false, error: 'invalid_sender' };
    }

    const action = message.action || message.type;
    if (panelCommandFields.has(action)) return validatePanelCommand(message, sender, runtimeId, action);
    const allowed = new Set([
        'contentScriptLoaded',
        'textSelected',
        'translate',
        'updateSettings',
        'consumeSelectionSnapshot',
    ]);
    if (!allowed.has(action)) {
        return { ok: false, error: 'unsupported_action' };
    }

    if (action === 'textSelected') {
        if (message.restored !== undefined && typeof message.restored !== 'boolean') {
            return { ok: false, error: 'invalid_restore_flag' };
        }
        if (!Number.isInteger(sender.tab?.id)) {
            return { ok: false, error: 'missing_tab_context' };
        }
        if (sender.frameId !== undefined && sender.frameId !== 0) {
            return { ok: false, error: 'unsupported_frame_context' };
        }
    }

    return { ok: true, action };
}

function shouldAttach2000NlBearer(url) {
    try {
        const parsed = new URL(url);
        if (parsed.origin !== 'https://app.2000nl.app') return false;
        return parsed.pathname.startsWith('/api/platform/v1/') ||
            parsed.pathname.startsWith('/api/connect/');
    } catch (_error) {
        return false;
    }
}

function boundText(value, maxLength) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > maxLength ? text.slice(0, maxLength) : text;
}

module.exports = {
    PONTIX_MESSAGE_VERSION,
    PONTIX_SELECTION_TTL_MS,
    PONTIX_SECRET_STORAGE_KEYS,
    boundedSelectionSnapshot,
    extractLocalSecrets,
    isSelectionFresh,
    redactForLog,
    sanitizeSettingsForSync,
    shouldAttach2000NlBearer,
    validateInternalMessage,
    validUuid,
};
