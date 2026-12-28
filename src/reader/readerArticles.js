import { validPanelDraft } from './security.js';
import { generatedItem, panelCardCommands } from './panelCardClient.js';
import { postPlatformQuery, readingMeaning } from './platformClient.js';

const route = '/api/platform/v1/translation';
const fail = (error) => ({ success: false, error });
const text = (value, limit = 8000) =>
    typeof value === 'string' && value.length <= limit ? value.trim() : '';

function localized(overlay) {
    const meaning = overlay?.meanings?.[0];
    const label = text(overlay?.entryTranslation?.primaryText, 2000) || text(overlay?.headword, 2000);
    const description = text(meaning?.definition);
    const exampleTranslation = text(meaning?.examples?.[0], 4000);
    return { label, description, ...(exampleTranslation && { exampleTranslation }) };
}

// Observing an article is always keyed by its ID and target. No text from
// the selection, generated definitions or page URLs are sent here.
export async function meaningTranslation(params, m) {
    const reply = await postPlatformQuery(
        { ...params, expectedUserId: m.ownerId },
        route,
        { entryId: m.entryId, targetLang: m.target, observeOnly: m.observeOnly },
        'meaning_translation_failed',
    );
    if (!reply.success) return reply;
    const { entryId, targetLang, status, overlay } = reply.result;
    if (entryId !== m.entryId || targetLang !== m.target) return fail('wrong_translation');
    if (status === 'pending') return { success: true, result: { status } };
    if (status !== 'ready') return fail('translation_unavailable');
    const words = localized(overlay);
    return words.label || words.description
        ? { success: true, result: { status, ...words } }
        : fail('translation_unavailable');
}

// The caller has already checked the local receipt, language, entry and account.
// A cache miss or unavailable target leaves the original definition usable.
export async function recentArticle(params, m, item) {
    const { entry } = item;
    const article = {
        entryId: entry.id,
        headword: entry.headword,
        languageCode: entry.languageCode,
        partOfSpeech: text(entry.partOfSpeech, 100),
        definition: text(entry.content?.summary?.definition),
        ...readingMeaning(item, m.target),
    };
    if (
        m.target !== m.languageCode &&
        (!article.description || !article.label || (article.example && !article.exampleTranslation))
    ) {
        const reply = await meaningTranslation(params, { ...m, observeOnly: true }).catch(() =>
            fail('translation_unavailable'),
        );
        if (reply.error === '2000nl_session_changed') return reply;
        if (reply.result?.status === 'ready') {
            for (const key of ['label', 'description', 'exampleTranslation']) {
                if (reply.result[key]) article[key] = reply.result[key];
            }
        }
    }
    return { success: true, result: article };
}

// The new reader can carry one bounded translation with its preview.
// Keep the original panel's draft validator strict and rebuild the platform
// overlay here, never accepting arbitrary overlay fields or provider metadata.
export function validArticleDraft(draft) {
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return false;
    const { localizedDraft, ...original } = draft;
    if (!validPanelDraft(original)) return false;
    if (!Object.hasOwn(draft, 'localizedDraft')) return true;
    if (!localizedDraft || typeof localizedDraft !== 'object' || Array.isArray(localizedDraft)) return false;
    const limits = { label: 2000, description: 8000, exampleTranslation: 4000, note: 4000 };
    return (
        typeof localizedDraft.target === 'string' &&
        /^[a-z]{2,3}$/.test(localizedDraft.target) &&
        localizedDraft.target !== draft.languageCode &&
        Object.keys(localizedDraft).length === 5 &&
        Object.entries(limits).every(
            ([key, max]) => typeof localizedDraft[key] === 'string' && localizedDraft[key].length <= max,
        ) &&
        !!localizedDraft.description.trim() &&
        (!localizedDraft.exampleTranslation || !!draft.example) &&
        (!localizedDraft.note || !!draft.notes)
    );
}

export function translatedDraftOverlay(draft) {
    if (!draft.localizedDraft) return undefined;
    const { target, label, description, exampleTranslation, note } = draft.localizedDraft;
    return {
        status: 'ready',
        targetLang: target,
        overlay: {
            ...(label && { headword: label }),
            meanings: [
                {
                    definition: description,
                    ...(exampleTranslation && { examples: [exampleTranslation] }),
                    ...(note && { context: note }),
                },
            ],
        },
    };
}

async function draftTranslation(request, draft, target) {
    const item = generatedItem(draft);
    for (let attempt = 0; attempt < 4; attempt++) {
        const reply = await postPlatformQuery(
            request,
            route,
            { item, targetLang: target },
            'draft_translation_failed',
        );
        if (!reply.success) return reply;
        const { targetLang, entryId, status, overlay, retryAfterMs } = reply.result;
        if (targetLang !== target || entryId != null) return fail('wrong_translation');
        if (status === 'ready') {
            const words = localized(overlay);
            if (!words.description) return fail('translation_unavailable');
            return {
                success: true,
                result: {
                    target,
                    label: words.label,
                    description: words.description,
                    exampleTranslation: draft.example ? words.exampleTranslation || '' : '',
                    note: draft.notes ? text(overlay?.meanings?.[0]?.context, 4000) : '',
                },
            };
        }
        if (
            status !== 'pending' ||
            !Number.isSafeInteger(retryAfterMs) ||
            retryAfterMs <= 0 ||
            retryAfterMs > 4000 ||
            attempt === 3
        )
            break;
        await new Promise((resolve) => setTimeout(resolve, Math.max(retryAfterMs, 500)));
    }
    return fail('translation_unavailable');
}

export async function prepareArticle(request, m) {
    const response = await panelCardCommands.get('platformCardDraft')(request, {
        text: m.headword,
        languageCode: m.languageCode,
        contextText: m.context,
    });
    if (!response.success) return response;
    const { draft } = response.result;
    if (
        !validPanelDraft(draft) ||
        draft.ownerId !== m.ownerId ||
        draft.languageCode !== m.languageCode ||
        draft.headword !== m.headword
    )
        return fail('invalid_draft_response');
    const { headword, languageCode, definition, example, partOfSpeech } = draft;
    const item = { headword, languageCode, definition, example, partOfSpeech };
    if (m.target !== languageCode) {
        const reply = await draftTranslation(request, draft, m.target).catch(() =>
            fail('draft_translation_failed'),
        );
        if ([401, 403, 503].includes(reply.status) ||
            ['2000nl_session_changed', 'stale_selection', 'access_unavailable', 'premium_required'].includes(reply.error))
            return reply;
        if (reply.success) {
            draft.localizedDraft = reply.result;
            const { label, description, exampleTranslation } = reply.result;
            Object.assign(item, { label, description, exampleTranslation });
        } else item.translationUnavailable = true;
    }
    return { success: true, result: { item, draft } };
}
