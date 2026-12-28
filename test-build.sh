#!/bin/bash
# Check the archived 1.x target with synthetic, non-working settings only.
set -euo pipefail
cd "$(dirname "$0")"
SUPABASE_URL=https://fixture.invalid SUPABASE_ANON_KEY=local-fixture npm run package:legacy
for name in manifest.json background.js content.js sidebar.js html/sidebar.html \
    styles/sidebar.css icons/pontix_icon_16.png supabase.js supabase-client.js; do
    test -s ".build/legacy/$name" || { echo "Missing legacy file $name" >&2; exit 1; }
done
echo "Legacy package passed."
