// Standalone test target. Do not copy the default build, .env, cloud sync, fixtures or user settings.
const fs = require('node:fs');
const path = require('node:path');
const out = path.join(__dirname, '.build', 'reader');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'html'), { recursive: true });
function copy(src, dest) {
    fs.cpSync(path.join(__dirname, src), path.join(out, dest), { recursive: true });
}
const base = require('./src/manifest/manifest.json');
const hosts = [
    '2000.dilum.io',
    'api.mymemory.translated.net',
    'translate.googleapis.com',
    'api.openai.com',
    'api-free.deepl.com',
    'api.deepl.com',
];
const urls = hosts.map((h) => 'https://' + h);
const manifest = {
    ...base,
    name: 'Pontix Reader · Test',
    version: '2.0.0',
    version_name: '2.0.0 · Reader Preview 1',
    description: 'Переводы в контексте, личные заметки и коллекции 2000NL. Тестовая сборка.',
    minimum_chrome_version: '116',
    permissions: ['activeTab', 'identity', 'storage', 'sidePanel', 'contextMenus'],
    host_permissions: urls.map((u) => u + '/*'),
    content_security_policy: {
        extension_pages: "script-src 'self'; object-src 'none'; connect-src 'self' " + urls.join(' '),
    },
    content_scripts: [
        {
            ...base.content_scripts[0],
            matches: ['https://*/*', 'http://*/*'],
            js: ['readingContext.js', 'readerFrames.js', 'content.js'],
        },
    ],
    action: { default_title: 'Pontix Reader · Test', default_icon: base.icons },
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
for (const f of [
    'platformClient',
    'sourceBinding',
    'security',
    'panelCollectionClient',
    'panelCardClient',
    'panelSelection',
    'readingContext',
    'content',
])
    copy('src/scripts/' + f + '.js', f + '.js');
copy('src/scripts/background.js', 'baseWorker.js');
for (const f of ['readerFrames', 'readerService', 'readerProviders', 'readerWorker'])
    copy('src/reader/' + f + '.js', f === 'readerWorker' ? 'background.js' : f + '.js');
for (const f of [
    'sidebar.html',
    'reader.css',
    'reader.js',
    'readerSettings.js',
    'readerDictionary.js',
    'readerRecent.js',
    'fonts',
    'pontix.png',
    'night.svg',
])
    copy('src/reader/' + f, 'html/' + f);
copy('src/reader/icons', 'icons');
console.log('Reader test build:', out);
