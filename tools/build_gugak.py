#!/usr/bin/env python3
"""국립국악원 국악기 디지털 음원(단음, 공공누리 제1유형: 출처표시) → sounds/gugak.sf3

사극 카테고리가 쓰는 국악기. GM 번호는 비슷한 악기 자리에 넣어, 이 음원이 없는 재생기에서도 비슷한 소리가 난다.
  107 산조가야금(고토 자리) · 111 태평소(샤나이) · 110 산조아쟁(피들) · 20 생황(리드 오르간) · 15 양금(덜시머)
  68 대피리(오보에)
  77 산조대금(샤쿠하치, 폴더가 있을 때만) · 드럼 뱅크 128의 49번 '국악 킷'(KIT 표)
받는 곳: https://www.gugak.go.kr/digitaleum/front/monotone/list.do — 원본 WAV는 저장소에 넣지 않는다.
사용: python3 tools/build_gugak.py <푼 WAV들이 있는 폴더(하위 폴더까지 찾음)> [--out sounds/gugak.sf3]"""
import os, sys, glob, argparse, struct
import numpy as np, soundfile as sf, librosa
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_orchestra as B
SR = B.SR
def load(f):
    x, r = sf.read(f, always_2d=True); m = x.mean(1).astype(np.float32)
    return librosa.resample(m, orig_sr=r, target_sr=SR) if r != SR else m
def split(m, th=-34, gap=.18, mn=.3):
    """음계 녹음을 음 하나씩: 조용한 틈(gap초)으로 나눈다"""
    h = 441; r = np.array([np.sqrt((m[i:i + h] ** 2).mean()) for i in range(0, len(m) - h, h)]); db = 20 * np.log10(r + 1e-9)
    on = db > np.percentile(db, 99.5) + th; S = []; i = 0; g = int(gap * 100)
    while i < len(on):
        if not on[i]: i += 1; continue
        j = l = i
        while j < len(on) and j - l < g:
            if on[j]: l = j
            j += 1
        if l - i > mn * 100: S.append((max(0, i * h - 220), min(len(m), (l + 25) * h)))
        i = j
    return S
def pitch(x):
    y = x[int(.12 * SR):int(1.8 * SR)].astype(float); p, v, _ = librosa.pyin(y, fmin=60, fmax=1800, sr=SR, frame_length=4096); p = p[~np.isnan(p)]
    return (float(np.median(librosa.hz_to_midi(p))), float(np.ptp(np.percentile(librosa.hz_to_midi(p), [10, 90])))) if len(p) > 5 else (None, 9)
# 악기: (파일들(세기 약→강, 벨로시티 위 경계), 루프, 여운 초, 길이 초, 루프 시작, 루프 길이)
TONE = {
    'gaya':  ([('sanjo_gayageum_sus_mid_03.wav', 74), ('sanjo_gayageum_sus_loud_03.wav', 127)], False, .9, 3.2, 0, 0),
    'taep':  ([('태평소_민속악농음_중.wav', 80), ('태평소_민속악농음_강.wav', 127)], True, .16, 0, .9, 2.2),
    'ajaeng': ([('SanjoAjaeng_2.wav', 127)], True, .3, 0, 1.0, 2.2),
    'saeng': ([('생황_비브라토_중.wav', 127)], True, .25, 0, .9, 1.9),
    'yang':  ([('양금_강세별음계_중.wav', 127)], False, 1.0, 3.0, 0, 0),
    'piri':  ([('Daepiri Vib piano 8sec Scale.wav', 74), ('Daepiri Vib forte 8sec Scale.wav', 127)], True, .2, 0, .9, 2.2),
    'dae':   ([('산조대금*농음*중*.wav', 127)], True, .2, 0, .9, 2.2),
}
PRE = [(107, 'Gayageum', 'gaya'), (111, 'Taepyeongso', 'taep'), (110, 'Ajaeng', 'ajaeng'), (20, 'Saenghwang', 'saeng'), (15, 'Yanggeum', 'yang'), (68, 'Daepiri', 'piri'), (77, 'Daegeum', 'dae')]
# 국악 킷: 키 → ([(파일, 벨로시티 위 경계)], 길이, 감쇠 cB). 장구 1 덩(합장단)·2 덕(채편)·3 쿵(궁편) — 소리의 저음·고음 비율로 확인
KIT = {35: ([('jingo_1.wav', 127)], 1.6, 0), 36: ([('Yonggo_3.wav', 70), ('Yonggo_1.wav', 127)], .9, 0), 41: ([('Jwago_3.wav', 70), ('Jwago_1.wav', 127)], 1.2, 0),
       45: ([('Janggu_1_3.wav', 60), ('Janggu_1_1.wav', 127)], 1.3, 0), 38: ([('Janggu_2_3.wav', 60), ('Janggu_2_1.wav', 127)], .5, 30), 47: ([('Janggu_3_2.wav', 60), ('Janggu_3_1.wav', 127)], 1.2, 0),
       37: ([('Janggu_6_2.wav', 127)], .4, 40),
       46: ([('Kkwaenggwari_1_2.wav', 70), ('Kkwaenggwari_1_1.wav', 127)], 1.4, 60), 42: ([('Kkwaenggwari_4_2.wav', 70), ('Kkwaenggwari_4_1.wav', 127)], .25, 60),
       49: ([('Jing_1.wav', 127)], 7.0, 20)}
# 사물놀이 킷(50번): 꽹과리 둘(좌우, 뒤쪽 꽹과리는 조금 낮게)·장구 둘·북·징 — 키: (약, 강 파일, 길이, 감쇠 cB, 좌우, 조율 센트, 배타 묶음)
_K, _J = 'Kkwaenggwari_', 'Janggu_'
KIT2 = {46: (_K+'1_2', _K+'1_1', 1.0, 58, -210, 0, 5), 52: (_K+'2_2', _K+'2_1', 1.0, 58, -210, 0, 5), 44: (_K+'5_2', _K+'5_1', .32, 62, -210, 0, 5), 42: (_K+'4_2', _K+'4_1', .12, 70, -210, 0, 5),
        51: (_K+'2_2', _K+'2_1', 1.0, 62, 230, -95, 6), 53: (_K+'3_3', _K+'3_1', 1.0, 62, 230, -95, 6), 59: (_K+'5_3', _K+'5_2', .32, 66, 230, -95, 6), 80: (_K+'4_3', _K+'4_1', .12, 74, 230, -95, 6),
        45: (_J+'1_3', _J+'1_1', .55, 14, -100, 0, 0), 38: (_J+'2_3', _J+'2_1', .3, 18, -100, 0, 0), 37: (_J+'6_2', _J+'2_2', .3, 18, -100, 0, 0), 47: (_J+'3_2', _J+'3_1', .5, 18, -100, 0, 0),
        48: (_J+'1_3', _J+'1_2', .55, 14, 120, 60, 0), 40: (_J+'2_3', _J+'5_1', .3, 18, 120, 60, 0), 39: (_J+'5_3', _J+'2_2', .3, 18, 120, 60, 0), 50: (_J+'3_2', _J+'3_1', .5, 18, 120, 60, 0),
        36: ('Yonggo_3', 'Yonggo_1', .4, 18, 25, 0, 0), 41: ('Jwago_3', 'Jwago_1', .9, 10, 25, 0, 0), 35: ('jingo_2', 'jingo_1', 1.4, 0, 0, 0, 0), 49: ('Jing_2', 'Jing_1', 5.0, 75, -25, 0, 0)}
def main():
    ap = argparse.ArgumentParser(); ap.add_argument('src'); ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'sounds', 'gugak.sf3')); a = ap.parse_args()
    find = lambda n: next(iter(sorted(glob.glob(os.path.join(glob.escape(a.src), '**', n), recursive=True))), None)
    samples, insts, pres = [], [], []; Z = {}
    for key, (layers, loop, rel, dur, ls0, ll) in TONE.items():
        zones = []; vlo = 0
        for fn, vhi in layers:
            f = find(fn)
            if not f: print('없음(건너뜀):', fn); continue
            m = load(f); got = {}
            for s, e in split(m):
                x = B.trim_onset(m[s:e]); p, sp = pitch(x)
                if p is None or len(x) < .5 * SR: continue
                n = int(round(p))
                if n in got and len(got[n][0]) >= len(x): continue
                got[n] = (x, -round((p - n) * 100), sp)
            zs = []
            for n in sorted(got):
                x, cents, sp = got[n]
                if loop and sp > 2.5: continue
                y, l0, l1, ok = None, 0, 0, False
                if loop:
                    for L in (ll, 1.5, 1.0, .6):
                        r = B.make_loop(B.norm(x, 'rms'), ls0, L, .25)
                        if r: (y, l0, l1), ok = r, True; break
                if y is None: y = B.fade_to(B.norm(x, 'rms' if loop else 'peak'), dur or 4, .4)
                zs.append(dict(root=n, cents=cents, loop=ok, si=len(samples), vlo=vlo, vhi=vhi)); samples.append((f'{key}{n}_{vhi}', B.enc(y), n, l0, l1))
            for i, z in enumerate(zs):
                z['lo'] = 0 if i == 0 else (zs[i - 1]['root'] + z['root']) // 2 + 1; z['hi'] = 127 if i == len(zs) - 1 else (z['root'] + zs[i + 1]['root']) // 2
            zones += zs; vlo = vhi + 1; print(key, fn, [(z['root'], z['cents'], z['loop']) for z in zs])
        Z[key] = (zones, rel)
    for prog, name, key in PRE:
        if Z[key][0]: pres.append((0, prog, name, len(insts))); insts.append((name, Z[key][1], Z[key][0]))
    kz = []
    for k, (ls, dur, att) in KIT.items():
        vlo = 0
        for fn, vhi in ls:
            f = find(fn); x = B.fade_to(B.norm(B.trim_onset(load(f)), 'peak'), dur, min(.5, dur * .4))
            kz.append(dict(lo=k, hi=k, vlo=vlo, vhi=vhi, root=k, cents=0, loop=False, si=len(samples), att=att, excl=5 if k in (42, 46, 44) else 0)); samples.append((f'kit{k}_{vhi}', B.enc(x), 60, 0, 0)); vlo = vhi + 1
    pres.append((128, 49, 'Gugak Kit', len(insts))); insts.append(('Gugak Kit', 2.0, kz))
    kz = []; SI = {}
    for k, (lo, hi, dur, att, pan, cents, ex) in KIT2.items():
        for fn, vlo, vhi in ((lo, 0, 79), (hi, 80, 127)):
            if (fn, dur) not in SI: SI[fn, dur] = len(samples); samples.append((f'sm_{fn}'[:19], B.enc(B.fade_to(B.norm(B.trim_onset(load(find(fn + '.wav'))), 'peak'), dur, min(.5, dur * .4))), 60, 0, 0))
            kz.append(dict(lo=k, hi=k, vlo=vlo, vhi=vhi, root=k, cents=cents, loop=False, si=SI[fn, dur], att=att, pan=pan, excl=ex))
    pres.append((128, 50, 'Samulnori Kit', len(insts))); insts.append(('Samulnori Kit', 2.0, kz))
    B.write_sf3(a.out, samples, insts, pres, ('SongSketch Gugak', 'National Gugak Center (samples); SongSketch (mapping)', 'Gugak instrument digital sounds, National Gugak Center of Korea (gugak.go.kr), KOGL Type 1 (attribution)', 'Mono, Ogg Vorbis. Built by tools/build_gugak.py'))
    print(f'{a.out}: 샘플 {len(samples)} · 프리셋 {len(pres)} · {os.path.getsize(a.out) / 1e6:.1f}MB')
if __name__ == '__main__': main()
