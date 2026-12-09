// The panel owns user intent and presentation. Connect credentials stay in the worker.
function createConnectedPanel() {
    const byId = id => document.getElementById(id);
    const status = byId('connect-status');
    const signIn = byId('connect-sign-in');
    const signOut = byId('connect-sign-out');
    const lookup = byId('connect-lookup');
    const search = byId('connect-search');
    const translate = byId('connect-translate');
    const generate = byId('connect-generate');
    const result = byId('connect-result');

    let connected = false;
    let authBusy = true;
    let working = false;
    let selection = '';
    let context = '';
    let language = '';
    let binding = null;
    let revision = 0;
    let retryTimer;

    function command(action, fields = {}) {
        return chrome.runtime.sendMessage({ version: 1, action, ...fields });
    }

    function updateControls() {
        signIn.hidden = connected;
        signIn.disabled = authBusy;
        signOut.hidden = !connected;
        signOut.disabled = authBusy;
        const unavailable = !connected || authBusy || working || !selection;
        lookup.disabled = search.disabled = generate.disabled = unavailable || !language;
        translate.disabled = unavailable;
        byId('connect-language-hint').hidden = !connected || !selection || Boolean(language);
        for (const button of result.querySelectorAll('button')) button.disabled = unavailable;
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

    function appendText(parent, tag, text, className) {
        if (!text) return;
        const element = document.createElement(tag);
        element.textContent = text;
        if (className) element.className = className;
        parent.append(element);
        return element;
    }

    function sectionFor(headword, partOfSpeech) {
        const section = document.createElement('div');
        section.className = 'connect-entry';
        result.append(section);
        const header = document.createElement('div');
        header.className = 'connect-entry-header';
        section.append(header);
        appendText(header, 'strong', headword);
        appendText(header, 'small', partOfSpeech);
        return section;
    }

    function actionButton(parent, operation, label, onClick) {
        const button = appendText(parent, 'button', label, 'secondary-button');
        button.type = 'button';
        button.dataset.connectAction = operation === 'train' ? 'learn' : operation;
        button.addEventListener('click', onClick);
        return button;
    }

    function lookupFields() {
        return { query: selection, languageCode: language, ...(context && { contextText: context }) };
    }

    function showError(response, destination, fallback) {
        if (response?.status === 401 || ['missing_2000nl_session', 'missing_refresh_token', 'invalid_grant'].includes(response?.error)) {
            showSession(null);
            status.textContent = 'Your 2000NL session has ended. Sign in again.';
        } else {
            const messages = {
                stale_selection: 'Select the text again on the original page.',
                '2000nl_session_changed': 'The connected account has changed. Look up the word again.',
                translation_disabled: 'Choose a translation language in your 2000NL account settings.',
                personal_meaning_allowance_exhausted: 'Your personal dictionary allowance is full.',
                generated_entry_provider_not_configured: 'Card generation is unavailable on 2000NL.',
                duplicate_user_entry: 'This entry is already in your personal dictionary.',
            };
            destination.textContent = messages[response?.error] || ({
                403: 'Your 2000NL account does not have access to this action.',
                429: 'Too many requests. Try again later.',
            })[response?.status] || fallback;
        }
    }

    async function saveAction(action, fields, feedback, ownerRevision, confirmation) {
        if (!connected || working || ownerRevision !== revision) return;
        working = true;
        let saved = false;
        feedback.textContent = 'Saving…';
        updateControls();
        try {
            const response = await command(action, fields);
            if (ownerRevision !== revision) return;
            if (!response?.success || !response.result?.entryId) {
                showError(response, feedback, 'Could not confirm the change. Look up the word to check your dictionary.');
                return;
            }
            // Refresh capabilities after a confirmed write. Never replay the mutation to refresh the view.
            saved = true;
            for (const button of result.querySelectorAll('button')) button.remove();
            feedback.textContent = confirmation;
            const refreshed = await command('platformLookup', lookupFields());
            if (ownerRevision !== revision) return;
            if (refreshed?.success && Array.isArray(refreshed.result?.items)) {
                result.replaceChildren();
                appendText(result, 'p', confirmation, 'connect-feedback');
                renderEntries(refreshed.result.items);
            } else {
                feedback.textContent = confirmation + ' Look up the word again to refresh the entry.';
            }
        } catch {
            if (ownerRevision === revision) {
                feedback.textContent = saved
                    ? confirmation + ' Look up the word again to refresh the entry.'
                    : 'Could not confirm the change. Look up the word to check your dictionary.';
            }
        } finally {
            if (ownerRevision === revision) {
                working = false;
                updateControls();
            }
        }
    }

    function renderEntries(items) {
        if (!items.length) appendText(result, 'p', 'No dictionary entries found.');
        const labels = { save: 'Save to my dictionary', train: 'Add to training', remember: 'Remember', forgot: 'Forgot' };
        const confirmations = { save: 'Saved to your dictionary.', train: 'Added to training.', remember: 'Remember recorded.', forgot: 'Forgot recorded.' };
        for (const entry of items) {
            const section = sectionFor(entry.headword, entry.partOfSpeech);
            appendText(section, 'small', entry.dictionaryName, 'connect-entry-label');
            appendText(section, 'p', entry.headwordTranslation, 'connect-headword-translation');
            appendText(section, 'p', entry.definition);
            appendText(section, 'p', entry.definitionTranslation, 'connect-meaning-translation');
            if (!entry.entryId || !entry.ownerId || entry.matchRelation !== 'exact' || !Array.isArray(entry.actions)) continue;
            const actions = document.createElement('div');
            actions.className = 'connect-entry-actions';
            section.append(actions);
            const feedback = document.createElement('p');
            section.append(feedback);
            for (const operation of Object.keys(labels)) {
                if (!entry.actions.includes(operation) || !binding) continue;
                const fields = { entryId: entry.entryId, ownerId: entry.ownerId, operation, sourceBinding: binding, clientEventId: crypto.randomUUID() };
                const ownerRevision = revision;
                actionButton(actions, operation, labels[operation], () => {
                    saveAction('platformCardAction', fields, feedback, ownerRevision, confirmations[operation]);
                });
            }
            if (!binding && entry.actions.length) feedback.textContent = 'Select text on a supported page to use learning actions.';
        }
    }

    function renderTranslation(data) {
        appendText(result, 'strong', 'Literal', 'connect-entry-label');
        appendText(result, 'p', data.literalTranslatedText || 'Literal translation unavailable.');
        appendText(result, 'strong', 'In context', 'connect-entry-label');
        appendText(result, 'p', data.translatedText);
        appendText(result, 'p', data.translatorComment, 'connect-help');
    }

    function renderDraft(data) {
        const section = sectionFor(data.headword, data.partOfSpeech);
        appendText(section, 'small', 'Card preview', 'connect-entry-label');
        appendText(section, 'p', data.definition);
        appendText(section, 'p', data.example);
        appendText(section, 'p', data.notes, 'connect-help');
        const feedback = document.createElement('p');
        const ownerRevision = revision;
        actionButton(section, 'save', 'Save to my dictionary', () => {
            saveAction('platformSaveDraft', { draft: data.draft }, feedback, ownerRevision, 'Card saved to your dictionary.');
        });
        section.append(feedback);
    }

    function renderExamples(items) {
        if (!items.length) appendText(result, 'p', 'No examples or expressions found.');
        for (const item of items) {
            const section = sectionFor(item.headword);
            appendText(section, 'p', item.text);
        }
    }

    async function requestResult(action, fields, requestRevision, attempt = 0) {
        if (requestRevision !== revision) return;
        try {
            const response = await command(action, fields);
            if (requestRevision !== revision) return;
            const data = response?.result;
            if (!response?.success) {
                showError(response, result, '2000NL could not complete this request. Try again.');
            } else if (action === 'platformTextTranslation' && data.status === 'pending') {
                const delay = data.retryAfterMs;
                if (attempt < 3 && Number.isFinite(delay) && delay >= 0 && delay <= 15000) {
                    result.textContent = '2000NL is preparing your translation…';
                    retryTimer = setTimeout(() => requestResult(action, fields, requestRevision, attempt + 1), Math.max(300, delay));
                    return;
                }
                result.textContent = 'Translation is still being prepared. Try again later.';
            } else {
                result.replaceChildren();
                if (action === 'platformLookup') renderEntries(data.items);
                if (action === 'platformSearch') renderExamples(data.items);
                if (action === 'platformCardDraft') renderDraft(data);
                if (action === 'platformTextTranslation') renderTranslation(data);
            }
        } catch {
            if (requestRevision !== revision) return;
            result.textContent = 'Could not reach 2000NL. Try again.';
        }
        working = false;
        updateControls();
    }

    function run(action, fields, progress) {
        if (!connected || working || authBusy || !selection) return;
        resetResult();
        working = true;
        updateControls();
        result.textContent = progress;
        requestResult(action, fields, revision);
    }

    async function initialize() {
        signIn.addEventListener('click', () => updateSession('connect2000nl'));
        signOut.addEventListener('click', () => updateSession('disconnect2000nl'));
        lookup.addEventListener('click', () => run('platformLookup', lookupFields(), 'Looking up word…'));
        search.addEventListener('click', () => run('platformSearch', { query: selection, languageCode: language }, 'Searching examples…'));
        translate.addEventListener('click', () => run('platformTextTranslation', {
            text: selection, ...(context && { contextText: context }), ...(language && { sourceLanguageCode: language }),
        }, 'Translating…'));
        generate.addEventListener('click', () => run('platformCardDraft', {
            text: selection, contextText: context || selection, languageCode: language,
        }, 'Generating card preview…'));
        return updateSession('get2000nlSession');
    }

    function setSelection(text, sentence, languageCode, sourceBinding) {
        selection = text;
        context = sentence;
        language = languageCode;
        binding = sourceBinding || null;
        resetResult();
    }

    return { initialize, setSelection };
}
