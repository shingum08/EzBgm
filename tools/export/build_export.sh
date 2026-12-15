#!/bin/sh
# 내보내기 모듈 다시 만들기: spessasynth_core(Apache-2.0) + @breezystack/lamejs(LGPL-3.0)를 하나의 ES 모듈로.
# 필요: NODE_MODULES(기본 /home/claude/work/sf/node_modules)에 spessasynth_core·@breezystack/lamejs·esbuild (예: npm i spessasynth_core @breezystack/lamejs esbuild)
set -e
cd "$(dirname "$0")/../.."
NM="${NODE_MODULES:-/home/claude/work/sf/node_modules}"
NODE_PATH="$NM" "$NM/.bin/esbuild" tools/export/export_entry.js --bundle --format=esm --minify --platform=browser --legal-comments=eof --outfile=vendor/export/songsketch_export.js
