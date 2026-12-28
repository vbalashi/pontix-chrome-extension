import { getCollectionPage, lookupPanelDictionary, postPlatformQuery } from './platformClient.js';
import { validUuid } from './security.js';

const failure = error => ({ success: false, error });
const ACTIONS = '/api/platform/v1/actions';
const MAX_PAGES = 5;

// Catalog pages and cursors stay in the worker. Only display fields for explicitly
// private, owned destinations are projected. Names are never used as identities.
async function collections(params, { ownerId, languageCode }) {
    const rows = [];
    const seen = new Set();
    let cursor = null;
    let revision;
    for (let page = 0; page < MAX_PAGES; page++) {
        const reply = await getCollectionPage({ ...params, expectedUserId: ownerId }, languageCode, cursor);
        if (!reply.success) return reply;
        const data = reply.result;
        if (!Array.isArray(data.collections) || data.collections.length > 100 ||
            !Number.isSafeInteger(data.revision) || data.revision < 0 ||
            (page && data.revision !== revision)) return failure('invalid_collection_catalog');
        revision = data.revision;
        for (const list of data.collections) {
            if (!validUuid(list?.id) || seen.has(list.id)) return failure('invalid_collection_catalog');
            seen.add(list.id);
            if (list.ownership !== 'owned' || list.isShared !== false) continue;
            const { id, name, itemCount } = list;
            if (typeof name !== 'string' || name.length > 2000 || !name.trim() ||
                !Number.isSafeInteger(itemCount) || itemCount < 0) return failure('invalid_collection_catalog');
            rows.push({ id, name, itemCount });
        }
        if (data.nextCursor === null) break;
        const { id, key, scope } = data.nextCursor || {};
        if (data.collections.length !== 100 || id !== data.collections.at(-1).id ||
            typeof key !== 'string' || key.length > 1000 || typeof scope !== 'string' ||
            !/^[0-9a-f]{64}$/.test(scope)) return failure('invalid_collection_catalog');
        cursor = { id, key, scope };
        if (page === MAX_PAGES - 1) return { success: true, result: { collections: rows, truncated: true } };
    }
    return { success: true, result: { collections: rows, truncated: false } };
}

async function createCollection(params, { ownerId, languageCode, name, sourceBinding }) {
    const reply = await postPlatformQuery({ ...params, expectedUserId: ownerId, requiredBinding: sourceBinding },
        ACTIONS, { action: 'create-user-list', languageCode, name: name.trim() }, 'create_collection_failed');
    if (!reply.success) return reply;
    const { ok, action, listId, list } = reply.result;
    if (ok !== true || action !== 'create-user-list' || !validUuid(listId) || list?.id !== listId ||
        list.kind !== 'user' || list.name !== name.trim()) return failure('invalid_collection_receipt');
    return { success: true, result: { listId, name: list.name } };
}

async function addToCollection(params, { ownerId, languageCode, entryId, listId, sourceBinding }) {
    const request = { ...params, expectedUserId: ownerId, requiredBinding: sourceBinding };
    // Refresh the exact match without requesting translation or resending the sentence.
    const lookup = await lookupPanelDictionary({
        ...request, query: params.confirmedHeadword || sourceBinding.selectedText, languageCode, includeTranslations: false,
    });
    if (!lookup.success) return lookup;
    const item = lookup.result.items.find(entry => entry.entryId === entryId);
    if (!item?.canCollect || item.languageCode !== languageCode) return failure('entry_unavailable');

    // The catalog can change while the chooser is open. The server independently
    // guards against a concurrent share. Never attempt an audience confirmation.
    const catalog = await collections(request, { ownerId, languageCode });
    if (!catalog.success) return catalog;
    if (!catalog.result.collections.some(list => list.id === listId)) return failure('collection_unavailable');

    if (item.collectionIds?.includes(listId)) return { success: true, result: { entryId, listId, already: true } };

    // Membership is independent of study state. Never attach a page source,
    // a review grade or a start-learning action to this write.
    const reply = await postPlatformQuery(request, ACTIONS, { action: 'add-to-list', entryId, listId }, 'add_to_list_failed');
    if (!reply.success) return reply;
    const data = reply.result;
    if (data.ok !== true || data.action !== 'add-to-list' || data.entryId !== entryId ||
        data.listId !== listId) return failure('invalid_collection_receipt');
    return { success: true, result: { entryId, listId } };
}

export const collectionCommands = [
    ['platformCollections', collections],
    ['platformCreateCollection', createCollection],
    ['platformAddToCollection', addToCollection],
];
