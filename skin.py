"""EzBGM 스킨 입히기(한밤의 판 · 픽셀 게임 · 비단 물결): python3 skin.py  (저장소 맨 위에서)
app/template.html의 위쪽 기기 부분을 skin/shell.html로 바꾸고 skin/*.css를 넣는다. id는 모두 그대로라 기존 기능이 그대로 붙는다.
앞서 드린 '한밤의 판' 하나짜리가 이미 입혀져 있어도 그 위에 바꿔 입힌다. engine/은 건드리지 않는다.
스킨을 더 만들려면: skin/이름.css + shell.html의 <template id="frame-이름"> + NAMES와 고르기 단추에 이름 하나."""
import re, sys, os
R = os.path.dirname(os.path.abspath(__file__)); rd = lambda p: open(os.path.join(R, p), encoding='utf-8').read()
SK = ['hanbam', 'pixel', 'silk']; s = rd('app/template.html')
def sub(a, b):
    global s
    if s.count(a) != 1: sys.exit(f'자리를 못 찾음({s.count(a)}곳) — 템플릿이 바뀌었습니다. 아무것도 고치지 않았습니다: {a[:70]}')
    s = s.replace(a, b)
if 'id="frame-hanbam"' in s: sys.exit('스킨 셋이 이미 입혀져 있습니다. 고치려면 git checkout app/template.html 뒤에 다시 실행하세요')
one = 'id="hb"' in s   # 한밤의 판 하나짜리가 입혀진 상태
if one:
    a = s.index('/* ── 한밤의 판 '); a = s.rindex('<style>', 0, a); s = s[:a] + s[s.index('</style>', a) + 9:]
    a = s.index('/* 다듬기 · 받기 펼치기 */'); a = s.rindex('<script>', 0, a); s = s[:a] + s[s.index('</script>', a) + 10:]
    i = s.index('<div class="hb" id="hb">')
else: i = s.index('<div class="device" id="songCard"')
j = s.index('<div class="below">'); old = s[i:j]; new = rd('skin/shell.html')
ids = lambda t: set(re.findall(r'\bid="([^"]+)"', t)); miss = ids(old) - ids(new)
if miss: sys.exit('새 틀에 빠진 id: ' + ', '.join(sorted(miss)) + ' — 아무것도 고치지 않았습니다')
s = s[:i] + new + '\n' + s[j:]
css = '<style>\n' + rd('skin/base.css') + '</style>\n' + ''.join(f'<style id="skin-{n}" media="{"all" if n == SK[0] else "not all"}">\n{rd(f"skin/{n}.css")}</style>\n' for n in SK)
sub('<div class="page">', css + '<div class="page">')
if not one:
    sub('family=Space+Grotesk', 'family=IBM+Plex+Sans+KR:wght@400;500;600;700&family=Poppins:wght@400;500;600&family=Space+Grotesk')
    sub('base=Math.max(0,Math.floor(Math.max(nb,0)/4)*4)', 'base=Math.max(0,Math.floor(Math.max(nb,0)/8)*8)')
    sub("for(let r=0;r<4;r++){const row=document.createElement('div');row.className='g3row'", "for(let r=0;r<2;r++){const row=document.createElement('div');row.className='g3row'")
    sub("c.className='g3c';", "c.className='g3c';c.style.setProperty('--i',r*4+k);")
    sub("  $('#sTime').textContent=fmt(pos())+' / '", "  $('#strip').style.setProperty('--p',Math.min(1,pos()/(song.bars*16*spb())));\n  $('#sTime').textContent=fmt(pos())+' / '")
    s = s.replace('위 턴테이블 옆', '맨 위')
else: s = s.replace('IBM+Plex+Sans+KR:wght@400;500;700&family=Poppins:wght@400;600', 'IBM+Plex+Sans+KR:wght@400;500;600;700&family=Poppins:wght@400;500;600')
sub("$('#vinyl').classList.toggle('spin',on);", "$('#vinyl').classList.toggle('spin',on);document.body.classList.toggle('playing',on);if(song)document.body.style.setProperty('--bpm',song.tempo);")
open(os.path.join(R, 'app/template.html'), 'w', encoding='utf-8').write(s); print('입혔습니다 → python3 tools/build.py 로 index.html을 만드세요')
