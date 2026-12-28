import { controlLog } from "./readerLog.js";
import { validActionBinding, validUuid } from './security.js';
import {
    meaningTranslation,
    prepareArticle,
    recentArticle,
    translatedDraftOverlay,
    validArticleDraft,
} from './readerArticles.js';
import {
    getPanelEntry,
    getReaderAccess,
    lookupPanelDictionary,
    performPlatformLookup,
    translatePlatformText,
    postPlatformQuery,
} from './platformClient.js';
import { collectionCommands } from './panelCollectionClient.js';
import { panelCardCommands } from './panelCardClient.js';
import { analyzePhrase, validPhrase, parseAccountPhrase, maxAlignmentWords } from './phraseAnalysis.js';
import { providers, translatePersonal } from './readerProviders.js';

import { discuss, validDiscussion } from './readerDiscussion.js';

const lists = new Map(collectionCommands);
const fail = (error) => ({ success: false, error });
const bounded = (s, max) => typeof s === 'string' && s.trim() && s.length <= max;
const lang = (s) => typeof s === 'string' && /^[a-z]{2,3}$/.test(s);
const allowed = {
    diagnosticLog: ['operation'],
    readerAccess: ['ownerId'],
    basicTranslation: ['text', 'target'],
    accountTranslation: ['text', 'target', 'context', 'ownerId'],
    readingLookup: ['text', 'context', 'ownerId', 'target'],
    meaningTranslation: ['ownerId', 'entryId', 'target', 'observeOnly'],
    readerDiscussion: ['ownerId', 'text', 'context', 'start', 'translation', 'explanation', 'target', 'question', 'history'],
    accountPhrase: ['ownerId', 'text', 'targets', 'context', 'start'],
    phrase: ['text', 'targets', 'context', 'start'],
    recent: ['ownerId', 'entryId', 'target'],
    articleDraft: ['ownerId', 'headword', 'sourceBinding', 'context', 'target'],
    translate: ['provider', 'text', 'target', 'context', 'question'],
    add: ['ownerId', 'entryId', 'headword', 'sourceBinding', 'listId', 'learn'],
    generated: ['ownerId', 'headword', 'sourceBinding', 'draft', 'listId'],
    createFragment: ['ownerId', 'headword', 'sourceBinding', 'example', 'translation'],
    create: ['ownerId', 'headword', 'sourceBinding', 'definition', 'notes', 'listId'],
    grade: ['ownerId', 'entryId', 'headword', 'sourceBinding', 'operation'],
};
export function validReaderMessage(m, sender, id) {
    if (
        !id ||
        sender?.id !== id ||
        sender.url !== 'chrome-extension://' + id + '/html/sidebar.html' ||
        sender.frameId > 0 ||
        !m ||
        m.version !== 1 ||
        typeof m.action !== 'string' ||
        !Object.hasOwn(allowed, m.action)
    )
        return false;
    const fields = ['version', 'action', 'languageCode', ...allowed[m.action]];
    if (Object.keys(m).some((k) => !fields.includes(k))) return false;
    if (m.action === 'diagnosticLog')
        return m.languageCode === undefined && ['start', 'stop', 'clear'].includes(m.operation);
    if (m.action === 'readerAccess') return m.languageCode === undefined && Boolean(bounded(m.ownerId, 128));
    if (m.action === 'readerDiscussion') return validDiscussion(m);
    if (m.action === 'meaningTranslation')
        return Boolean(
            m.languageCode === undefined &&
                bounded(m.ownerId, 128) &&
                validUuid(m.entryId) &&
                lang(m.target) &&
                typeof m.observeOnly === 'boolean',
        );
    if (m.action === 'readingLookup' && m.target !== undefined && !lang(m.target)) return false;
    if (['basicTranslation', 'accountTranslation', 'readingLookup'].includes(m.action)) {
        if (!(lang(m.languageCode) || m.languageCode === 'auto') || !bounded(m.text, 2000)) return false;
        if (m.action !== 'readingLookup' && !lang(m.target)) return false;
        return (
            m.action === 'basicTranslation' || Boolean(bounded(m.ownerId, 128) && bounded(m.context, 4000))
        );
    }
    if (m.action === 'accountPhrase')
        return m.languageCode === undefined && Boolean(bounded(m.ownerId, 128)) && validPhrase(m);
    if (m.action === 'phrase') return m.languageCode === undefined && validPhrase(m);
    if (!lang(m.languageCode)) return false;
    if (m.action === 'translate')
        return Boolean(
            providers.includes(m.provider) &&
                bounded(m.text, 2000) &&
                lang(m.target) &&
                (m.context === undefined || bounded(m.context, 4000)) &&
                (m.question === undefined || (m.provider === 'openai' && bounded(m.question, 500))),
        );
    if (m.action === 'recent')
        return Boolean(
            bounded(m.ownerId, 128) && validUuid(m.entryId) && (m.target === undefined || lang(m.target)),
        );
    if (
        !bounded(m.ownerId, 128) ||
        !validActionBinding(m.sourceBinding) ||
        !bounded(m.headword, 300) ||
        (m.listId !== undefined && !validUuid(m.listId))
    )
        return false;
    if (m.action === 'articleDraft')
        return Boolean(lang(m.target) && bounded(m.context, 4000) && m.headword.split(/\s+/u).length <= 25);
    if (m.action === 'generated')
        return (
            validArticleDraft(m.draft) &&
            m.draft.ownerId === m.ownerId &&
            m.draft.headword === m.headword &&
            m.draft.languageCode === m.languageCode
        );
    if (m.action === 'createFragment') {
        if (m.headword.split(/\s+/u).length > 25) return false;
        if (m.translation === undefined) return Boolean(bounded(m.example, 4000));
        const tr = m.translation;
        return Boolean(
            m.example === undefined &&
                tr &&
                Object.keys(tr).length === 2 &&
                lang(tr.languageCode) &&
                tr.languageCode !== m.languageCode &&
                bounded(tr.text, 2000),
        );
    }
    if (m.action === 'create')
        return Boolean(bounded(m.definition, 2000) && typeof m.notes === 'string' && m.notes.length <= 1500);
    if (!validUuid(m.entryId)) return false;
    return m.action === 'grade'
        ? ['remember', 'forgot', 'train'].includes(m.operation)
        : typeof m.learn === 'boolean';
}

export function defaultList(rows, language) {
    const suffix = language.toUpperCase();
    const name = 'Из Pontix · ' + suffix;
    const match = (target) => rows.filter((r) => r.name.trim().toLowerCase() === target.toLowerCase());
    const primary = match(name);
    const found = primary.length ? primary : match('From Pontix · ' + suffix);
    return { name, list: found[0], ambiguous: found.length > 1 };
}

async function destination(params, m) {
    const catalog = await lists.get('platformCollections')(params, m);
    if (!catalog.success) return catalog;
    const { collections, truncated } = catalog.result;
    if (m.listId)
        return collections.some((l) => l.id === m.listId)
            ? { success: true, result: { listId: m.listId } }
            : fail('collection_unavailable');
    const { list, name, ambiguous } = defaultList(collections, m.languageCode);
    if (ambiguous || truncated) return fail('choose_list');
    if (list) return { success: true, result: { listId: list.id, listName: list.name } };
    const create = await lists.get('platformCreateCollection')(params, { ...m, name });
    if (create.success) return { ...create, result: { ...create.result, listName: name } };
    if (create.error !== 'duplicate_user_list') return create;
    const again = await lists.get('platformCollections')(params, m);
    if (!again.success) return again;
    const retry = defaultList(again.result.collections, m.languageCode);
    return retry.list && !retry.ambiguous && !again.result.truncated
        ? { success: true, result: { listId: retry.list.id, listName: retry.list.name } }
        : fail('choose_list');
}

// A spelling suggestion must resolve to a real dictionary record. It is not
// evidence of a particular sense, and it never changes the displayed selection.
function spellingCandidate(text, language) {
    if (language === 'nl' && /^koffi$/iu.test(text.trim())) return 'koffie';
}
const createsEntry = (m) => ['create', 'createFragment', 'generated', 'articleDraft'].includes(m.action);
async function checkEntry(params, m) {
    const search = { ...params, query: m.headword, languageCode: m.languageCode, includeTranslations: false };
    if (!createsEntry(m)) return lookupPanelDictionary(search);
    // The display projection skips malformed items. For creation, require a complete answer.
    const response = await performPlatformLookup(search);
    if (!response.success) return response;
    const items = response.result.items;
    if (
        !Array.isArray(items) ||
        items.some(
            (i) =>
                !bounded(i?.entry?.headword, 2000) ||
                !bounded(i?.match?.relation, 64) ||
                !validUuid(i.entry.id) ||
                i.entry.languageCode !== m.languageCode,
        )
    )
        return fail('invalid_lookup_response');
    const rows = items.map((i) => ({ headword: i.entry.headword, matchRelation: i.match.relation }));
    if (!conflicts(rows, m.headword)) {
        if (items.length >= 10) return fail('incomplete_lookup');
        const spelling = spellingCandidate(m.headword, m.languageCode);
        if (spelling) return checkEntry(params, { ...m, headword: spelling });
    }
    return { success: true, result: { items: rows } };
}
const findExact = (items, m) =>
    items.find(
        (i) =>
            i.matchRelation === 'exact' &&
            i.entryId === m.entryId &&
            i.languageCode === m.languageCode &&
            i.ownerId === m.ownerId,
    );

function conflicts(items, word) {
    const normalize = (s) => s.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
    return items.some(
        (i) => ['exact', 'inflection'].includes(i.matchRelation) || normalize(i.headword) === normalize(word),
    );
}

const recentKey = (m) => 'readerRecent:' + m.ownerId + ':' + m.languageCode;
async function rememberAddition({ storage }, m, entryId, listId) {
    const key = recentKey(m);
    const previous = (await storage.get(key))[key] || [];
    const others = previous.filter((r) => r.entryId !== entryId || r.listId !== listId);
    await storage.set({ [key]: [{ entryId, listId, addedAt: Date.now() }, ...others].slice(0, 100) });
}
async function recentEntry(params, m) {
    const key = recentKey(m);
    const rows = (await params.storage.get(key))[key] || [];
    if (!rows.some((r) => r.entryId === m.entryId)) return fail('entry_unavailable');
    const reply = await getPanelEntry({ ...params, expectedUserId: m.ownerId }, m.entryId);
    if (!reply.success) return reply;
    const entry = reply.result.item?.entry;
    if (entry?.id !== m.entryId || entry.languageCode !== m.languageCode || !bounded(entry.headword, 1000))
        return fail('entry_unavailable');
    if (m.target) return recentArticle(params, m, reply.result.item);
    const text = (value) => (typeof value === 'string' ? value.slice(0, 4000) : '');
    const content = entry.content;
    return {
        success: true,
        result: {
            headword: entry.headword,
            definition:
                text(content?.summary?.definitionTranslation) ||
                text(content?.summary?.definition) ||
                text(content?.headwordTranslation),
            ...(content?.meanings?.[0]?.translations && {
                translation: text(
                    Object.values(content.meanings[0].translations).find(
                        (value) => typeof value === 'string',
                    ),
                ),
            }),
            example: text(content?.summary?.example),
        },
    };
}
async function apply(params, m) {
    const { ownerId, languageCode, headword, sourceBinding } = m;
    const request = {
        ...params,
        expectedUserId: ownerId,
        requiredBinding: sourceBinding,
        confirmedHeadword: headword,
    };
    if (!(await params.isCurrentBinding(sourceBinding))) return fail('stale_selection');
    const before = await checkEntry(request, m);
    if (!before.success) return before;
    let item = findExact(before.result.items, m);
    if (m.action === 'grade') {
        if (!item?.actions.includes(m.operation)) return fail('refresh_entry');
        return panelCardCommands.get('platformCardAction')(request, {
            ...m,
            clientEventId: crypto.randomUUID(),
        });
    }
    const creating = createsEntry(m);
    if (creating) {
        // A newly found form or an existing definition always sends the reader back to the matches.
        if (conflicts(before.result.items, headword)) return fail('existing_entry');
    } else if (!item?.canCollect) return fail('entry_unavailable');
    if (m.action === 'articleDraft') {
        // A preview can be requested long after the panel first checked access.
        const access = await readAccess(request, ownerId);
        if (!access.success) return access;
        if (access.result.contextTranslation !== 'allowed') return { ...fail('premium_required'), status: 403 };
        return prepareArticle(request, m);
    }
    const dest = await destination(request, m);
    if (!dest.success) return dest;
    const listId = dest.result.listId;
    let created = false;
    if (creating) {
        // Do not infer absence on failure. Re-read after the potentially slow list creation.
        const last = await checkEntry(request, m);
        if (!last.success) return last;
        if (conflicts(last.result.items, headword)) return fail('existing_entry');
        const reply =
            m.action === 'generated'
                ? await panelCardCommands.get('platformSaveDraft')(
                      { ...request, draftTranslation: translatedDraftOverlay(m.draft) },
                      m,
                  )
                : await postPlatformQuery(
                      request,
                      '/api/platform/v1/actions',
                      {
                          action: 'create-user-entry',
                          entry: {
                              headword,
                              languageCode,
                              ...(m.action === 'createFragment'
                                  ? m.translation
                                      ? {
                                            translation: {
                                                languageCode: m.translation.languageCode,
                                                text: m.translation.text,
                                            },
                                        }
                                      : { example: { source: m.example } }
                                  : { definition: m.definition, ...(m.notes && { notes: m.notes }) }),
                          },
                      },
                      'create_entry_failed',
                  );
        if (!reply.success) return reply;
        if ((m.action !== 'generated' && reply.result.ok !== true) || !validUuid(reply.result.entryId))
            return fail('refresh_entry');
        created = true;
        item = { entryId: reply.result.entryId };
    }
    const entryId = item.entryId;
    const added = item.collectionIds?.includes(listId)
        ? { success: true, result: { already: true } }
        : await lists
              .get('platformAddToCollection')(request, {
                  ownerId,
                  languageCode,
                  entryId,
                  listId,
                  sourceBinding,
              })
              .catch(() => fail('refresh_entry'));
    if (!added.success) return created ? { ...fail('created_not_collected'), entryId } : added;
    // Never retry a successful server write because local recent-activity storage was full.
    let recentFailed = false;
    if (!added.result.already)
        await rememberAddition(params, m, entryId, listId).catch(() => {
            recentFailed = true;
        });
    if (m.learn && item.actions.includes('train')) {
        const training = await panelCardCommands
            .get('platformCardAction')(request, {
                entryId,
                ownerId,
                sourceBinding,
                operation: 'train',
                clientEventId: crypto.randomUUID(),
            })
            .catch(() => fail('refresh_entry'));
        if (!training.success) return fail('collected_not_started');
    }
    return {
        success: true,
        result: { entryId, listId, listName: dest.result.listName, created, recentFailed, already: !!added.result.already },
    };
}

async function readingLookup(params, m) {
    const request = {
        ...params,
        expectedUserId: m.ownerId,
        query: m.text,
        readingTarget: m.target,
        contextText: m.context,
        languageCode: m.languageCode === 'auto' ? undefined : m.languageCode,
    };
    const result = await lookupPanelDictionary(request);
    if (!result.success) return result;
    const items = result.result.items;
    if (!conflicts(items, m.text)) {
        if (items.length >= 10) return fail('incomplete_lookup');
        const spelling = spellingCandidate(m.text, m.languageCode);
        if (spelling) {
            const next = await lookupPanelDictionary({ ...request, query: spelling });
            if (!next.success) return next;
            if (next.result.items.length >= 10 && !conflicts(next.result.items, spelling))
                return fail('incomplete_lookup');
            for (const item of next.result.items) items.push({ ...item, suggestedForm: true });
        }
    }
    // A single canonical lookup can verify several senses of the same word.
    // Only keep the IDs actually returned by the first form lookup.
    const canonical = new Map();
    for (const form of items.filter((i) => i.matchRelation === 'inflection')) {
        if (!lang(form.languageCode) || !bounded(form.headword, 300) || !validUuid(form.entryId))
            return fail('invalid_lookup_response');
        const key = form.languageCode + ':' + form.headword;
        if (!canonical.has(key)) {
            const answer = await lookupPanelDictionary({
                ...request,
                query: form.headword,
                languageCode: form.languageCode,
            });
            if (!answer.success) return answer;
            canonical.set(key, answer.result.items);
        }
        const exact = canonical
            .get(key)
            .find((i) => i.entryId === form.entryId && i.languageCode === form.languageCode && i.canCollect);
        if (exact) items.push({ ...exact, ...(form.suggestedForm && { suggestedForm: true }) });
    }
    const candidates = items.filter((i) => i.canCollect);
    const languages = new Set(candidates.filter((i) => i.collectionIds.length).map((i) => i.languageCode));
    for (const languageCode of languages) {
        const catalog = await lists.get('platformCollections')(params, { ownerId: m.ownerId, languageCode });
        if (!catalog.success) return catalog;
        const { list, ambiguous } = defaultList(catalog.result.collections, languageCode);
        if (ambiguous || catalog.result.truncated) return fail('choose_list');
        if (list) {
            for (const item of candidates) {
                if (item.languageCode === languageCode) {
                    item.already = item.collectionIds.includes(list.id);
                    if (item.already) item.listName = list.name;
                }
            }
        }
    }
    return result;
}

async function readAccess(params, ownerId) {
    const reply = await getReaderAccess({ ...params, expectedUserId: ownerId });
    if (!reply.success) return reply;
    const { commercialEnabled, contextTranslation, readerDiscussion, aiRepliesRemaining } = reply.result;
    if (typeof commercialEnabled !== 'boolean' ||
        !['allowed', 'premium_required'].includes(contextTranslation) ||
        !['allowed', 'allowance_exhausted'].includes(readerDiscussion) ||
        !(aiRepliesRemaining === null || (Number.isSafeInteger(aiRepliesRemaining) && aiRepliesRemaining >= 0)) ||
        (!commercialEnabled && contextTranslation !== 'allowed')) return fail('access_unavailable');
    const limit = reply.result.alignmentWordLimit;
    const result = { commercialEnabled, contextTranslation, readerDiscussion, aiRepliesRemaining };
    if (Number.isSafeInteger(limit) && limit >= 1 && limit <= maxAlignmentWords) result.alignmentWordLimit = limit;
    return { success: true, result };
}

// All windows share this worker. Serialize the read/check/create sequence per account and language.
const jobs = new Map();
export async function runReaderCommand(params, m) {
    if (m.action === 'diagnosticLog') return controlLog(params.storage, m.operation);
    if (m.action === 'readerAccess') return readAccess(params, m.ownerId);
    if (m.action === 'readerDiscussion') return discuss(params, m);
    if (m.action === 'accountPhrase') {
        const reply = await postPlatformQuery(
            { ...params, expectedUserId: m.ownerId },
            '/api/platform/v1/text-translation',
            {
                format: 'reader-v1',
                purpose: 'pontix-phrase',
                text: m.text,
                contextText: m.context,
                start: m.start,
                targets: m.targets,
                // On the single-target platform release this prevents using the account default.
                targetLanguageCode: m.targets[0],
            },
            'platform_translation_failed',
        );
        if (!reply.success) return reply;
        const legacy = reply.result;
        if (
            legacy?.format === undefined &&
            legacy?.translationPolicyVersion === 'platform-text-translation-v3' &&
            legacy.targetLanguageCode === m.targets[0]
        ) {
            if (
                legacy.status === 'pending' &&
                Number.isSafeInteger(legacy.retryAfterMs) &&
                legacy.retryAfterMs > 0
            )
                return { success: true, result: { status: 'pending', retryAfterMs: legacy.retryAfterMs } };
            if (legacy.status === 'ready' && bounded(legacy.translatedText, 16000)) {
                return {
                    success: true,
                    result: {
                        status: 'ready',
                        target: m.targets[0],
                        translatedText: legacy.translatedText,
                        ...(legacy.discussion === 'v1' && { discussion: true }),
                        ...(bounded(legacy.literalTranslatedText, 16000)
                            ? { literalTranslatedText: legacy.literalTranslatedText }
                            : {}),
                        ...(bounded(legacy.translatorComment, 4000)
                            ? { translatorComment: legacy.translatorComment }
                            : {}),
                    },
                };
            }
        }
        const result = parseAccountPhrase(reply.result, m);
        if (result && reply.result.discussion === 'v1') result.discussion = true;
        return result ? { success: true, result } : fail('invalid_alignment');
    }
    if (m.action === 'basicTranslation')
        return translatePersonal(params, {
            provider: 'google',
            languageCode: m.languageCode,
            text: m.text,
            target: m.target,
        });
    if (m.action === 'accountTranslation')
        return translatePlatformText({
            ...params,
            expectedUserId: m.ownerId,
            text: m.text,
            sourceLanguageCode: m.languageCode,
            targetLanguageCode: m.target,
            contextText: m.context,
        });
    if (m.action === 'meaningTranslation') return meaningTranslation(params, m);
    if (m.action === 'readingLookup') return readingLookup(params, m);
    if (m.action === 'articleDraft') return apply(params, m);
    if (m.action === 'phrase') return analyzePhrase(params, m);
    if (m.action === 'translate') return translatePersonal(params, m);
    if (m.action === 'recent') return recentEntry(params, m);
    const key = m.ownerId + '|' + m.languageCode;
    if (jobs.has(key)) return fail('busy');
    jobs.set(key, true);
    try {
        return await apply(params, m);
    } finally {
        jobs.delete(key);
    }
}
