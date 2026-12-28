import { postPlatformQuery } from './platformClient.js';
import { collectionCommands } from './panelCollectionClient.js';
import { buildSourceContextV2 } from './sourceBinding.js';

const responseError = (error) => ({ success: false, error });
const asText = (value) => typeof value === 'string' ? value : '';

async function searchExamples(params, message) {
    const reply = await postPlatformQuery(params, '/api/platform/v1/search', {
        query: message.query, languageCode: message.languageCode, group: 'examples', limit: 8,
    }, 'platform_search_failed');
    if (!reply.success) return reply;
    const group = reply.result.groups?.find(group => group.id === 'examples');
    if (!Array.isArray(group?.items)) return responseError('invalid_search_response');
    const items = group.items.filter(item => item.field?.text && item.entry?.headword).map(({ entry, field }) => ({
        headword: asText(entry.headword), text: asText(field.text), kind: asText(field.group || field.kind),
    }));
    return { success: true, result: { items } };
}

async function generateCardDraft(params, message) {
    const reply = await postPlatformQuery({ ...params, includeAccount: true }, '/api/platform/v1/user-dictionary/generated-entry/draft', {
        clickedForm: message.text, languageCode: message.languageCode, contextText: message.contextText,
    }, 'card_draft_failed');
    if (!reply.success) return reply;
    const candidate = reply.result.draft;
    const entry = candidate?.item?.entry;
    const content = entry?.content;
    if (!reply.accountId || !candidate?.candidateId || !candidate.draftSetId || !Number.isInteger(candidate.revision) ||
        !content?.headword || !content.summary?.definition) return responseError('invalid_draft_response');
    const preview = {
        headword: asText(content.headword), definition: asText(content.summary.definition),
        example: asText(content.summary.example), partOfSpeech: asText(entry.partOfSpeech),
        notes: asText(content.sections?.find(section => section.kind === 'note')?.text),
    };
    const generation = candidate.item.generation || {};
    const draft = {
        ...preview, languageCode: candidate.languageCode, ownerId: reply.accountId,
        draftSetId: candidate.draftSetId, candidateId: candidate.candidateId, revision: candidate.revision,
        provider: asText(generation.provider), model: asText(generation.model), promptVersion: asText(generation.promptVersion),
        contentFingerprint: asText(entry.contentFingerprint),
    };
    return { success: true, result: { ...preview, draft } };
}

// Project only the fields of the preview the user can add. Draft translations
// use these same sections to align the meaning and example with the overlay.
export function generatedItem(draft) {
    const { headword, languageCode, definition, example, partOfSpeech, notes } = draft;
    const sections = [{ kind: 'meaning', text: definition }];
    if (example) sections.push({ kind: 'example', text: example });
    if (notes) sections.push({ kind: 'note', text: notes });
    return {
        entry: {
            headword, languageCode, contentFingerprint: draft.contentFingerprint,
            content: { headword, languageCode, partOfSpeech, summary: { definition, example }, sections },
        },
        generation: { provider: draft.provider, model: draft.model, promptVersion: draft.promptVersion },
    };
}

async function saveCardDraft(params, { draft }) {
    const reply = await postPlatformQuery({ ...params, expectedUserId: draft.ownerId }, '/api/platform/v1/user-dictionary/generated-entry', {
        clickedForm: draft.headword, languageCode: draft.languageCode, draftSetId: draft.draftSetId,
        candidateId: draft.candidateId, revision: draft.revision, item: generatedItem(draft),
        ...(params.draftTranslation && { draftTranslation: params.draftTranslation }),
    }, 'save_draft_failed');
    if (!reply.success) return reply;
    if (reply.result.ok !== true || !reply.result.entryId) return responseError('invalid_save_response');
    return { success: true, result: { entryId: reply.result.entryId } };
}

function actionSourceContext(binding) {
    const context = buildSourceContextV2(binding);
    if (context.source.kind === 'web_page') {
        const url = new URL(context.source.canonicalUrl);
        if (!['https:', 'http:'].includes(url.protocol)) return null;
        context.source = { kind: 'web_page', canonicalUrl: url.origin + url.pathname };
    }
    return context;
}

async function applyCardAction(params, { operation, entryId, ownerId, clientEventId, sourceBinding }) {
    if (!await params.isCurrentBinding(sourceBinding)) return responseError('stale_selection');
    const actions = { save: 'copy-to-user-dictionary', train: 'start-learning', remember: 'review-card', forgot: 'review-card' };
    const grades = { remember: 'success', forgot: 'fail' };
    const sourceContext = actionSourceContext(sourceBinding);
    if (!sourceContext) return responseError('invalid_card_source');
    const reply = await postPlatformQuery({ ...params, expectedUserId: ownerId }, '/api/platform/v1/actions', {
        action: actions[operation], entryId, clientEventId, cardTypeId: 'word-to-definition',
        result: grades[operation], sourceContext,
    }, 'card_action_failed');
    if (!reply.success) return reply;
    const id = operation === 'save' ? reply.result.copiedEntryId : reply.result.entryId;
    if (reply.result.ok !== true || !id) return responseError('invalid_action_response');
    return { success: true, result: { entryId: id } };
}

export const panelCardCommands = new Map([
    ...collectionCommands,
    ['platformSearch', searchExamples], ['platformCardDraft', generateCardDraft],
    ['platformSaveDraft', saveCardDraft], ['platformCardAction', applyCardAction],
]);
