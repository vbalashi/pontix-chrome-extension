// Public metadata only. Never initiate consent or use a browser profile.
const assert = require('node:assert/strict');

const clients = {
    pontix_chrome: 'ofmhmmhipihfilncknbacapjhdfhjnhn',
    pontix_chrome_reader_test: 'odbdniaogfjdkaalmomnjmlnpphhcnad',
};
const scopes = ['platform:read', 'platform:write', 'offline_access'];

async function check(client, owner) {
    const redirect = 'https://' + clients[owner] + '.chromiumapp.org/';
    const url = new URL('/api/connect/clients/' + client, 'https://app.2000nl.app');
    url.search = new URLSearchParams({ redirect_uri: redirect, scope: scopes.join(' ') });
    const res = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(12000) });
    assert.equal(res.status, client === owner ? 200 : 400);
    if (client === owner) {
        const metadata = await res.json();
        assert.ok(metadata.clientId === client && metadata.clientType === 'chrome_extension');
        assert.ok(metadata.requiresPkce === true && metadata.redirectUri === redirect);
        assert.ok(metadata.scopes.map(item => item.id).join(' ') === scopes.join(' '));
    } else {
        await res.body?.cancel();
    }
    console.log(client, owner === client ? 'registered callback + PKCE' : 'crossed callback', res.status);
}

(async () => {
    for (const client of Object.keys(clients)) {
        for (const owner of Object.keys(clients)) await check(client, owner);
    }
})().catch(err => {
    console.error('Public Connect metadata check failed:', err.name, err.cause?.code || '');
    process.exitCode = 1;
});
