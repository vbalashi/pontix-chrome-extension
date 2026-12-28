// One port per confirmed paste. Only the explicit dictionary button or retry
// may open it. A disconnected port cannot replay a write or an old preview.
export function openManual({ ownerId, languageCode, target, text }) {
    let port,
        sequence = 0,
        closed = false;
    const pending = new Map();
    const expired = () => ({ success: false, error: 'manual_expired' });
    function clear(connection) {
        if (connection !== port) return;
        port = undefined;
        for (const resolve of pending.values()) resolve(expired());
        pending.clear();
    }
    function disconnect() {
        const previous = port;
        clear(previous);
        previous?.disconnect();
    }
    function connect() {
        const connection = chrome.runtime.connect({ name: 'pontix-manual-v1' });
        port = connection;
        connection.onDisconnect.addListener(() => {
            void chrome.runtime.lastError;
            clear(connection);
        });
        connection.onMessage.addListener(({ requestId, reply }) => {
            if (connection !== port) return;
            pending.get(requestId)?.(reply);
            pending.delete(requestId);
        });
    }
    async function reader(action, fields) {
        if (
            closed ||
            fields.ownerId !== ownerId ||
            (fields.languageCode !== undefined && fields.languageCode !== languageCode) ||
            (fields.target !== undefined && fields.target !== target) ||
            (fields.context !== undefined && fields.context !== text)
        )
            return expired();
        if (!port && action !== 'readingLookup') return expired();
        const { sourceBinding, ...command } = fields;
        if (sourceBinding && sourceBinding.manual !== true) return expired();
        if (!port) {
            try {
                connect();
            } catch {
                return expired();
            }
        }
        const requestId = ++sequence;
        return new Promise((resolve) => {
            const timer = setTimeout(disconnect, 60000);
            pending.set(requestId, (reply) => {
                clearTimeout(timer);
                resolve(reply);
            });
            try {
                port.postMessage({ ...command, version: 1, action, requestId });
            } catch {
                disconnect();
            }
        });
    }
    return {
        reader,
        close() {
            closed = true;
            disconnect();
        },
    };
}
