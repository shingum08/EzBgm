#!/usr/bin/env python3
"""app/template.html + engine/{pop_stats,songsketch,playback}.js → 루트 index.html (단일 파일 앱).
<script id="engine">/*__ENGINE__*/</script> 자리를 엔진 묶음으로 바꾼다. 사용: python3 tools/build.py (저장소 루트)"""
import os
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.dirname(here)
rd = lambda *p: open(os.path.join(root, *p), encoding='utf-8').read()
tpl = rd('app', 'template.html')
marker = '<script id="engine">/*__ENGINE__*/</script>'
if tpl.count(marker) != 1:
    raise RuntimeError('엔진 표식이 정확히 하나여야 합니다')
eng = '\n'.join(rd('engine', f) for f in ['pop_stats.js', 'style_stats.js', 'songsketch.js', 'playback.js'])
if '</script' in eng.lower():
    raise RuntimeError('엔진 코드에 </script 가 들어 있으면 안 됩니다')
out = tpl.replace(marker, '<script id="engine">\n' + eng + '\n</script>')
open(os.path.join(root, 'index.html'), 'w', encoding='utf-8').write(out)
print('built index.html', len(out), 'bytes')
