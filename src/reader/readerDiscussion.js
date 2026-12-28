import { postPlatformQuery } from './platformClient.js';

const text = (value, limit) =>
    typeof value === 'string' && !!value.trim() && value.length <= limit && !value.includes('\0');

export function validDiscussion(m) {
    return m.languageCode === undefined && text(m.ownerId, 128) && text(m.text, 2000) &&
        text(m.context, 4000) && Number.isSafeInteger(m.start) && m.start >= 0 &&
        m.context.slice(m.start, m.start + m.text.length) === m.text &&
        text(m.target, 3) && /^[a-z]{2,3}$/.test(m.target) && m.target !== 'und' &&
        text(m.translation, 4000) && (m.explanation === '' || text(m.explanation, 4000)) &&
        text(m.question, 600) && Array.isArray(m.history) && m.history.length <= 4 &&
        m.history.every((turn) => turn && Object.keys(turn).length === 2 &&
            text(turn.question, 600) && text(turn.answer, 1200));
}

export async function discuss(params, m) {
    if (!validDiscussion(m)) return { success: false, error: 'invalid_command' };
    const { text: selection, context, start, target, question, translation, explanation, history } = m;
    const reply = await postPlatformQuery(
        { ...params, expectedUserId: m.ownerId },
        '/api/platform/v1/reader-discussion',
        { text: selection, context, start, target, question, translation, explanation, history },
        'discussion_unavailable',
    );
    if (!reply.success) return reply;
    if (!text(reply.result?.message, 1200) || reply.result.outOfScope)
        return { success: false, error: 'invalid_reply' };
    return { success: true, result: { message: reply.result.message.trim() } };
}
