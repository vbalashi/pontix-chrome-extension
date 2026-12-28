const fs = require('node:fs');
const path = require('node:path');
const manifest = require('../../src/manifest/manifest.json');

// Load the same classic scripts, in the same order, as Chrome does on a page.
module.exports = function loadContent(window) {
    for (const script of manifest.content_scripts[0].js) {
        window.eval(fs.readFileSync(path.join(__dirname, '../../src/scripts', script), 'utf8'));
    }
};
