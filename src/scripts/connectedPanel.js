// The panel owns user intent and presentation. Connect credentials stay in the worker.
function createConnectedPanel(onModeChange) {
    const byId = id => document.getElementById(id);
    const service = byId('translation-service');
    const status = byId('connect-status');
    const signIn = byId('connect-sign-in');
    const signOut = byId('connect-sign-out');
    const lookup = byId('connect-lookup');
    const translate = byId('connect-translate');
    const result = byId('connect-result');
    const preferenceKey = 'pontixTranslationService';

    let connected = false;
    let authBusy = true;
    let working = false;
    let selection = '';
    let context = '';
    let revision = 0;
    let retryTimer;

    function command(action, fields = {}) {
        return chrome.runtime.sendMessage({ version: 1, action, ...fields });
    }

    function personalProvidersEnabled() {
        return service.value === 'personal';
    }

    function updateControls() {
        byId('connect-panel').hidden = personalProvidersEnabled();
        byId('personal-providers').hidden = !personalProvidersEnabled();
        signIn.hidden = connected;
        signIn.disabled = authBusy;
        signOut.hidden = !connected;
        signOut.disabled = authBusy;
        lookup.disabled = translate.disabled = !connected || authBusy || working || !selection;
    }

    function resetResult() {
        revision++;
        clearTimeout(retryTimer);
        working = false;
        result.replaceChildren();
        updateControls();
    }

    function showSession(session) {
        const next = session?.connected === true;
        if (connected !== next) resetResult();
        connected = next;
        status.textContent = connected ? 'Connected to 2000NL' : 'Sign in for dictionary lookup and translation.';
    }

    async function updateSession(action) {
        authBusy = true;
        updateControls();
        if (action === 'connect2000nl') status.textContent = 'Complete sign-in in the 2000NL window…';
        if (action === 'disconnect2000nl') {
            resetResult();
            status.textContent = 'Disconnecting…';
        }
        try {
            const response = await command(action);
            if (action === 'disconnect2000nl') {
                // Local logout happens before remote revocation, even if the network fails.
                const current = await command('get2000nlSession');
                if (!current?.success) throw new Error();
                showSession(current.session);
                if (!response?.success && !connected) status.textContent = 'Disconnected locally. Server revocation could not be confirmed.';
            } else if (response?.success) {
                showSession(response.session);
            } else {
                status.textContent = action === 'connect2000nl'
                    ? 'Sign-in did not finish. You can try again.'
                    : 'Could not check the 2000NL connection.';
            }
        } catch {
            status.textContent = '2000NL connection unavailable. Please try again.';
        } finally {
            authBusy = false;
            updateControls();
        }
    }

    function renderEntries(items) {
        if (!items.length) {
            result.textContent = 'No dictionary entries found.';
            return;
        }
        result.replaceChildren();
        for (const entry of items) {
            const section = document.createElement('div');
            section.className = 'connect-entry';
            const title = document.createElement('strong');
            title.textContent = entry.headword;
            section.append(title);
            if (entry.partOfSpeech) {
                const part = document.createElement('small');
                part.textContent = entry.partOfSpeech;
                section.append(part);
            }
            for (const text of [entry.headwordTranslation, entry.definition, entry.definitionTranslation]) {
                if (!text) continue;
                const line = document.createElement('p');
                line.textContent = text;
                section.append(line);
            }
            result.append(section);
        }
    }

    async function requestResult(action, fields, requestRevision, attempt = 0) {
        if (requestRevision !== revision) return;
        try {
            const response = await command(action, fields);
            if (requestRevision !== revision) return;
            if (!response?.success) {
                if (response?.status === 401 || ['missing_2000nl_session', 'missing_refresh_token', 'invalid_grant'].includes(response?.error)) {
                    showSession(null);
                    status.textContent = 'Your 2000NL session has ended. Sign in again.';
                } else if (response?.status === 429) {
                    result.textContent = 'Too many requests. Try again later.';
                } else if (response?.error === 'translation_disabled') {
                    result.textContent = 'Choose a translation language in your 2000NL account settings.';
                } else {
                    result.textContent = '2000NL could not complete this request. Try again.';
                }
            } else if (action === 'platformLookup') {
                renderEntries(response.result.items);
            } else if (response.result.status === 'ready') {
                result.textContent = response.result.translatedText;
            } else if (response.result.status === 'pending') {
                const delay = response.result.retryAfterMs;
                if (attempt < 3 && Number.isFinite(delay) && delay >= 0 && delay <= 15000) {
                    result.textContent = '2000NL is preparing your translation…';
                    retryTimer = setTimeout(() => requestResult(action, fields, requestRevision, attempt + 1), Math.max(300, delay));
                    return;
                }
                result.textContent = 'Translation is still being prepared. Try again later.';
            } else {
                result.textContent = '2000NL returned an unreadable translation.';
            }
        } catch {
            if (requestRevision !== revision) return;
            result.textContent = 'Could not reach 2000NL. Try again.';
        }
        working = false;
        updateControls();
    }

    function run(action) {
        if (!connected || working || authBusy || !selection || personalProvidersEnabled()) return;
        resetResult();
        working = true;
        updateControls();
        const isLookup = action === 'platformLookup';
        const fields = isLookup ? { query: selection, languageCode: 'nl' } : { text: selection };
        if (context) fields.contextText = context;
        result.textContent = isLookup ? 'Looking up word…' : 'Translating…';
        requestResult(action, fields, revision);
    }

    async function initialize() {
        try {
            const prefs = await chrome.storage.local.get(preferenceKey);
            service.value = prefs[preferenceKey] === 'personal' ? 'personal' : '2000nl';
        } catch {
            service.value = '2000nl';
        }
        updateControls();
        service.addEventListener('change', () => {
            resetResult();
            onModeChange();
            chrome.storage.local.set({ [preferenceKey]: service.value }).catch(() => {
                status.textContent = 'Service preference could not be saved for next time.';
            });
        });
        signIn.addEventListener('click', () => updateSession('connect2000nl'));
        signOut.addEventListener('click', () => updateSession('disconnect2000nl'));
        lookup.addEventListener('click', () => run('platformLookup'));
        translate.addEventListener('click', () => run('platformTextTranslation'));
        updateSession('get2000nlSession');
    }

    function setSelection(text, sentence) {
        selection = text;
        context = sentence;
        resetResult();
    }

    return { initialize, personalProvidersEnabled, setSelection };
}
