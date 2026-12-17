#!/bin/sh
# 악보 PDF 모듈 번들: vendor/score/songsketch_score.js (OSMD BSD-3-Clause, jsPDF MIT)
set -e
NM="${NODE_MODULES:-/home/claude/work/sf/node_modules}"
cd "$(dirname "$0")/../.."
mkdir -p vendor/score
NODE_PATH="$NM" "$NM/.bin/esbuild" tools/score/score_entry.js --bundle --minify --format=iife --platform=browser --legal-comments=none --outfile=vendor/score/songsketch_score.js --log-level=warning
cp "$NM/opensheetmusicdisplay/LICENSE" vendor/score/LICENSE-opensheetmusicdisplay 2>/dev/null || true
cp "$NM/jspdf/LICENSE" vendor/score/LICENSE-jspdf 2>/dev/null || true
ls -la vendor/score
