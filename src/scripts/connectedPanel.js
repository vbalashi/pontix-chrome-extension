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

    // Each operation replaces only its own answer for the current selection.
    // The latest requested answer stays next to the controls, above earlier ones.
    const answers = {
        platformTextTranslation: document.createElement('section'),
        platformLookup: document.createElement('section'),
        platformSearch: document.createElement('section'),
        platformCardDraft: document.createElement('section'),
    };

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
        for (const button of result.querySelectorAll('[data-connect-action]')) button.disabled = unavailable;
        for (const chooser of result.querySelectorAll('.collection-chooser')) chooser.inert = unavailable;
    }

    function resetResult() {
        revision++;
        clearTimeout(retryTimer);
        working = false;
        result.replaceChildren();
        for (const answer of Object.values(answers)) answer.replaceChildren();
        updateControls();
    }

    function showSession(session) {
        const next = session?.connected === true;
        if (connected !== next) resetResult();
        connected = next;
        status.textContent = connected ? '' : 'Look up words, translate in context and add cards to your training.';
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

    function sectionFor(parent, headword, partOfSpeech) {
        const section = document.createElement('div');
        section.className = 'connect-entry';
        parent.append(section);
        if (headword) {
            const header = document.createElement('div');
            header.className = 'connect-entry-header';
            section.append(header);
            appendText(header, 'strong', headword);
            appendText(header, 'small', partOfSpeech);
        }
        return section;
    }

    function actionButton(parent, operation, label, onClick) {
        const button = appendText(parent, 'button', label, 'secondary-button');
        button.type = 'button';
        button.dataset.connectAction = operation === 'train' ? 'learn' : operation;
        button.addEventListener('click', () => {
            if (result.contains(button)) onClick();
        });
        return button;
    }

    function lookupFields() {
        return { query: selection, languageCode: language, ...(context && { contextText: context }) };
    }

    function showError(response, destination, fallback) {
        if (response?.status === 401 || ['missing_2000nl_session', 'missing_refresh_token', 'invalid_grant'].includes(response?.error)) {
            showSession(null);
            status.textContent = 'Your 2000NL session has ended. Sign in again.';
        } else if (response?.error === '2000nl_session_changed') {
            resetResult();
            answers.platformLookup.textContent = 'The connected account has changed. Look up the word again.';
            result.prepend(answers.platformLookup);
        } else {
            const messages = {
                stale_selection: 'Select the text again on the original page.',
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
            for (const node of result.querySelectorAll('[data-connect-action], .collection-chooser')) node.remove();
            feedback.textContent = confirmation;
            const refreshed = await command('platformLookup', lookupFields());
            if (ownerRevision !== revision) return;
            if (refreshed?.success && Array.isArray(refreshed.result?.items)) {
                answers.platformCardDraft.remove();
                answers.platformCardDraft.replaceChildren();
                const dictionary = answers.platformLookup;
                dictionary.replaceChildren();
                result.prepend(dictionary);
                appendText(dictionary, 'p', confirmation, 'connect-feedback');
                renderEntries(refreshed.result.items);
            } else {
                showError(refreshed, feedback, confirmation + ' Look up the word again to refresh the entry.');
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

    function collectionOptions(section, entry) {
        const ownerRevision = revision;
        const isCurrent = () => connected && !authBusy && ownerRevision === revision && result.contains(section);
        attachCollectionChooser({
            parent: section, entry, binding, isCurrent,
            async command(action, fields) {
                if (!isCurrent() || working) return { success: false };
                working = true;
                updateControls();
                try {
                    const response = await command(action, fields);
                    if (isCurrent() && (response?.status === 401 ||
                        ['2000nl_session_changed', 'missing_2000nl_session', 'missing_refresh_token', 'invalid_grant'].includes(response?.error))) {
                        showError(response, section, 'Reconnect to 2000NL.');
                    }
                    return response;
                } finally {
                    if (ownerRevision === revision) {
                        working = false;
                        updateControls();
                    }
                }
            },
        });
    }

    function renderEntries(items) {
        const dictionary = answers.platformLookup;
        if (!items.length) appendText(dictionary, 'p', 'No dictionary entries found. Try drafting a card.');
        const labels = { train: 'Start learning', save: 'Save to my dictionary', remember: 'Remember', forgot: 'Forgot' };
        const confirmations = { save: 'Saved to your dictionary.', train: 'Added to training.', remember: 'Remember recorded.', forgot: 'Forgot recorded.' };
        // Share a heading only for exact senses from the same dictionary. Keep
        // each entry's buttons bound to its own server-supplied capabilities.
        const first = items[0];
        const sameWord = items.length > 1 && items.every(entry =>
            entry.matchRelation === 'exact' && entry.headword === first.headword &&
            entry.partOfSpeech === first.partOfSpeech && entry.dictionaryName === first.dictionaryName);
        for (const [index, entry] of items.entries()) {
            const showHeading = !sameWord || index === 0;
            const section = sectionFor(dictionary, showHeading ? entry.headword : '', entry.partOfSpeech);
            if (showHeading) appendText(section, 'small', entry.dictionaryName, 'connect-entry-label');
            if (sameWord) appendText(section, 'small', 'Meaning ' + (index + 1) + ' of ' + items.length, 'connect-sense');
            appendText(section, 'p', entry.headwordTranslation, 'connect-headword-translation');
            appendText(section, 'p', entry.definition, 'connect-definition');
            appendText(section, 'p', entry.definitionTranslation, 'connect-meaning-translation');
            if (!entry.entryId || !entry.ownerId || entry.matchRelation !== 'exact' || !Array.isArray(entry.actions)) continue;
            const actions = document.createElement('div');
            actions.className = 'connect-entry-actions';
            actions.setAttribute('role', 'group');
            const meaning = sameWord ? ', meaning ' + (index + 1) : '';
            actions.setAttribute('aria-label', entry.headword + meaning);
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
            if (binding && entry.canCollect) collectionOptions(section, entry);
            if (!binding && (entry.actions.length || entry.canCollect)) feedback.textContent = 'Select text on a supported page to use learning actions.';
        }
    }

    function renderTranslation(data) {
        const translation = answers.platformTextTranslation;
        appendText(translation, 'strong', 'In context', 'connect-entry-label');
        appendText(translation, 'p', data.translatedText, 'connect-translation');
        appendText(translation, 'p', data.translatorComment, 'connect-help');
        if (data.literalTranslatedText) {
            const literal = document.createElement('details');
            literal.className = 'connect-literal';
            appendText(literal, 'summary', 'Literal');
            appendText(literal, 'p', data.literalTranslatedText);
            translation.append(literal);
        } else {
            appendText(translation, 'p', 'Literal translation unavailable.', 'connect-help');
        }
    }

    function renderDraft(data) {
        const preview = answers.platformCardDraft;
        appendText(preview, 'strong', 'AI draft · Check before saving', 'connect-entry-label');
        const section = sectionFor(preview, data.headword, data.partOfSpeech);
        appendText(section, 'p', data.definition, 'connect-definition');
        appendText(section, 'p', data.example, 'connect-example');
        appendText(section, 'p', data.notes, 'connect-help');
        const feedback = document.createElement('p');
        const ownerRevision = revision;
        actionButton(section, 'save', 'Save to my dictionary', () => {
            saveAction('platformSaveDraft', { draft: data.draft }, feedback, ownerRevision, 'Card saved to your dictionary.');
        });
        section.append(feedback);
    }

    function renderExamples(items) {
        const examples = answers.platformSearch;
        appendText(examples, 'strong', 'Examples', 'connect-entry-label');
        if (!items.length) appendText(examples, 'p', 'No examples or expressions found.');
        for (const item of items) {
            appendText(examples, 'strong', item.headword);
            appendText(examples, 'p', item.text, 'connect-example');
        }
    }

    async function requestResult(action, fields, requestRevision, attempt = 0) {
        if (requestRevision !== revision) return;
        const answer = answers[action];
        try {
            const response = await command(action, fields);
            if (requestRevision !== revision) return;
            const data = response?.result;
            if (!response?.success) {
                showError(response, answer, '2000NL could not complete this request. Try again.');
            } else if (action === 'platformTextTranslation' && data.status === 'pending') {
                const delay = data.retryAfterMs;
                if (attempt < 3 && Number.isFinite(delay) && delay >= 0 && delay <= 15000) {
                    answer.textContent = '2000NL is preparing your translation…';
                    retryTimer = setTimeout(() => requestResult(action, fields, requestRevision, attempt + 1), Math.max(300, delay));
                    return;
                }
                answer.textContent = 'Translation is still being prepared. Try again later.';
            } else {
                answer.replaceChildren();
                if (action === 'platformLookup') renderEntries(data.items);
                if (action === 'platformSearch') renderExamples(data.items);
                if (action === 'platformCardDraft') renderDraft(data);
                if (action === 'platformTextTranslation') renderTranslation(data);
            }
        } catch {
            if (requestRevision !== revision) return;
            answer.textContent = 'Could not reach 2000NL. Try again.';
        }
        working = false;
        updateControls();
    }

    function run(action, fields, progress) {
        if (!connected || working || authBusy || !selection) return;
        const answer = answers[action];
        answer.textContent = progress;
        result.prepend(answer);
        // The examples and draft controls can sit below a long dictionary entry.
        // Reveal the new answer without moving focus out of the reader.
        const pane = result.closest('.page-content');
        if (pane && result.getBoundingClientRect().top < pane.getBoundingClientRect().top) {
            pane.scrollTop += result.getBoundingClientRect().top - pane.getBoundingClientRect().top;
        }
        working = true;
        updateControls();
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
