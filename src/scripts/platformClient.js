import { shouldAttach2000NlBearer, validUuid } from './security.js';
import { freezeActionEnvelope } from './sourceBinding.js';

export const PONTIX_2000NL_SESSION_KEY = 'pontix2000nlConnectSession';
export const PONTIX_2000NL_PENDING_CONNECT_KEY = 'pontix2000nlPendingConnect';
export const DEFAULT_2000NL_BASE_URL = 'https://app.2000nl.app';
export const DEFAULT_2000NL_CLIENT_ID = 'pontix_chrome';

const PLATFORM_ACTIONS_PATH = '/api/platform/v1/actions';
const PLATFORM_LOOKUP_PATH = '/api/platform/v1/lookup';
const CONNECT_TOKEN_PATH = '/api/connect/token';
const CONNECT_REVOKE_PATH = '/api/connect/revoke';
const CONNECT_AUTHORIZE_PATH = '/connect/authorize';
const DEFAULT_SCOPES = ['platform:read', 'platform:write', 'offline_access'];
const ACCESS_TOKEN_REFRESH_SKEW_SECONDS = 60;
// The service worker owns Connect. Share coordination across its callers, while
// persistent local storage remains authoritative after worker recreation.
const sessionCoordinators = new WeakMap();
const sessionWithoutStorage = {};
function coordinator(storage) {
    const owner = storage || sessionWithoutStorage;
    if (!sessionCoordinators.has(owner)) {
        sessionCoordinators.set(owner, { generation: 0, refreshes: new Map(), writes: Promise.resolve() });
    }
    return sessionCoordinators.get(owner);
}
function sessionWrite(state, operation) {
    const pending = state.writes.then(operation);
    state.writes = pending.catch(() => {});
    return pending;
}
function sessionChanged() { return { success: false, error: '2000nl_session_changed' }; }
async function currentSession(params) {
    return params.storage?.get ? load2000NlSession(params.storage) : params.session || null;
}
function sameSession(left, right) {
    return left?.access_token === right?.access_token && left?.refresh_token === right?.refresh_token;
}

const MUTATION_ACTIONS = new Set([
    'start-learning',
    'mark-known',
    'mark-unknown',
    'review-card',
]);

export async function start2000NlConnect(params = {}) {
    const identity = params.identity;
    if (!identity?.launchWebAuthFlow || !identity?.getRedirectURL) {
        return { success: false, error: 'identity_api_unavailable' };
    }
    const storage = params.storage;
    const stateOwner = coordinator(storage);
    const generation = ++stateOwner.generation;
    const baseUrl = normalizeBaseUrl(params.baseUrl || DEFAULT_2000NL_BASE_URL);
    const clientId = params.clientId || DEFAULT_2000NL_CLIENT_ID;
    const redirectUri = params.redirectUri || identity.getRedirectURL();
    const scopes = normalizeScopes(params.scopes);
    const state = params.state || cryptoRandomString(24);
    const codeVerifier = params.codeVerifier || cryptoRandomString(64);
    const authorizeUrl = await buildConnectAuthorizeUrl({
        baseUrl,
        clientId,
        redirectUri,
        scopes,
        state,
        codeVerifier,
    });

    const pendingStored = await sessionWrite(stateOwner, async () => {
        if (stateOwner.generation !== generation) return false;
        if (storage?.set) await storage.set({
            [PONTIX_2000NL_PENDING_CONNECT_KEY]: {
                baseUrl,
                clientId,
                redirectUri,
                scopes,
                state,
                codeVerifier,
                createdAt: Date.now(),
            },
        });
        return stateOwner.generation === generation;
    });
    if (!pendingStored) return sessionChanged();

    const redirectedTo = await identity.launchWebAuthFlow({
        url: authorizeUrl,
        interactive: params.interactive !== false,
    });
    if (stateOwner.generation !== generation) return sessionChanged();
    const redirect = new URL(redirectedTo);
    const expectedRedirect = new URL(redirectUri);
    if (redirect.origin !== expectedRedirect.origin || redirect.pathname !== expectedRedirect.pathname) {
        return { success: false, error: 'unexpected_connect_redirect' };
    }
    const error = redirect.searchParams.get('error');
    if (error) return { success: false, error };
    if (redirect.searchParams.get('state') !== state) {
        return { success: false, error: 'connect_state_mismatch' };
    }
    const code = redirect.searchParams.get('code');
    if (!code) return { success: false, error: 'missing_authorization_code' };

    const sessionResult = await exchangeAuthorizationCode({
        baseUrl,
        clientId,
        redirectUri,
        code,
        codeVerifier,
        fetchImpl: params.fetchImpl,
    });
    if (!sessionResult.success) return sessionResult;

    const committed = await sessionWrite(stateOwner, async () => {
        if (stateOwner.generation !== generation) return false;
        await store2000NlSession(storage, sessionResult.session);
        if (stateOwner.generation !== generation) return false;
        if (storage?.remove) await storage.remove(PONTIX_2000NL_PENDING_CONNECT_KEY);
        return stateOwner.generation === generation;
    });
    if (!committed) return sessionChanged();
    return { success: true, session: publicSessionState(sessionResult.session) };
}

export async function exchangeAuthorizationCode(params = {}) {
    return connectTokenRequest({
        baseUrl: params.baseUrl,
        fetchImpl: params.fetchImpl,
        body: {
            grant_type: 'authorization_code',
            client_id: params.clientId || DEFAULT_2000NL_CLIENT_ID,
            code: params.code,
            redirect_uri: params.redirectUri,
            code_verifier: params.codeVerifier,
        },
    });
}

export async function refresh2000NlSession(params = {}) {
    const state = coordinator(params.storage);
    const generation = state.generation;
    let session = await currentSession(params);
    if (state.generation !== generation) return sessionChanged();
    if (!session?.refresh_token) return { success: false, error: 'missing_refresh_token' };
    // A late caller may still hold the pre-rotation snapshot. Never submit it.
    if (params.session && !sameSession(params.session, session) && !shouldRefresh(session)) {
        return { success: true, session };
    }
    const clientId = params.clientId || session.client_id || DEFAULT_2000NL_CLIENT_ID;
    const key = `${normalizeBaseUrl(params.baseUrl)}:${clientId}`;
    const existing = state.refreshes.get(key);
    if (existing && existing.generation === generation) {
        const result = await existing.promise;
        if (state.generation !== generation) return sessionChanged();
        session = await currentSession(params);
        if (state.generation !== generation) return sessionChanged();
        return params.storage?.get && result.success && session ? { success: true, session } : result;
    }
    const flight = { generation };
    flight.promise = (async () => {
        // Re-read after entering the shared flight: a preceding rotation may
        // have committed while this caller's first storage read was suspended.
        const latest = await currentSession(params);
        if (state.generation !== generation) return sessionChanged();
        if (!latest?.refresh_token) return { success: false, error: 'missing_refresh_token' };
        if (!sameSession(latest, session) && !shouldRefresh(latest)) return { success: true, session: latest };
        session = latest;
        let refreshed;
        try {
            refreshed = await connectTokenRequest({
                baseUrl: params.baseUrl,
                fetchImpl: params.fetchImpl,
                body: { grant_type: 'refresh_token', client_id: clientId, refresh_token: session.refresh_token },
            });
        } catch (error) {
            if (state.generation !== generation) return sessionChanged();
            throw error;
        }
        return sessionWrite(state, async () => {
            if (state.generation !== generation) return sessionChanged();
            const stored = await currentSession(params);
            if (state.generation !== generation) return sessionChanged();
            if (!sameSession(stored, session)) return stored ? { success: true, session: stored } : sessionChanged();
            if (!refreshed.success) return refreshed;
            await store2000NlSession(params.storage, refreshed.session);
            if (state.generation !== generation) return sessionChanged();
            return { success: true, session: refreshed.session };
        });
    })();
    state.refreshes.set(key, flight);
    try { return await flight.promise; }
    finally { if (state.refreshes.get(key) === flight) state.refreshes.delete(key); }
}

export async function disconnect2000Nl(params = {}) {
    const storage = params.storage;
    const state = coordinator(storage);
    const generation = ++state.generation;
    const session = await currentSession(params);
    if (state.generation !== generation) return sessionChanged();
    // Clear locally before the network await. A slow revoke must neither
    // resurrect an old refresh nor remove a subsequent successful reconnect.
    await sessionWrite(state, async () => {
        if (state.generation === generation && storage?.remove) await storage.remove(PONTIX_2000NL_SESSION_KEY);
    });
    if (state.generation !== generation) return sessionChanged();
    if (!session?.refresh_token) return { success: true, disconnected: true };
    const baseUrl = normalizeBaseUrl(params.baseUrl || DEFAULT_2000NL_BASE_URL);
    const response = await params.fetchImpl(`${baseUrl}${CONNECT_REVOKE_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            client_id: params.clientId || session.client_id || DEFAULT_2000NL_CLIENT_ID,
            refresh_token: session.refresh_token,
        }),
    });
    if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        return { success: false, error: payload?.error || 'disconnect_failed', status: response.status };
    }
    return { success: true, disconnected: true };
}

export async function get2000NlSessionState(params = {}) {
    const session = await load2000NlSession(params.storage);
    return { success: true, session: publicSessionState(session) };
}

export async function postPlatformQuery(params, path, body, failureCode) {
    return requestPlatform(params, path, 'POST', body, failureCode);
}

export async function getReaderAccess(params) {
    return requestPlatform(params, '/api/platform/v1/reader-access', 'GET', undefined, 'access_unavailable');
}

export async function getCollectionPage(params, languageCode, cursor) {
    const query = new URLSearchParams({ languageCode, limit: '100' });
    if (cursor) query.set('cursor', JSON.stringify(cursor));
    return requestPlatform(params, '/api/platform/v1/collections?' + query, 'GET', undefined, 'collections_failed');
}

export async function getPanelEntry(params, entryId) {
    if (!validUuid(entryId)) return { success: false, error: 'invalid_entry_id' };
    return requestPlatform(params, '/api/platform/v1/entries/' + entryId, 'GET', undefined, 'entry_unavailable');
}

async function requestPlatform(params, path, method, body, failureCode) {
    const state = coordinator(params.storage);
    const generation = state.generation;
    const sessionResult = await getValid2000NlSession(params);
    if (!sessionResult.success) return sessionResult;
    if (state.generation !== generation) return sessionChanged();
    if (params.expectedUserId && sessionResult.session.user?.id !== params.expectedUserId) return sessionChanged();
    const url = normalizeBaseUrl(params.baseUrl) + path;
    if (!shouldAttach2000NlBearer(url)) {
        return { success: false, error: 'platform_route_not_allowlisted' };
    }
    // A refresh or a collection preflight can outlive the selected document.
    if (params.requiredBinding && !await params.isCurrentBinding(params.requiredBinding)) {
        return { success: false, error: 'stale_selection' };
    }
    if (state.generation !== generation) return sessionChanged();
    const response = await params.fetchImpl(url, {
        method,
        ...(method === 'GET' && { cache: 'no-store' }),
        redirect: 'error',
        headers: {
            ...(method === 'POST' && { 'Content-Type': 'application/json' }),
            Authorization: `Bearer ${sessionResult.session.access_token}`,
        },
        ...(method === 'POST' && { body: JSON.stringify(body) }),
    });
    const payload = await response.json().catch(() => null);
    if (state.generation !== generation) return sessionChanged();
    if (!response.ok || !payload) {
        const error = typeof payload?.error === 'string' && /^[a-z0-9_]{1,80}$/.test(payload.error)
            ? payload.error : failureCode;
        return { success: false, error, status: response.status };
    }
    return params.includeAccount
        ? { success: true, result: payload, accountId: sessionResult.session.user?.id }
        : { success: true, result: payload };
}

export async function performPlatformLookup(params = {}) {
    return postPlatformQuery(params, PLATFORM_LOOKUP_PATH, {
        query: params.query,
        languageCode: params.languageCode || undefined,
        contextText: params.contextText || '',
        intent: params.intent || 'dictionary-lookup',
        includeUserState: params.includeUserState !== false,
        includeTranslations: params.includeTranslations !== false,
    }, 'platform_lookup_failed');
}

// The platform may use the first built-in article translation in the
// summary when no account translation is ready. It has no target tag.
export function readingMeaning(item, target) {
    const content = item.entry.content || {};
    const metadata = item.translation || content.translation;
    const code = value => typeof value === 'string' ? value.toLowerCase().split(/[-_]/)[0] : '';
    const accountLanguage = code(metadata?.targetLanguageCode);
    const translationLanguage = metadata?.status === 'ready' ? accountLanguage : '';
    const translations = Object.entries(content.meanings?.[0]?.translations || {}).map(([key, value]) => [
        code(key), (Array.isArray(value) ? value : [value]).filter(v => typeof v === 'string').join('; '),
    ]);
    const summary = content.summary || {};
    const builtIn = translations.find(([, value]) => value && value === summary.definitionTranslation);
    const definitionLanguage = builtIn?.[0] || translationLanguage;
    const nativeTranslation = translations.find(([language]) => language === target)?.[1] || '';
    const translated = translationLanguage === target;
    const text = value => typeof value === 'string' ? value.trim().slice(0, 8000) : '';
    const label = (translated && text(content.headwordTranslation)) || text(nativeTranslation);
    const description = definitionLanguage === target ? text(summary.definitionTranslation) : '';
    return {
        personal: item.dictionary?.kind === 'user' && item.availableActions?.includes('update-user-entry') === true,
        accountLanguage, translationLanguage,
        definitionLanguage, nativeTranslation, label, description,
        example: text(summary.example),
        exampleTranslation: translated ? text(summary.exampleTranslation) : '',
    };
}

export async function lookupPanelDictionary(params) {
    const response = await performPlatformLookup({ ...params, includeUserState: true, includeAccount: true });
    if (!response.success) return response;
    const items = response.result.items;
    if (!Array.isArray(items)) return { success: false, error: 'invalid_lookup_response' };
    // Skipping a malformed row can turn an incomplete lookup into an offer to create a duplicate.
    if (params.readingTarget && items.some(item => !validUuid(item?.entry?.id) ||
        typeof item.entry.headword !== 'string' || !item.entry.headword.trim() ||
        !/^[a-z]{2,3}$/.test(item.entry.languageCode || '') ||
        (params.languageCode && item.entry.languageCode !== params.languageCode) ||
        typeof item.match?.relation !== 'string' || !item.match.relation)) {
        return { success: false, error: 'invalid_lookup_response' };
    }
    const text = value => typeof value === 'string' ? value : '';
    return {
        success: true,
        result: {
            items: items.filter(item => typeof item?.entry?.headword === 'string').map(item => {
                const { entry, dictionary, match } = item;
                const capability = item.cardCapabilitiesByType?.['word-to-definition'];
                const canCollect = match?.relation === 'exact' && validUuid(entry.id) &&
                    Array.isArray(item.availableActions) && item.availableActions.includes('add-to-list');
                const actions = [];
                if (item.availableActions?.includes('copy-to-user-dictionary') && dictionary?.kind !== 'user') actions.push('save');
                if (capability?.actions?.includes('start-learning')) actions.push('train');
                if (capability?.actions?.includes('review-card')) {
                    if (capability.reviewResults?.includes('success')) actions.push('remember');
                    if (capability.reviewResults?.includes('fail')) actions.push('forgot');
                }
                return {
                    entryId: text(entry.id), ownerId: text(response.accountId), languageCode: text(entry.languageCode),
                    matchRelation: text(match?.relation), actions,
                    ...(canCollect && {
                        canCollect: true,
                        collectionIds: Array.isArray(item.listMemberships) ? item.listMemberships
                            .filter(list => list?.kind === 'user' && validUuid(list.id))
                            .map(list => list.id) : [],
                    }),
                    ...(params.readingTarget && readingMeaning(item, params.readingTarget)),
                    ...(text(dictionary?.name) && { dictionaryName: dictionary.name }),
                    headword: entry.headword, partOfSpeech: text(entry.partOfSpeech),
                    definition: text(entry.content?.summary?.definition),
                    definitionTranslation: text(entry.content?.summary?.definitionTranslation),
                    headwordTranslation: text(entry.content?.headwordTranslation),
                };
            }),
        },
    };
}

export async function translatePlatformText(params) {
    const response = await postPlatformQuery(params, '/api/platform/v1/text-translation', {
        text: params.text,
        contextText: params.contextText || undefined,
        targetLanguageCode: params.targetLanguageCode,
        sourceLanguageCode: params.sourceLanguageCode || 'auto',
        purpose: 'pontix-phrase',
    }, 'platform_translation_failed');
    if (!response.success) return response;
    const { status, translatedText, retryAfterMs } = response.result;
    if (status === 'ready' && typeof translatedText === 'string' && translatedText.trim()) {
        const { literalTranslatedText, translatorComment } = response.result;
        return { success: true, result: {
            status, translatedText,
            ...(response.result.discussion === 'v1' && { discussion: true }),
            ...(typeof literalTranslatedText === 'string' && literalTranslatedText.trim() ? { literalTranslatedText } : {}),
            ...(typeof translatorComment === 'string' && translatorComment.trim() ? { translatorComment } : {}),
        } };
    }
    if (status === 'pending' && Number.isSafeInteger(retryAfterMs) && retryAfterMs > 0) {
        return { success: true, result: { status, retryAfterMs } };
    }
    return { success: false, error: 'invalid_translation_response' };
}

export function createPlatformActionRequest(params = {}) {
    const binding = params.sourceBinding;
    if (!binding || typeof binding !== 'object') {
        return { ok: false, error: 'missing_source_binding' };
    }

    const action = normalizeAction(params);
    if (!MUTATION_ACTIONS.has(action.action)) {
        return { ok: false, error: 'unsupported_platform_action' };
    }
    if (!action.entryId || !action.cardTypeId) {
        return { ok: false, error: 'missing_card_reference' };
    }

    const envelope = freezeActionEnvelope(binding, action);
    return {
        ok: true,
        request: Object.freeze({
            clientEventId: envelope.clientEventId,
            action: envelope.action,
            result: envelope.result,
            entryId: envelope.entryId,
            cardTypeId: envelope.cardTypeId,
            sourceContext: envelope.sourceContext,
        }),
    };
}

export async function performPlatformAction(params = {}) {
    const sessionResult = await getValid2000NlSession(params);
    if (!sessionResult.success) return sessionResult;
    const built = createPlatformActionRequest(params.request || {});
    if (!built.ok) {
        return { success: false, error: built.error };
    }

    const baseUrl = normalizeBaseUrl(params.baseUrl || DEFAULT_2000NL_BASE_URL);
    const url = `${baseUrl}${PLATFORM_ACTIONS_PATH}`;
    const headers = { 'Content-Type': 'application/json' };
    if (shouldAttach2000NlBearer(url)) {
        headers.Authorization = `Bearer ${sessionResult.session.access_token}`;
    } else {
        return { success: false, error: 'platform_route_not_allowlisted' };
    }

    const response = await params.fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(built.request),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        return {
            success: false,
            error: payload?.error || 'platform_action_failed',
            status: response.status,
            detail: payload?.detail,
        };
    }
    return { success: true, result: payload, request: built.request };
}

export async function buildConnectAuthorizeUrl(params = {}) {
    const baseUrl = normalizeBaseUrl(params.baseUrl || DEFAULT_2000NL_BASE_URL);
    const redirectUri = params.redirectUri;
    const state = params.state;
    const codeVerifier = params.codeVerifier;
    if (!redirectUri || !state || !codeVerifier) {
        throw new Error('missing_connect_authorize_params');
    }
    const codeChallenge = params.codeChallenge || await pkceChallenge(codeVerifier);
    const url = new URL(`${baseUrl}${CONNECT_AUTHORIZE_PATH}`);
    url.searchParams.set('client_id', params.clientId || DEFAULT_2000NL_CLIENT_ID);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', normalizeScopes(params.scopes).join(' '));
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
}

async function getValid2000NlSession(params = {}) {
    const state = coordinator(params.storage);
    const generation = state.generation;
    const session = await currentSession(params);
    if (state.generation !== generation) return sessionChanged();
    if (!session?.access_token) return { success: false, error: 'missing_2000nl_session' };
    if (!shouldRefresh(session)) return { success: true, session };
    if (!session.refresh_token) return { success: false, error: 'missing_refresh_token' };
    return refresh2000NlSession({ ...params, session });
}

async function connectTokenRequest(params = {}) {
    const baseUrl = normalizeBaseUrl(params.baseUrl || DEFAULT_2000NL_BASE_URL);
    const response = await params.fetchImpl(`${baseUrl}${CONNECT_TOKEN_PATH}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params.body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        return { success: false, error: payload?.error || 'connect_token_failed', status: response.status };
    }
    return {
        success: true,
        session: {
            ...payload,
            client_id: params.body.client_id,
            connected_at: new Date().toISOString(),
        },
    };
}

async function load2000NlSession(storage) {
    if (!storage?.get) return null;
    const result = await storage.get(PONTIX_2000NL_SESSION_KEY);
    return result?.[PONTIX_2000NL_SESSION_KEY] || null;
}

async function store2000NlSession(storage, session) {
    if (!storage?.set || !session) return;
    await storage.set({ [PONTIX_2000NL_SESSION_KEY]: session });
}

function publicSessionState(session) {
    if (!session?.access_token) return { connected: false };
    return {
        connected: true,
        expiresAt: session.expires_at || null,
        scope: session.scope || '',
        user: session.user ? { id: session.user.id, email: session.user.email || null } : null,
        clientId: session.client_id || DEFAULT_2000NL_CLIENT_ID,
    };
}

function shouldRefresh(session) {
    if (!session?.expires_at) return false;
    const nowSeconds = Math.floor(Date.now() / 1000);
    return Number(session.expires_at) - nowSeconds <= ACCESS_TOKEN_REFRESH_SKEW_SECONDS;
}

function normalizeAction(params = {}) {
    return {
        clientEventId: params.clientEventId,
        action: params.platformAction || params.learningAction || params.action,
        result: params.result || null,
        entryId: params.entryId,
        cardTypeId: params.cardTypeId,
    };
}

function normalizeBaseUrl(value) {
    return String(value || DEFAULT_2000NL_BASE_URL).replace(/\/+$/, '');
}

function normalizeScopes(value) {
    const scopes = Array.isArray(value) ? value : DEFAULT_SCOPES;
    return scopes.filter((scope) => DEFAULT_SCOPES.includes(scope));
}

async function pkceChallenge(verifier) {
    const bytes = new TextEncoder().encode(verifier);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return base64Url(new Uint8Array(digest));
}

function base64Url(bytes) {
    let binary = '';
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function cryptoRandomString(length) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const bytes = new Uint8Array(length);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}
