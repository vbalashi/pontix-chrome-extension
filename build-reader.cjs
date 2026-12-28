// Isolated Reader builds. The store identity requires explicit opt-in. Do not copy the default build, .env, cloud sync, fixtures or user settings.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const store = process.argv[2] === '--store';
if (process.argv.length !== (store ? 3 : 2)) throw new Error('Expected no arguments or --store.');
const preview = require('./src/reader/identity.json');
const base = require('./src/manifest/manifest.json');
const identity = store
    ? { ...preview, key: base.key, extensionId: 'ofmhmmhipihfilncknbacapjhdfhjnhn', clientId: 'pontix_chrome' }
    : preview;
const extensionId = createHash('sha256')
    .update(Buffer.from(identity.key, 'base64'))
    .digest('hex')
    .slice(0, 32)
    .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));
if (
    identity.extensionId !== extensionId ||
    preview.key === base.key ||
    preview.clientId !== 'pontix_chrome_reader_test'
) {
    throw new Error('Reader must use the dedicated Chrome and 2000NL client pair.');
}
const path = require('node:path');
const out = path.join(__dirname, '.build', store ? 'reader-store' : 'reader');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'html'), { recursive: true });
function copy(src, dest) {
    fs.cpSync(path.join(__dirname, src), path.join(out, dest), { recursive: true });
}
// Bind the shared Connect module at build time. Keep the default target unchanged.
const platform = fs.readFileSync(path.join(__dirname, 'src/scripts/platformClient.js'), 'utf8');
const declaration = "export const DEFAULT_2000NL_CLIENT_ID = 'pontix_chrome';";
if (platform.split(declaration).length !== 2) throw new Error('Review the platform client ID binding.');
fs.writeFileSync(
    path.join(out, 'platformClient.js'),
    platform.replace(declaration, "export const DEFAULT_2000NL_CLIENT_ID = '" + identity.clientId + "';"),
);
const hosts = store ? ['app.2000nl.app', 'translate.googleapis.com'] : [
    'app.2000nl.app',
    'api.mymemory.translated.net',
    'translate.googleapis.com',
    'api.openai.com',
    'api-free.deepl.com',
    'api.deepl.com',
];
const urls = hosts.map((h) => 'https://' + h);
// An unpacked upgrade may keep a running registration for the previous worker URL.
// Give each Reader release its own entry point, including upgrades from the store client.
const workerFile = 'reader-worker-' + identity.version + '.js';
const manifest = {
    ...base,
    key: identity.key,
    background: { ...base.background, service_worker: workerFile },
    name: store ? base.name : identity.name + ' · ' + identity.version,
    version: identity.version,
    version_name: identity.version,
    description: 'Перевод выделенного текста, толкования и словарь 2000nl в боковой панели Chrome.',
    minimum_chrome_version: '119',
    permissions: ['activeTab', 'identity', 'storage', 'sidePanel', 'contextMenus'],
    optional_permissions: ['clipboardRead'],
    host_permissions: urls.map((u) => u + '/*'),
    content_security_policy: {
        extension_pages: "script-src 'self'; object-src 'none'; connect-src 'self' " + urls.join(' '),
    },
    content_scripts: [
        {
            matches: ['https://*/*', 'http://*/*'],
            all_frames: true,
            match_origin_as_fallback: true,
            run_at: 'document_end',
            js: ['readingContext.js', 'calibreFrame.js'],
        },
        {
            ...base.content_scripts[0],
            matches: ['https://*/*', 'http://*/*'],
            js: ['readerFrames.js', 'content.js'],
        },
    ],
    action: { default_title: identity.name + ' ' + identity.version, default_icon: base.icons },
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
for (const f of [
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
for (const f of [
    'calibreSelection',
    'calibreFrame',
    'readerFrames',
    'readerDiscussion',
    'readerService',
    'readerArticles',
    'readerManual',
    'readerProviders',
    'phraseAnalysis',
    'readerWorker',
])
    copy('src/reader/' + f + '.js', f === 'readerWorker' ? workerFile : f + '.js');
for (const f of [
    'sidebar.html',
    'reader.css',
    'reader.js',
    'readingPremium.js',
    'readingPreferences.css',
    'readingAccess.js', 'readingLocale.js', 'readingMessages.js', 'readingPreferences.js',
    'readingLibrary.js',
    'readingManual.js',
    'readingHistory.js',
    'readingHistory.css',
    'readingArticle.css',
    'readingPaste.css',
    'readingPresentation.js',
    'readingConnection.js',
    'readingFragment.js',
    'readingDiscussion.js',
    'readingDiscussion.css',
    'readingHome.js',
    'readingControls.js',
    'readingHome.css',
    'phrasePanel.js',
    'readerSettings.js',
    'readerDictionary.js',
    'readerRecent.js',
    'fonts',
    'pontix.png',
    'night.svg',
])
    copy('src/reader/' + f, 'html/' + f);
// Only Reader preview installations can have usable legacy personal-provider profiles.
fs.writeFileSync(path.join(out, 'html/readerTarget.js'), 'export const legacyReaderProfiles = ' + !store + ';\n');
copy('src/reader/icons', 'icons');
const logo = fs.readFileSync(path.join(out, 'html/night.svg'), 'utf8');
fs.writeFileSync(
    path.join(out, 'html/day.svg'),
    logo.replaceAll('#78DAB7', '#116B55').replaceAll('#F2F1EE', '#242529'),
);
const sidebarPath = path.join(out, 'html/sidebar.html');
fs.writeFileSync(
    sidebarPath,
    fs
        .readFileSync(sidebarPath, 'utf8')
        .replace('<title>Pontix</title>', '<title>' + manifest.name + '</title>'),
);
console.log('Pontix build:', out);
