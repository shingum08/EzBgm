#!/usr/bin/env python3
"""Salamander Grand Piano V3(Yamaha C5, Alexander Holm, CC BY 3.0) → 곡 스케치 피아노 음원 두 벌.

  sounds/piano.sf3          사운드폰트 재생용(SpessaSynth). 30개 음(단3도 간격) × 세기 4단계, Ogg Vorbis 압축(SF3).
                            GeneralUser GS의 0번(어쿠스틱 그랜드) 대신 이 프리셋이 먼저 쓰인다(playback.js priorityOrder).
  sounds/piano/<MIDI>.mp3   샘플 재생용(대화창 앱 등 사운드폰트를 못 받는 곳). 30개 음 × 중간 세기 1단계.

처리: 스테레오 → 모노, 44.1kHz, 앞 무음 잘라 내기(첫 −45dB 지점 2ms 전), 음높이별 길이(낮은 음 8초 → 높은 음 2.2초) + 끝 0.4초 페이드,
      Salamander 재조율(retuned) 센트값을 fineTune으로, 세기 단계 사이 음량 차이는 원본 그대로(전체만 최고 −1dBFS로).
사용: python3 tools/build_piano.py <SalamanderGrandPiano 폴더> [--out sounds]
      (git clone https://github.com/sfzinstruments/SalamanderGrandPiano — 저장소에는 결과물만 넣는다)"""
import os, sys, re, struct, subprocess, argparse, math, tempfile
import numpy as np

NOTES = ['A0', 'C1', 'D#1', 'F#1', 'A1', 'C2', 'D#2', 'F#2', 'A2', 'C3', 'D#3', 'F#3', 'A3', 'C4', 'D#4', 'F#4', 'A4', 'C5', 'D#5', 'F#5',
         'A5', 'C6', 'D#6', 'F#6', 'A6', 'C7', 'D#7', 'F#7', 'A7', 'C8']
PC = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}
def midi_of(n): m = re.match(r'([A-G]#?)(-?\d)', n); return 12 * (int(m.group(2)) + 1) + PC[m.group(1)]
# 세기 4단계: Salamander 층 → SF2 velRange (Salamander 원래 경계: v6 47–50, v10 73–80, v13 97–104, v16 121–127)
LAYERS = [(6, 1, 55), (10, 56, 80), (13, 81, 104), (16, 105, 127)]
MP3_LAYER = 11   # 샘플 재생용 한 단계(원래 81–88)
SR = 44100

def tune_cents(root):
    t = open(os.path.join(root, 'Data', 'tune_ret.txt')).read()
    return [int(v) for _, v in sorted((int(a), b) for a, b in re.findall(r'\$TUNE(\d+)\s+(-?\d+)', t))]

def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()

def shape(x, midi):
    thr = 10 ** (-45 / 20) * np.abs(x).max()
    on = int(np.argmax(np.abs(x) > thr)); on = max(0, on - int(0.002 * SR))
    x = x[on:]
    dur = min(8.0, max(2.2, 8.0 - (midi - 21) * 0.07))
    n = min(len(x), int(dur * SR)); x = x[:n].copy()
    f = int(0.4 * SR); x[-f:] *= np.linspace(1, 0, f) ** 2
    return x

def enc(x, fmt):
    with tempfile.NamedTemporaryFile(suffix='.f32') as t:
        t.write(x.astype(np.float32).tobytes()); t.flush()
        args = ['-c:a', 'libvorbis', '-q:a', '4', '-f', 'ogg'] if fmt == 'ogg' else ['-c:a', 'libmp3lame', '-q:a', '5', '-f', 'mp3']
        return subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', t.name] + args + ['-'], capture_output=True, check=True).stdout

# ─── SF3 쓰기 ───
def ck(tag, data):
    b = tag.encode() + struct.pack('<I', len(data)) + data
    return b + (b'\0' if len(data) % 2 else b'')
def lst(tag, *chunks): return ck('LIST', tag.encode() + b''.join(chunks))
def name20(s): return s.encode('ascii')[:19].ljust(20, b'\0')
def zstr(s): b = s.encode('utf-8') + b'\0'; return b + (b'\0' if len(b) % 2 else b'')
GEN = dict(keyRange=43, velRange=44, sampleID=53, sampleModes=54, overridingRootKey=58, fineTune=52, releaseVolEnv=38, initialAttenuation=48, instrument=41)
def g(op, val): return struct.pack('<Hh', GEN[op], val)
def grange(op, lo, hi): return struct.pack('<HBB', GEN[op], lo, hi)

def write_sf3(path, samples, zones):
    """samples: [(name, ogg bytes, root)], zones: [(lokey, hikey, lovel, hivel, sample index, root, cents)]"""
    smpl = b''; shdr = b''
    for nm, data, root in samples:
        st0 = len(smpl); smpl += data
        shdr += name20(nm) + struct.pack('<IIIIIBbHH', st0, len(smpl), 0, 0, SR, root, 0, 0, 0x11)   # 0x11 = 모노 + Vorbis 압축(SF3)
    shdr += name20('EOS') + b'\0' * 26
    # 악기: 전역 영역(놓을 때 0.7초 · 세기→음량 모듈레이터를 기본 960cB → 320cB로 — 세기 층마다 이미 음량 차이가 있다) + 영역들
    igen = g('releaseVolEnv', round(1200 * math.log2(0.7))); imod = struct.pack('<HHhHH', 0x0502, 48, 320, 0, 0)
    ibag = struct.pack('<HH', 0, 0)
    for lo, hi, vlo, vhi, si, root, cents in zones:
        ibag += struct.pack('<HH', len(igen) // 4, len(imod) // 10)
        igen += grange('keyRange', lo, hi) + grange('velRange', vlo, vhi) + g('overridingRootKey', root) + g('fineTune', cents) + g('sampleModes', 0) + g('sampleID', si)
    ibag += struct.pack('<HH', len(igen) // 4, len(imod) // 10)
    igen += b'\0' * 4; imod += b'\0' * 10
    inst = name20('Salamander Grand') + struct.pack('<H', 0) + name20('EOI') + struct.pack('<H', len(ibag) // 4 - 1)
    pgen = g('instrument', 0) + b'\0' * 4; pmod = b'\0' * 10
    pbag = struct.pack('<HH', 0, 0) + struct.pack('<HH', 1, 0)
    phdr = name20('Grand Piano') + struct.pack('<HHHIII', 0, 0, 0, 0, 0, 0) + name20('EOP') + struct.pack('<HHHIII', 0, 0, 1, 0, 0, 0)
    info = lst('INFO', ck('ifil', struct.pack('<HH', 3, 1)), ck('isng', zstr('EMU8000')), ck('INAM', zstr('SongSketch Salamander Grand Piano')),
               ck('IENG', zstr('Alexander Holm (samples); SongSketch (mapping)')),
               ck('ICOP', zstr('Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0')), ck('ICMT', zstr('Yamaha C5. 30 notes x 4 velocity layers, mono, Ogg Vorbis. Built by tools/build_piano.py')))
    sdta = lst('sdta', ck('smpl', smpl))
    pdta = lst('pdta', ck('phdr', phdr), ck('pbag', pbag), ck('pmod', pmod), ck('pgen', pgen), ck('inst', inst), ck('ibag', ibag), ck('imod', imod), ck('igen', igen), ck('shdr', shdr))
    body = b'sfbk' + info + sdta + pdta
    open(path, 'wb').write(b'RIFF' + struct.pack('<I', len(body)) + body)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('root'); ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'sounds'))
    a = ap.parse_args()
    S = os.path.join(a.root, 'Samples'); cents = tune_cents(a.root)
    roots = [midi_of(n) for n in NOTES]
    # 전체 음량 맞춤: 가장 센 층 최댓값 −1dBFS
    peak = max(np.abs(load(os.path.join(S, f'{n}v16.flac'))).max() for n in NOTES[::5])
    gain = 10 ** (-1 / 20) / peak
    samples, zones = [], []
    os.makedirs(os.path.join(a.out, 'piano'), exist_ok=True)
    for i, (n, root) in enumerate(zip(NOTES, roots)):
        lo = 0 if i == 0 else roots[i] - 1
        hi = 127 if i == len(NOTES) - 1 else roots[i] + 1
        for vel, vlo, vhi in LAYERS:
            x = shape(load(os.path.join(S, f'{n}v{vel}.flac')) * gain, root)
            zones.append((lo, hi, vlo, vhi, len(samples), root, cents[i]))
            samples.append((f'{n}v{vel}', enc(x, 'ogg'), root))
        # 샘플 재생용 mp3: 재조율 센트값을 음높이에 미리 반영(재생기는 반음 단위로만 옮긴다)
        x = shape(load(os.path.join(S, f'{n}v{MP3_LAYER}.flac')) * gain, root)
        if cents[i]:
            r = 2 ** (cents[i] / 1200); idx = np.arange(0, len(x) - 1, r); x = np.interp(idx, np.arange(len(x)), x).astype(np.float32)
        open(os.path.join(a.out, 'piano', f'{root}.mp3'), 'wb').write(enc(x, 'mp3'))
        print(n, root, cents[i], file=sys.stderr)
    write_sf3(os.path.join(a.out, 'piano.sf3'), samples, zones)
    tot = sum(len(d) for _, d, _ in samples); mp3 = sum(os.path.getsize(os.path.join(a.out, 'piano', f)) for f in os.listdir(os.path.join(a.out, 'piano')))
    print(f'piano.sf3 {len(samples)}개 샘플 {tot / 1e6:.1f}MB · piano/*.mp3 {len(roots)}개 {mp3 / 1e6:.1f}MB')

if __name__ == '__main__':
    main()
