#!/usr/bin/env python3
"""VSCO 2 Community Edition(Versilian Studios, CC0) + VCSL(Versilian Community Sample Library, CC0) → sounds/orchestra.sf3

곡 스케치 사운드폰트 재생(SpessaSynth)에서 GeneralUser GS보다 먼저 쓰이는 오케스트라 악기(playback.js priorityOrder).
GM 프로그램 자리에 넣는다:
  40 바이올린(섹션) · 41 비올라(섹션) · 42 첼로(섹션) · 43 콘트라베이스 · 44 스피카토 현악(GM 트레몰로 자리, 곡 스케치 'spic')
  46 하프 · 47 팀파니 · 48·49 현악 합주(콘트라베이스·첼로·비올라·바이올린 음역 나눔)
  56 트럼펫 · 57 트롬본 · 58 튜바 · 60 호른 · 61 금관 합주(튜바·트롬본·호른·트럼펫 겹침)
  드럼 뱅크 128의 48번 '오케스트라 킷': 35·36 콘서트 큰북 · 41·43 팀파니 · 49·57 심벌즈 · 51 서스펜디드 심벌 · 52·53 심벌 스웰(2초·4초) · 55 공
처리: 스테레오 → 모노 44.1kHz, 앞 무음 자르기, 음마다 음량 맞추기(지속음 RMS, 한 번 치는 소리는 최고점),
      지속음은 0.9초 뒤부터 2.4초 구간을 0.3초 크로스페이드 루프로(길게 끄는 패드·코드가 끊기지 않게), 음높이는 pYIN으로 재서 fineTune.
      VSCO 파일 이름의 음 이름은 실제보다 한 옥타브 낮다(하프 제외) — 잰 음높이로 확인.
사용: python3 tools/build_orchestra.py <VSCO-2-CE 폴더> <VCSL 폴더> [--out sounds/orchestra.sf3]
      (git clone https://github.com/sgossner/VSCO-2-CE · https://github.com/sgossner/VCSL — 필요한 폴더만 sparse checkout, 저장소에는 결과물만)"""
import os, sys, re, glob, math, struct, argparse, subprocess, tempfile
import numpy as np

SR = 44100
PC = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}

# 악기 샘플 묶음: (폴더, 고를 세기 층 — 앞에서부터 있는 것, 지속음 루프?, 놓을 때 초, 이름 옥타브 보정, 한 번 치는 소리 길이)
SETS = {
    'vln':  ('V', 'Strings/Violin Section/susVib', ['_v2.wav'], True, 0.35, 12, 0),
    'vla':  ('V', 'Strings/Viola Section/susvib', ['_v2_1.wav'], True, 0.35, 12, 0),
    'vc':   ('V', 'Strings/Cello Section/susvib', ['_v3_1.wav', '_v1_1.wav'], True, 0.35, 12, 0),
    'cb':   ('V', 'Strings/Solo Contrabass/SusNV', ['_v3_rr1.wav', '_v1_rr1.wav'], True, 0.3, 12, 0),
    'vlnS': ('V', 'Strings/Violin Section/Spic', ['_v2_rr1.wav'], False, 0.12, 12, 1.0),
    'vcS':  ('V', 'Strings/Cello Section/spic', ['_v2_RR1.wav'], False, 0.12, 12, 1.0),
    'hn':   ('V', 'Brass/F Horn/sus', ['_v3_1.wav', '_v2_1.wav', '_v1_1.wav'], True, 0.3, 12, 0),
    'tpt':  ('V', 'Brass/Trumpet/sus', ['_v3_rr1.wav', '_v1_rr1.wav'], True, 0.25, 12, 0),
    'tbn':  ('V', 'Brass/Tenor Trombone/sus', ['_v2_1.wav', '_v3_1.wav', '_v1_1.wav'], True, 0.25, 12, 0),
    'tuba': ('V', 'Brass/Tuba/sus', ['_v2_rr1_Mid.wav', '_v1_rr1_Mid.wav'], True, 0.3, 12, 0),
    'harp': ('V', 'Strings/Harp', ['_mf.wav', '_f.wav', '_mp.wav'], False, 1.2, 0, 3.5),
}
TIMP = ('V', 'Percussion/Timpani', r'Timpani\d_Hit_v3_rr1_Sum\.wav$')
# 드럼 킷(뱅크 128, 48번): 키 → [(파일, 세기 범위)]
KIT = {
    (35, 36): [('C', 'Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v5_rr1_Sum.wav', 1, 100),
               ('C', 'Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v7_rr1_Sum.wav', 101, 127)],
    (49, 57): [('C', 'Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_mf1.wav', 1, 90),
               ('C', 'Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_ff2.wav', 91, 127)],
    (51,): [('C', 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_f1.wav', 1, 127)],
    (52,): [('C', 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_cresc_2s.wav', 1, 127)],
    (53,): [('C', 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_cresc_4s.wav', 1, 127)],
    (55,): [('C', 'Idiophones/Struck Idiophones/Gong 1/gong_f.wav', 1, 127)],
}
KIT_DUR = {35: 3.0, 49: 5.0, 51: 4.0, 52: 3.2, 53: 5.2, 55: 6.0}

# 프리셋: (뱅크, 프로그램, 이름, [(묶음, 낮은 키, 높은 키, 감쇠 cB)])
PRESETS = [
    (0, 40, 'Violin Section', [('vln', 0, 127, 0)]),
    (0, 41, 'Viola Section', [('vla', 0, 127, 0)]),
    (0, 42, 'Cello Section', [('vc', 0, 127, 0)]),
    (0, 43, 'Contrabass', [('cb', 0, 127, 0)]),
    (0, 44, 'Spiccato Strings', [('vcS', 0, 59, 0), ('vlnS', 60, 127, 0)]),
    (0, 46, 'Harp', [('harp', 0, 127, 0)]),
    (0, 48, 'Strings Ensemble', [('cb', 0, 40, 0), ('vc', 41, 55, 0), ('vla', 56, 62, 0), ('vln', 63, 127, 0)]),
    (0, 49, 'Slow Strings', [('cb', 0, 40, 0), ('vc', 41, 55, 0), ('vla', 56, 62, 0), ('vln', 63, 127, 0)]),
    (0, 56, 'Trumpet', [('tpt', 0, 127, 0)]),
    (0, 57, 'Trombone', [('tbn', 0, 127, 0)]),
    (0, 58, 'Tuba', [('tuba', 0, 127, 0)]),
    (0, 60, 'French Horn', [('hn', 0, 127, 0)]),
    (0, 61, 'Brass Section', [('tuba', 0, 39, 0), ('tbn', 34, 62, 30), ('hn', 50, 77, 30), ('tpt', 62, 127, 30)]),
]

def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()

def trim_onset(x, db=-40):
    thr = 10 ** (db / 20) * (np.abs(x).max() + 1e-9)
    on = int(np.argmax(np.abs(x) > thr)); return x[max(0, on - int(0.003 * SR)):]

def measure_pitch(x):
    import librosa
    y = x[int(0.25 * SR):int(1.75 * SR)]
    if len(y) < SR // 2: y = x[:int(1.5 * SR)]
    f0, v, _ = librosa.pyin(y, fmin=28, fmax=2100, sr=SR, frame_length=4096)
    return float(np.nanmedian(librosa.hz_to_midi(f0[v]))) if np.any(v) else None

def zc_up(x, i, span=400):
    """i 근처(±span)의 위로 지나는 영점"""
    lo, hi = max(1, i - span), min(len(x) - 1, i + span)
    seg = np.where((x[lo - 1:hi - 1] < 0) & (x[lo:hi] >= 0))[0]
    return lo + int(seg[np.argmin(np.abs(seg + lo - i))]) if len(seg) else i

def make_loop(x, start=0.9, length=2.4, xf=0.3):
    """크로스페이드 루프: 루프 끝 직전 xf초를 루프 시작 직전 xf초와 섞어, 끝 → 시작으로 넘어갈 때 이어지게"""
    ls = zc_up(x, int(start * SR)); le = zc_up(x, int((start + length) * SR))
    n = int(xf * SR)
    if le + 64 > len(x) or ls - n < 0: return None
    y = x[:le].copy(); w = np.linspace(0, 1, n, dtype=np.float32)
    y[le - n:le] = x[le - n:le] * (1 - w) + x[ls - n:ls] * w
    y = np.concatenate([y, x[ls:ls + 64]])   # 루프 끝 뒤 보간용 여유
    return y, ls, le

def norm(x, kind):
    if kind == 'rms':
        body = x[int(0.2 * SR):int(2.2 * SR)] if len(x) > int(2.2 * SR) else x
        return x * (10 ** (-18 / 20) / (np.sqrt(np.mean(body ** 2)) + 1e-9))
    return x * (10 ** (-3 / 20) / (np.abs(x).max() + 1e-9))

def fade_to(x, dur, f=0.3):
    n = min(len(x), int(dur * SR)); x = x[:n].copy(); k = min(n, int(f * SR)); x[-k:] *= np.linspace(1, 0, k) ** 2; return x

def enc(x):
    with tempfile.NamedTemporaryFile(suffix='.f32') as t:
        t.write(np.clip(x, -1, 1).astype(np.float32).tobytes()); t.flush()
        return subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', t.name, '-c:a', 'libvorbis', '-q:a', '3', '-f', 'ogg', '-'], capture_output=True, check=True).stdout

# ─── SF3 쓰기 (build_piano.py와 같은 틀, 여러 악기·프리셋·루프) ───
def ck(tag, data):
    b = tag.encode() + struct.pack('<I', len(data)) + data
    return b + (b'\0' if len(data) % 2 else b'')
def lst(tag, *chunks): return ck('LIST', tag.encode() + b''.join(chunks))
def name20(s): return s.encode('ascii')[:19].ljust(20, b'\0')
def zstr(s): b = s.encode('utf-8') + b'\0'; return b + (b'\0' if len(b) % 2 else b'')
GEN = dict(keyRange=43, velRange=44, sampleID=53, sampleModes=54, overridingRootKey=58, fineTune=52, releaseVolEnv=38, attackVolEnv=34,
           initialAttenuation=48, instrument=41, exclusiveClass=57, pan=17)
def g(op, val): return struct.pack('<Hh', GEN[op], int(val))
def grange(op, lo, hi): return struct.pack('<HBB', GEN[op], lo, hi)
def tc(sec): return round(1200 * math.log2(max(0.001, sec)))

def write_sf3(path, samples, instruments, presets, meta=('SongSketch Orchestra', 'Versilian Studios (samples); SongSketch (mapping)', 'VSCO 2 Community Edition and VCSL by Versilian Studios LLC, CC0 1.0', 'Mono, Ogg Vorbis, crossfade loops. Built by tools/build_orchestra.py')):
    """samples: [(name, ogg, root, loopStart, loopEnd)] · instruments: [(name, release, [zone dict])] · presets: [(bank, prog, name, inst index)]"""
    smpl = b''; shdr = b''
    for nm, data, root, ls, le in samples:
        st0 = len(smpl); smpl += data
        shdr += name20(nm) + struct.pack('<IIIIIBbHH', st0, len(smpl), ls, le, SR, root, 0, 0, 0x11)   # 0x11 = 모노 + Vorbis(SF3), 루프는 샘플 시작 기준 프레임
    shdr += name20('EOS') + b'\0' * 26
    igen = b''; imod = b''; ibag = b''; inst = b''
    for iname, rel, zones in instruments:
        inst += name20(iname) + struct.pack('<H', len(ibag) // 4)
        ibag += struct.pack('<HH', len(igen) // 4, len(imod) // 10)
        igen += g('releaseVolEnv', tc(rel))   # 전역 영역
        for z in zones:
            ibag += struct.pack('<HH', len(igen) // 4, len(imod) // 10)
            igen += grange('keyRange', z['lo'], z['hi']) + grange('velRange', z.get('vlo', 0), z.get('vhi', 127))
            if z.get('att'): igen += g('initialAttenuation', z['att'])
            if z.get('pan'): igen += g('pan', z['pan'])
            if z.get('excl'): igen += g('exclusiveClass', z['excl'])
            igen += g('overridingRootKey', z['root']) + g('fineTune', z.get('cents', 0)) + g('sampleModes', 1 if z['loop'] else 0) + g('sampleID', z['si'])
    inst += name20('EOI') + struct.pack('<H', len(ibag) // 4)
    ibag += struct.pack('<HH', len(igen) // 4, len(imod) // 10); igen += b'\0' * 4; imod += b'\0' * 10
    phdr = b''; pbag = b''; pgen = b''
    for bank, prog, pname, ii in sorted(presets, key=lambda p: (p[0], p[1])):
        phdr += name20(pname) + struct.pack('<HHHIII', prog, bank, len(pbag) // 4, 0, 0, 0)
        pbag += struct.pack('<HH', len(pgen) // 4, 0); pgen += g('instrument', ii)
    phdr += name20('EOP') + struct.pack('<HHHIII', 0, 0, len(pbag) // 4, 0, 0, 0)
    pbag += struct.pack('<HH', len(pgen) // 4, 0); pgen += b'\0' * 4; pmod = b'\0' * 10
    info = lst('INFO', ck('ifil', struct.pack('<HH', 3, 1)), ck('isng', zstr('EMU8000')), ck('INAM', zstr(meta[0])),
               ck('IENG', zstr(meta[1])),
               ck('ICOP', zstr(meta[2])),
               ck('ICMT', zstr(meta[3])))
    sdta = lst('sdta', ck('smpl', smpl))
    pdta = lst('pdta', ck('phdr', phdr), ck('pbag', pbag), ck('pmod', pmod), ck('pgen', pgen), ck('inst', inst), ck('ibag', ibag), ck('imod', imod), ck('igen', igen), ck('shdr', shdr))
    body = b'sfbk' + info + sdta + pdta
    open(path, 'wb').write(b'RIFF' + struct.pack('<I', len(body)) + body)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('vsco'); ap.add_argument('vcsl')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'sounds', 'orchestra.sf3')); a = ap.parse_args()
    root = {'V': a.vsco, 'C': a.vcsl}
    samples = []; setzones = {}
    for key, (src, folder, layers, loop, rel, octfix, dur) in SETS.items():
        files = glob.glob(os.path.join(root[src], folder, '*.wav')); bynote = {}
        for f in files:
            m = re.search(r'_([A-G]#?)(-?\d)(_|\.)', os.path.basename(f))
            if not m: continue
            note = 12 * (int(m.group(2)) + 1) + PC[m.group(1)] + octfix
            for rank, suf in enumerate(layers):
                if f.endswith(suf) and (note not in bynote or rank < bynote[note][0]): bynote[note] = (rank, f)
        zones = []
        for note in sorted(bynote):
            x = trim_onset(load(bynote[note][1]))
            p = measure_pitch(x); cents = 0
            if p is not None:
                d = p - note; d -= 12 * round(d / 12)   # 옥타브 오검출은 버리고 센트만
                if abs(d) < 0.6: cents = -round(d * 100)
            if loop:
                lp = make_loop(norm(x, 'rms'))
                if lp is None: y, ls, le, lpok = fade_to(norm(x, 'rms'), 6), 0, 0, False
                else: (y, ls, le), lpok = lp, True
            else: y, ls, le, lpok = fade_to(norm(x, 'peak'), dur), 0, 0, False
            zones.append(dict(root=note, cents=cents, loop=lpok, si=len(samples)))
            samples.append((f'{key}{note}', enc(y), note, ls, le))
            print(key, note, f'{cents:+d}c', 'loop' if lpok else '', file=sys.stderr)
        for i, z in enumerate(zones):   # 이웃 샘플 사이 가운데에서 나눈다
            z['lo'] = 0 if i == 0 else (zones[i - 1]['root'] + z['root']) // 2 + 1
            z['hi'] = 127 if i == len(zones) - 1 else (z['root'] + zones[i + 1]['root']) // 2
        setzones[key] = (zones, rel)
    # 팀파니: 북 다섯 개(음높이를 재서)
    tz = []
    for f in sorted(glob.glob(os.path.join(root[TIMP[0]], TIMP[1], '*.wav'))):
        if not re.search(TIMP[2], os.path.basename(f)): continue
        x = trim_onset(load(f)); p = measure_pitch(x) or 40.0; note = int(round(p))
        tz.append(dict(root=note, cents=-round((p - note) * 100), loop=False, si=len(samples)))
        samples.append((f'timp{note}', enc(fade_to(norm(x, 'peak'), 4.0)), note, 0, 0))
    tz.sort(key=lambda z: z['root'])
    for i, z in enumerate(tz):
        z['lo'] = 0 if i == 0 else (tz[i - 1]['root'] + z['root']) // 2 + 1
        z['hi'] = 127 if i == len(tz) - 1 else (z['root'] + tz[i + 1]['root']) // 2
    setzones['timp'] = (tz, 1.5)
    # 악기·프리셋
    instruments = []; presets = []
    for bank, prog, pname, parts in PRESETS:
        zs = []
        for key, lo, hi, att in parts:   # 묶음 영역을 이 프리셋의 음역으로 자르고, 맨 아래·맨 위 영역은 음역 끝까지 늘린다(빈 키가 없게)
            mine = [dict(z, lo=max(lo, z['lo']), hi=min(hi, z['hi']), att=att) for z in setzones[key][0] if max(lo, z['lo']) <= min(hi, z['hi'])]
            if not mine:   # 음역 안에 샘플 근음이 없으면 가장 가까운 샘플 하나로
                z = min(setzones[key][0], key=lambda z: abs(z['root'] - (lo + hi) / 2)); mine = [dict(z, lo=lo, hi=hi, att=att)]
            mine[0]['lo'] = lo; mine[-1]['hi'] = hi; zs += mine
        rel = max(setzones[k][1] for k, *_ in parts)
        presets.append((bank, prog, pname, len(instruments))); instruments.append((pname, rel, zs))
    presets.append((0, 47, 'Timpani', len(instruments))); instruments.append(('Timpani', 1.5, setzones['timp'][0]))
    # 오케스트라 킷
    kz = []
    for keys, files in KIT.items():
        dur = KIT_DUR.get(keys[0], 4.0)
        for src, rel_path, vlo, vhi in files:
            x = fade_to(norm(trim_onset(load(os.path.join(root[src], rel_path))), 'peak'), dur, 0.5)
            si = len(samples); samples.append((f'kit{keys[0]}_{vhi}', enc(x), 60, 0, 0))
            for k in keys: kz.append(dict(lo=k, hi=k, vlo=vlo, vhi=vhi, root=k, cents=0, loop=False, si=si))
    timp_lo, timp_hi = tz[1], tz[-2] if len(tz) > 2 else tz[-1]
    for k, z in ((41, timp_lo), (43, timp_hi)): kz.append(dict(z, lo=k, hi=k, vlo=0, vhi=127, root=k, cents=0))   # 북 소리 그대로(조율하지 않음)
    presets.append((128, 48, 'Orchestra Kit', len(instruments))); instruments.append(('Orchestra Kit', 2.0, kz))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    write_sf3(a.out, samples, instruments, presets)
    print(f'{a.out}: 샘플 {len(samples)}개 · 프리셋 {len(presets)}개 · {os.path.getsize(a.out) / 1e6:.1f}MB')

if __name__ == '__main__':
    main()
