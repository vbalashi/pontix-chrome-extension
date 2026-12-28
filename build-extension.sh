#!/bin/bash
# Keep the old 1.x build available for isolated regression tests.
set -euo pipefail
cd "$(dirname "$0")"
output=.build/legacy
rm -rf "$output"
mkdir -p "$output"/{html,styles,icons}
cp src/manifest/manifest.json "$output/"
cp src/html/* "$output/html/"
cp -R src/styles/. "$output/styles/"
cp icons/* "$output/icons/"
cp src/scripts/*.js "$output/"
cp .build/supabase.js .build/supabase-client.js "$output/"
echo "Legacy client ready in $output. Use npm run package for the current client."
