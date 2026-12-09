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
    ['platformTextTranslation', ['text', 'contextText', 'targetLanguageCode']],
    ['platformAction', ['sourceBinding', 'clientEventId', 'platformAction', 'learningAction', 'result', 'entryId', 'cardTypeId']],
]);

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
    if (action === 'platformLookup' || action === 'platformTextTranslation') {
        const text = action === 'platformLookup' ? message.query : message.text;
        if (typeof text !== 'string' || !text.trim() || text.length > 2000 ||
            (message.contextText !== undefined && (typeof message.contextText !== 'string' || message.contextText.length > 4000))) {
            return { ok: false, error: 'invalid_selection' };
        }
        const language = action === 'platformLookup' ? message.languageCode : message.targetLanguageCode;
        if (language !== undefined && (typeof language !== 'string' || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i.test(language))) {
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
        if (parsed.origin !== 'https://2000.dilum.io') return false;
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
};
