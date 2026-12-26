// One chooser per exact meaning. All data access and ownership checks stay in the worker.
function attachCollectionChooser({ parent, entry, binding, command, isCurrent }) {
    if (!binding || entry?.canCollect !== true || entry.matchRelation !== 'exact' ||
        ![entry.ownerId, entry.entryId, entry.languageCode].every(value => typeof value === 'string' && value.trim())) return;

    const { ownerId, languageCode, entryId } = entry;
    const membership = new Set(entry.collectionIds || []);
    let busy = false;
    let collections = [];
    let truncated = false;

    function append(container, tag, label = '', className = '') {
        const node = document.createElement(tag);
        node.textContent = label;
        node.className = className;
        container.append(node);
        return node;
    }

    function button(container, label, onClick, className = 'secondary-button') {
        const element = append(container, 'button', label, className);
        element.type = 'button';
        element.addEventListener('click', () => {
            if (!busy && isCurrent() && root.contains(element)) onClick();
        });
        return element;
    }

    const root = append(parent, 'div', '', 'collection-chooser');
    const toggle = button(root, 'Add to collection', () => {
        body.hidden = !body.hidden;
        toggle.setAttribute('aria-expanded', String(!body.hidden));
        toggle.textContent = body.hidden ? 'Add to collection' : 'Close collections';
        fields.replaceChildren();
        status.textContent = '';
        if (!body.hidden) load();
    });
    toggle.setAttribute('aria-expanded', 'false');
    const body = append(root, 'div');
    body.hidden = true;
    const status = append(body, 'div');
    status.setAttribute('role', 'status');
    const fields = append(body, 'fieldset');
    fields.setAttribute('aria-label', 'Private collections');
    body.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !busy) {
            event.preventDefault();
            toggle.click();
            toggle.focus();
        }
    });

    async function run(action, payload, pending, fallback, accept) {
        busy = true;
        toggle.disabled = fields.disabled = true;
        status.textContent = pending;
        let reply;
        try {
            reply = await command(action, { ownerId, languageCode, ...payload });
        } catch {
            // An unconfirmed write must never be replayed automatically.
        } finally {
            busy = false;
            toggle.disabled = fields.disabled = false;
        }
        if (!isCurrent()) return;
        status.textContent = '';
        if (reply?.success && reply.result && accept(reply.result)) return;
        const messages = {
            duplicate_user_list: 'That name is in use. Choose another or reopen your collections.',
            invalid_collection_name: 'Enter a name of up to 100 characters.',
            collection_unavailable: 'This collection is unavailable. Reopen your collections.',
            collection_audience_confirmation_required: 'Sharing changed. Choose a private collection.',
            stale_selection: 'Select the text again on the original page.',
            entry_unavailable: 'Look up this meaning again.',
            '2000nl_session_changed': 'The account changed. Look up this meaning again.',
            missing_2000nl_session: 'Sign in to 2000NL and look up this meaning again.',
        };
        status.textContent = messages[reply?.error] || fallback;
        if (reply?.error !== 'duplicate_user_list' && reply?.error !== 'invalid_collection_name') {
            fields.replaceChildren();
        }
    }

    function load() {
        run('platformCollections', {}, 'Loading collections…', 'Could not load collections. Close and reopen to try again.', data => {
            if (!Array.isArray(data.collections)) return false;
            collections = data.collections;
            truncated = data.truncated;
            choose();
            return true;
        });
    }

    function choose(selectedId) {
        fields.replaceChildren();
        status.textContent = '';
        if (truncated) append(fields, 'div', 'Only some collections are shown. See all in 2000NL.');
        if (collections.length) {
            const label = append(fields, 'label', 'Private collection');
            const select = append(label, 'select');
            for (const list of collections) {
                const detail = membership.has(list.id) ? 'In collection' : list.itemCount;
                const option = append(select, 'option', list.name + ' · ' + detail);
                option.value = list.id;
            }
            select.value = selectedId || collections.find(list => membership.has(list.id))?.id || collections[0].id;
            const target = append(fields, 'div');
            select.addEventListener('change', () => {
                status.textContent = '';
                showTarget(target, select.value);
            });
            showTarget(target, select.value);
        } else if (!truncated) {
            append(fields, 'div', 'No private collections for this language yet.');
        }
        button(fields, 'New collection', () => create(fields.querySelector('select')?.value), 'text-button');
    }

    function showTarget(target, listId) {
        target.replaceChildren();
        if (membership.has(listId)) {
            append(target, 'div', 'In this collection');
            const link = append(target, 'a', 'Open in 2000NL');
            const url = new URL('https://app.2000nl.app/?destination=statistics&view=words&goal=personal');
            url.searchParams.set('topic', listId);
            link.href = url.href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            append(target, 'small', 'If the collection is missing, switch your study language to ' + languageCode.toUpperCase() + ' in 2000NL.');
            link.addEventListener('click', event => {
                if (!isCurrent() || !root.contains(link)) event.preventDefault();
            });
            return;
        }
        button(target, 'Add this meaning', () => {
            run('platformAddToCollection', { entryId, listId, sourceBinding: binding },
                'Adding…', 'Could not confirm the change. Look up the word to check membership.', data => {
                    if (data.entryId !== entryId || data.listId !== listId) return false;
                    membership.add(listId);
                    choose(listId);
                    status.textContent = 'Meaning added.';
                    return true;
                });
        }, 'primary-button');
    }

    function create(previousId) {
        fields.replaceChildren();
        status.textContent = '';
        const label = append(fields, 'label', 'Private collection name');
        const input = append(label, 'input');
        input.maxLength = 100;
        input.value = 'From Pontix · ' + languageCode.toUpperCase();
        button(fields, 'Create private collection', () => {
            const name = input.value.trim();
            if (!name || name.length > 100 || /[\u0000-\u001f\u007f]/.test(name)) {
                status.textContent = 'Enter a name of up to 100 characters.';
                input.focus();
                return;
            }
            run('platformCreateCollection', { name, sourceBinding: binding },
                'Creating…', 'Could not confirm creation. Reopen your collections to check.', data => {
                    if (!data.listId || data.name !== name || collections.some(list => list.id === data.listId)) return false;
                    collections.unshift({ id: data.listId, name, itemCount: 0 });
                    choose(data.listId);
                    status.textContent = 'Collection created. Add this meaning when ready.';
                    return true;
                });
        }, 'primary-button');
        button(fields, 'Cancel', () => {
            choose(previousId);
            fields.querySelector('select, button').focus();
        }, 'text-button');
        input.focus();
        input.select();
    }
}
