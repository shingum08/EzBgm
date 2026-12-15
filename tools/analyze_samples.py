#!/usr/bin/env python3
"""사용자 샘플 음악 → 카테고리별 생성 통계(tools/data/style_stats.json · engine/style_stats.js) + 규칙 보고서.

샘플 폴더 구조 (samples/ 는 저장소에 올리지 않는다 — .gitignore):
  samples/<카테고리 id>/곡.mid | .midi | .musicxml | .mxl | .xml | .mp3 | .wav | .ogg | .flac | .m4a
  samples/<카테고리 id>/style.json   (선택) {"name": "게임 · 우주 탐험", "base": "rpg", "group": "game", "ex": "예시 문장", "weight": 0.7}
카테고리 id가 이미 있는 카테고리(battle, lofi …)면 그 카테고리의 편곡에 분석 통계를 섞고,
새 id면 style.json의 base 카테고리 편곡(악기·드럼·반주)을 빌려 새 카테고리를 만든다.

분석 (곡마다)
  MIDI·악보  음표를 그대로 읽는다. 멜로디 = 이름(melody·lead·vocal…)이 붙은 트랙, 없으면 가장 높고 단선율에 가까운 트랙, 그래도 없으면 윗소리(skyline).
  오디오      basic-pitch(Spotify, Apache-2.0, ONNX)로 음표 추출 → 윗소리 = 멜로디, librosa 박 추적 → 템포·마디, 크로마 → 코드.
              (보컬 분리 모델을 쓸 수 없어 보컬이 큰 곡은 멜로디가 덜 정확하다. 연주곡·MIDI가 가장 정확하다.)
  공통        조성(Krumhansl–Kessler) → 반마디 코드(구성음 틀 맞추기) → 4마디 블록 유사도로 섹션 나누기
              → 역할(인트로·벌스·후렴·브리지·아웃트로) → analyze_pop.stats_timed와 같은 스키마의 통계.

법적 선: 원곡 음표열·코드열은 남기지 않는다. 진행·종지·마디 리듬·형식 목록은 서로 다른 곡 2곡 이상에서 나온 항목만 남긴다
(샘플이 1~2곡이면 목록 항목 없이 분포·수치만 남는다).

사용: python3 tools/analyze_samples.py samples/ [--only lofi,battle] [--report docs/STYLES.md]"""
import os, sys, json, math, argparse, collections, statistics as st, warnings
warnings.filterwarnings('ignore')
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import analyze_pop as AP

OUT = os.path.join(HERE, 'data', 'style_stats.json')
OUT_JS = os.path.join(HERE, '..', 'engine', 'style_stats.js')
MIDI_EXT = ('.mid', '.midi'); SCORE_EXT = ('.musicxml', '.mxl', '.xml'); AUDIO_EXT = ('.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac')
MEL_HINT = ('melody', 'lead', 'vocal', 'voice', 'mel', 'solo', '멜로디', '리드', '보컬', 'main')

# ═══════════ 음표 읽기 → [(시작초, 끝초, 음높이, 세기, 트랙)] + 박 시각 ═══════════
def load_midi(path):
    import pretty_midi
    pm = pretty_midi.PrettyMIDI(path)
    ts = pm.time_signature_changes
    if ts and ts[0].numerator in (3, 6, 9, 12): raise ValueError(f'{ts[0].numerator}/{ts[0].denominator} 박자 — 4/4만 분석합니다')
    beats = list(pm.get_beats())
    tracks = []
    for i, ins in enumerate(pm.instruments):
        if ins.is_drum or not ins.notes: continue
        tracks.append({'name': (ins.name or '').lower(), 'prog': ins.program, 'notes': [(n.start, n.end, n.pitch, n.velocity) for n in ins.notes]})
    tempo = float(pm.get_tempo_changes()[1][0]) if len(pm.get_tempo_changes()[1]) else 120.0
    return tracks, beats, tempo, None

def load_score(path):
    import music21 as m21
    sc = m21.converter.parse(path)
    mm = sc.flatten().getElementsByClass('MetronomeMark')
    bpm = float(mm[0].number) if mm and mm[0].number else 100.0
    ts = sc.flatten().getElementsByClass('TimeSignature')
    if ts and ts[0].numerator in (3, 6, 9, 12): raise ValueError(f'{ts[0].ratioString} 박자 — 4/4만 분석합니다')
    spb = 60.0 / bpm; tracks = []
    for k, part in enumerate(sc.parts):
        notes = []
        for n in part.flatten().notes:
            ps = [n.pitch] if isinstance(n, m21.note.Note) else list(n.pitches)
            for p in ps: notes.append((float(n.offset) * spb, float(n.offset + n.duration.quarterLength) * spb, p.midi, 80))
        if notes: tracks.append({'name': (part.partName or '').lower() + (' melody' if k == 0 else ''), 'prog': 0, 'notes': notes})
    end = max(e for t in tracks for _, e, _, _ in t['notes'])
    return tracks, [i * spb for i in range(int(end / spb) + 2)], bpm, None

def load_audio(path, max_sec=240):
    import numpy as np, librosa
    from basic_pitch.inference import predict
    import basic_pitch
    model = os.path.join(os.path.dirname(basic_pitch.__file__), 'saved_models', 'icassp_2022', 'nmp.onnx')
    y, sr = librosa.load(path, sr=22050, mono=True, duration=max_sec)
    # 임시 파일은 작업마다 따로(병렬 분석 때 같은 파일을 덮어써 다른 곡 음표를 읽던 문제 — v4에서 고침)
    import soundfile as sf, tempfile
    fd, tmp = tempfile.mkstemp(suffix='.wav', prefix='ss_'); os.close(fd)
    try:
        sf.write(tmp, y, sr)
        _, _, ev = predict(tmp, model, onset_threshold=0.5, frame_threshold=0.3, minimum_note_length=80)
    finally:
        os.remove(tmp)
    notes = [(float(s), float(e), int(p), int(127 * min(1.0, float(a)))) for s, e, p, a, *_ in ev]
    _, bt = librosa.beat.beat_track(y=y, sr=sr, units='time')
    beats = list(bt)
    if len(beats) < 16: raise ValueError('박을 찾지 못했습니다')
    tempo = 60 / float(np.median(np.diff(bt)))
    # 크로마 두 가지: 전체(화음) · 베이스 음역 C1~B3(근음) — v5
    C = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=512)
    Cb = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=512, fmin=librosa.note_to_hz('C1'), n_octaves=3)
    n = min(C.shape[1], Cb.shape[1]); C, Cb = C[:, :n], Cb[:, :n]   # 두 크로마의 프레임 수가 하나 다를 때가 있다
    ft = librosa.frames_to_time(np.arange(n), sr=sr, hop_length=512)
    return [{'name': 'audio', 'prog': 0, 'notes': notes}], beats, tempo, {'C': C, 'Cb': Cb, 'ft': ft}

# ═══════════ 오디오 박·마디 (v5) ═══════════
# Journey's End(사용자 악보 26마디)에서 확인: 박 추적이 진짜 박의 1.5배(82 → 123BPM)로 잡히는 곡이 있다(셋잇단 반주).
# 4박 마디로 자르면 코드가 1.5마디마다 바뀌는 것처럼 보이고, 마디 경계에 두 코드가 섞인 가짜 반마디 코드가 생겼다.
def _seg(F, X, t0, t1):
    import numpy as np
    sl = (F['ft'] >= t0) & (F['ft'] < t1)
    return X[:, sl].mean(1) if sl.any() else np.zeros(12)
def _beat_nov(F, beats):
    import numpy as np
    Cs = np.stack([_seg(F, F['C'], a, b) for a, b in zip(beats, beats[1:])], 1)
    Cn = Cs / (np.linalg.norm(Cs, axis=0) + 1e-9)
    return np.r_[0, 1 - np.sum(Cn[:, 1:] * Cn[:, :-1], axis=0)]
def _conc(nov, P):
    return max(nov[p::P].mean() for p in range(P)) / (nov.mean() + 1e-9)
def regrid(beats, f):
    import numpy as np
    return list(np.interp(np.arange(0, len(beats) - 1, f), np.arange(len(beats)), beats))
def two_thirds(F, beats):
    """화성 변화가 4·8박이 아니라 6박 주기로 몰리면 박을 1.5배로 넓힌다(진짜 4/4 한 마디 = 추적 박 6개).
    중점 8개 버전에서 맞춘 문턱 0.08: Journey's End +0.17, 아리안오브 +0.21·+0.16 / 로아룬 −0.39·−0.69, 별빛 등대 −0.16·−0.08·−0.08"""
    nov = _beat_nov(F, beats)
    return _conc(nov, 6) - max(_conc(nov, 4), _conc(nov, 8)) > 0.08
def bar_grid(F, beats, win=16, lam=0.6):
    """마디 첫 박: 16박 구간마다 화성 변화가 가장 몰리는 위상(0~3)을 고르고 위상 바꿈에 벌점을 주는 동적 계획법
    (박 추적이 중간에 한 박 밀려도 따라간다). 마디마다 4박을 고르게 나눈 박 목록을 돌려준다"""
    import numpy as np
    nov = _beat_nov(F, beats); nw = max(1, len(nov) // win)
    S = np.array([[(lambda v: v.mean() if len(v) else 0)(nov[w * win + p:(w + 1) * win:4]) for p in range(4)] for w in range(nw)])
    S = S / (S.mean() + 1e-9); best = S[0].copy(); back = []
    for w in range(1, nw):
        b2 = []; nb = np.zeros(4)
        for p in range(4):
            cand = [best[q] - (0 if q == p else lam) for q in range(4)]; q = int(np.argmax(cand)); b2.append(q); nb[p] = cand[q] + S[w][p]
        back.append(b2); best = nb
    ph = [int(np.argmax(best))]
    for b2 in reversed(back): ph.append(b2[ph[-1]])
    ph = ph[::-1]; D = []
    for w in range(nw):
        for k in range(w * win, min(len(beats), (w + 1) * win)):
            if (k - ph[w]) % 4 == 0 and (not D or k - D[-1] >= 3): D.append(k)
    D = [beats[k] for k in D]
    return [a + (b - a) * j / 4 for a, b in zip(D, D[1:]) for j in range(4)] + D[-1:]
AUDIO_PEN = {'M': 0, 'm': 0, '7': .07, 'M7': .07, 'm7': .06, 'sus4': .09, 'dim': .12}
def fit_audio(ch, bass, wb=0.25):
    """크로마 틀 맞추기 + 베이스 음역 크로마의 근음 가산(멜로디 음이 근음을 끌고 가던 것 — C#m7 대신 Bm)"""
    import numpy as np
    n = np.linalg.norm(ch)
    if n < 1e-9: return None
    ch = ch / n; bass = bass / (bass.max() + 1e-9); best = None
    for r in range(12):
        for q, iv in TEMPL.items():
            t = np.zeros(12); t[[(r + i) % 12 for i in iv]] = 1; t[r] += .3; t /= np.linalg.norm(t)
            sc = ch @ t - AUDIO_PEN[q] + wb * bass[r]
            if best is None or sc > best[0]: best = (sc, r, q)
    return best

# ═══════════ 시간 → 16분음표 격자 ═══════════
def make_grid(beats):
    import numpy as np
    b = np.array(beats, dtype=float)
    if len(b) < 2: raise ValueError('박 정보 부족')
    d = b[-1] - b[-2]
    def t16(sec):
        if sec <= b[0]: return int(round((sec - b[0]) / (b[1] - b[0]) * 4))
        if sec >= b[-1]: return int(round((len(b) - 1 + (sec - b[-1]) / d) * 4))
        i = int(np.searchsorted(b, sec) - 1)
        return int(round((i + (sec - b[i]) / (b[i + 1] - b[i])) * 4))
    return t16

# ═══════════ 멜로디 고르기 ═══════════
def poly_ratio(notes):
    ns = sorted(notes); over = 0
    for a, b in zip(ns, ns[1:]):
        if b[0] < a[1] - 0.05: over += 1
    return over / max(1, len(ns) - 1)

def pick_melody(tracks, beats):
    span = (beats[-1] - beats[0]) or 1; nb = len(beats)
    named = [t for t in tracks if any(h in t['name'] for h in MEL_HINT)]
    if named and len(tracks) > 1: return max(named, key=lambda t: len(t['notes'])), [t for t in tracks if t is not max(named, key=lambda t: len(t['notes']))]
    if len(tracks) > 1:
        cands = [t for t in tracks if len(t['notes']) / nb > 0.25 and poly_ratio(t['notes']) < 0.3]
        if cands:
            m = max(cands, key=lambda t: st.mean(n[2] for n in t['notes']))
            return m, [t for t in tracks if t is not m]
    return None, tracks

def skyline(notes, t16, lo=55):
    by = collections.defaultdict(list)
    for s, e, p, v in notes:
        if p >= lo: by[t16(s)].append((p, t16(e), v))
    out = []
    for t in sorted(by):
        p, e, v = max(by[t])
        if out and out[-1]['t'] + out[-1]['d'] > t: out[-1]['d'] = max(1, t - out[-1]['t'])
        if out and t - out[-1]['t'] < 1: continue
        out.append({'t': t, 'd': max(1, min(e - t, 16)), 'p': p, 'v': v})
    # 너무 크게 튀는 고립음(배음 오검출) 버리기
    clean = []
    for i, m in enumerate(out):
        nb = [x['p'] for x in out[max(0, i - 2):i + 3] if x is not m]
        if nb and abs(m['p'] - st.median(nb)) > 14: continue
        clean.append(m)
    return clean

def track_melody(notes, t16, lo=60, w_amp=1.0, w_dur=0.3, w_hi=0.4, w_jump=1.2, w_skip=0.1, look=8):
    """오디오용 멜로디 추적: 16분음표 칸마다 후보 음 하나를 고르거나 건너뛰는 동적 계획법.
    점수 = 세기 + 길이 + 높이 − 앞 음에서 온음 넘게 튄 만큼 − 건너뛴 칸. 멜로디가 쉬는 동안 반주 음으로 칸을 채우는 것을 줄인다.
    POP909 8곡 합성 음원(정답 멜로디 있음)에서 맞춘 값: 칸 정확도 0.697(윗소리 방식 0.664), 5도 이상 도약 0.159(정답 0.157, 윗소리 0.32)."""
    by = {}
    for s, e, p, v in notes:
        if p < lo: continue
        t = t16(s); by.setdefault(t, []).append((p, max(1, t16(e) - t), v / 127))
    slots = sorted(by); n = len(slots)
    if not n: return []
    cand = [by[t] for t in slots]
    own = lambda c: w_amp * c[2] + w_dur * min(c[1], 8) / 8 + w_hi * (c[0] - 60) / 12
    best = [[0.0] * len(c) for c in cand]; back = [[None] * len(c) for c in cand]
    for i in range(n):
        for k, c in enumerate(cand[i]):
            bv, bb, sc = own(c) - w_skip * min(i, look), None, own(c)
            for j in range(max(0, i - look), i):
                for kk, cc in enumerate(cand[j]):
                    v = best[j][kk] + sc - w_jump * max(0, abs(c[0] - cc[0]) - 2) / 12 - w_skip * (i - j - 1)
                    if v > bv: bv, bb = v, (j, kk)
            best[i][k], back[i][k] = bv, bb
    cur = max(((i, k) for i in range(max(0, n - look), n) for k in range(len(cand[i]))), key=lambda x: best[x[0]][x[1]] - w_skip * (n - 1 - x[0]))
    path = []
    while cur: path.append(cur); cur = back[cur[0]][cur[1]]
    out = []
    for i, k in reversed(path):
        p, d, a = cand[i][k]; t = slots[i]
        if out and out[-1]['t'] + out[-1]['d'] > t: out[-1]['d'] = max(1, t - out[-1]['t'])
        out.append({'t': t, 'd': min(d, 16), 'p': p, 'v': int(a * 127)})
    return out

def clean_octaves(mel):
    """오디오 멜로디의 옥타브 오검출 정리: 이웃(앞뒤 4음) 중앙값에서 9반음 넘게 떨어진 음은 ±12로 옮겨 5반음 안에 들면 옮기고,
    그래도 멜로디 음역(10~90% 분위 ±5반음) 밖이면 뺀다"""
    if len(mel) < 8: return mel
    ps = [m['p'] for m in mel]; out = []
    for i, m in enumerate(mel):
        nb = ps[max(0, i - 4):i] + ps[i + 1:i + 5]; med = st.median(nb); p = m['p']
        if abs(p - med) > 9:
            for q in (p - 12, p + 12):
                if abs(q - med) <= 5: p = q
        out.append(dict(m, p=p))
    qs = sorted(x['p'] for x in out); lo, hi = qs[int(len(qs) * .1)] - 5, qs[int(len(qs) * .9)] + 5
    return [x for x in out if lo <= x['p'] <= hi]

# ═══════════ 조성·코드 ═══════════
TEMPL = {'M': [0, 4, 7], 'm': [0, 3, 7], '7': [0, 4, 7, 10], 'M7': [0, 4, 7, 11], 'm7': [0, 3, 7, 10], 'sus4': [0, 5, 7], 'dim': [0, 3, 6]}
PEN = {'M': 0, 'm': 0, '7': .06, 'M7': .06, 'm7': .05, 'sus4': .08, 'dim': .1}
def match_chord(h, bass_pc=None):
    tot = sum(h)
    if tot <= 0: return None
    best = None
    for r in range(12):
        for q, iv in TEMPL.items():
            inn = sum(h[(r + i) % 12] for i in iv) / tot
            miss = sum(1 for i in iv if h[(r + i) % 12] < 0.04 * tot) / len(iv)
            sc = inn - 0.5 * miss - PEN[q] + (0.08 if bass_pc == r else 0)
            if best is None or sc > best[0]: best = (sc, r, q)
    return best[1], best[2]

def analyze_song(path, tempo_hint=None, max_sec=240, mel_jump=1.2):
    ext = os.path.splitext(path)[1].lower()
    tracks, beats, tempo, chroma = load_midi(path) if ext in MIDI_EXT else load_score(path) if ext in SCORE_EXT else load_audio(path, max_sec)
    if chroma is not None and two_thirds(chroma, beats): beats = regrid(beats, 1.5); tempo /= 1.5
    t16 = make_grid(beats)
    if chroma is not None and tempo >= 110:
        # 두 배 빠르기 오검출: 멜로디 음 간격 중앙값이 4분음표 이상이면(느린 곡을 8분음표 박으로 잡은 것) 박을 하나 건너 쓴다
        sk = skyline(tracks[0]['notes'], t16, lo=60)
        ioi = [b2['t'] - a2['t'] for a2, b2 in zip(sk, sk[1:]) if 0 < b2['t'] - a2['t'] <= 16]
        # 박마다 새 음이 하나꼴도 안 되는 느린 곡(120BPM 넘게 잡힘)도 두 배 오검출로 본다
        span_beats = max(1, len(beats) - 1); onsets_per_beat = len({x['t'] for x in sk}) / span_beats
        if not tempo_hint and ((ioi and st.median(ioi) >= 4) or (tempo > 120 and onsets_per_beat < 1.1)): beats = beats[::2]; tempo /= 2; t16 = make_grid(beats)
    if chroma is not None and tempo_hint:
        # style.json tempo_hint(숫자 또는 {파일 이름: 숫자}): ½·1·2배 중 들은 템포에 가장 가까운 쪽으로 박을 다시 잡는다
        k = min((0.5, 1, 2), key=lambda f: abs(tempo * f - tempo_hint))
        if k == 0.5: beats = beats[::2]
        elif k == 2: bb = list(beats); beats = [x for a2, b2 in zip(bb, bb[1:]) for x in (a2, (a2 + b2) / 2)] + bb[-1:]
        tempo *= k; t16 = make_grid(beats)
    if chroma is not None:
        while tempo > 170: tempo /= 2
        while tempo < 60: tempo *= 2
        beats = bar_grid(chroma, beats); t16 = make_grid(beats)   # 마디마다 정확히 4박 — 이후 16칸 = 한 마디
    mel_tr, acc = pick_melody(tracks, beats) if chroma is None else (None, tracks)
    allnotes = [n for t in tracks for n in t['notes']]
    mel_raw = skyline(mel_tr['notes'], t16, lo=0) if mel_tr else (skyline(allnotes, t16, lo=58) if chroma is None else clean_octaves(track_melody(allnotes, t16, w_jump=mel_jump)))
    # 조성
    hist = [0.0] * 12
    for s, e, p, v in allnotes: hist[p % 12] += max(.05, e - s)
    tonic, mode = AP.estimate_key(hist)
    ref = tonic if mode == 'major' else (tonic + 3) % 12
    # 반마디 코드
    end16 = max(t16(e) for _, e, _, _ in allnotes)
    nb = max(1, (end16 + 15) // 16); ch = []
    acc_notes = [(t16(s), t16(e), p, v) for t in acc for s, e, p, v in t['notes']] if acc else []
    mel_w = [(m['t'], m['t'] + m['d'], m['p'], m['v']) for m in mel_raw]
    if chroma is not None:
        # 오디오(v5): 마디마다 코드 하나. 두 반마디의 근음이 다르고 맞춤 점수가 0.06 넘게 좋을 때만 반마디로 나눈다
        for b in range(len(beats) // 4):
            a, z = beats[4 * b], beats[min(len(beats) - 1, 4 * b + 4)]; m = (a + z) / 2
            if z <= a: break
            W = fit_audio(_seg(chroma, chroma['C'], a, z), _seg(chroma, chroma['Cb'], a, z))
            if W is None: continue
            H1 = fit_audio(_seg(chroma, chroma['C'], a, m), _seg(chroma, chroma['Cb'], a, m)); H2 = fit_audio(_seg(chroma, chroma['C'], m, z), _seg(chroma, chroma['Cb'], m, z))
            parts = [(0, 8, H1), (8, 8, H2)] if H1 and H2 and H1[1] != H2[1] and (H1[0] + H2[0]) / 2 - W[0] > 0.06 else [(0, 16, W)]
            for off, d, (_, r, q) in parts:
                c = {'deg': (r - ref) % 12, 'q': q, 'bass': None}
                if ch and AP.tok_str(ch[-1]['c']) == AP.tok_str(c): ch[-1]['d'] += d
                else: ch.append({'t': 16 * b + off, 'd': d, 'c': c})
        nb = max(1, len(beats) // 4)
    for h0 in (range(0, nb * 16, 8) if chroma is None else ()):
        h = [0.0] * 12; low = None
        if chroma is not None:
            a = beats[0] + 0; i0, i1 = h0 // 4, h0 // 4 + 2
            if i1 >= len(beats): break
            sl = (ft >= beats[i0]) & (ft < beats[i1])
            if sl.any(): h = list(C[:, sl].mean(1))
            ls = [n for n in acc_notes if n[0] < h0 + 8 and n[1] > h0 and n[2] < 55]
            if ls: low = min(ls, key=lambda n: n[2])[2] % 12; h[low] += 0.3 * max(h)
        else:
            for a, b, p, v in acc_notes + [(a, b, p, v) for a, b, p, v in mel_w]:
                ov = min(b, h0 + 8) - max(a, h0)
                if ov > 0: h[p % 12] += ov * (0.5 if (a, b, p, v) in mel_w else 1.0) * (1.6 if p < 55 else 1.0)
            ls = [n for n in acc_notes if n[0] < h0 + 8 and n[1] > h0]
            if ls: low = min(ls, key=lambda n: n[2])[2] % 12
        m = match_chord(h, low)
        if m is None: c = None
        else:
            r, q = m; c = {'deg': (r - ref) % 12, 'q': q, 'bass': None if low is None or low == r or (low - r) % 12 not in (4, 3, 7) else (low - r) % 12}
            if c['bass'] is not None and q in ('7', 'M7', 'm7', 'dim', 'sus4'): c['bass'] = None
        if ch and c and ch[-1]['c'] and AP.tok_str(ch[-1]['c']) == AP.tok_str(c): ch[-1]['d'] += 8
        else: ch.append({'t': h0, 'd': 8, 'c': c})
    ch = [x for x in ch if x['c'] is not None]
    mel = [{'t': m['t'], 'd': m['d'], 'p': m['p'] - ref} for m in mel_raw if m['t'] >= 0]
    return {'mode': mode, 'tempo': round(tempo), 'mel': mel, 'ch': ch, 'bars': nb, 'tonic': tonic, 'mel_src': (mel_tr['name'] if mel_tr else 'skyline' if chroma is None else 'audio'), 'vel': mel_raw}

# ═══════════ 곡 분석 캐시 (같은 파일은 다시 분석하지 않는다) ═══════════
ANALYZER_VER = 5   # 4: 병렬 임시 파일 경합 고침 · 5: 2/3 템포 틀, 구간별 마디 첫 박, 마디 단위 코드, 베이스 크로마 근음
def file_key(path, hint, max_sec=240, mel_jump=1.2):
    import hashlib
    h = hashlib.sha1(); size = os.path.getsize(path); h.update(str(size).encode())
    with open(path, 'rb') as f:
        h.update(f.read(1 << 21))
        if size > 1 << 22: f.seek(-(1 << 20), 2); h.update(f.read())
    return f'{h.hexdigest()}_{hint or 0}_v{ANALYZER_VER}' + ('' if max_sec == 240 else f'_s{max_sec}') + ('' if mel_jump == 1.2 else f'_j{mel_jump}')

def analyze_cached(path, hint=None, cache_dir=None, max_sec=240, mel_jump=1.2):
    cache_dir = cache_dir or os.environ.get('SS_CACHE')
    if cache_dir:
        os.makedirs(cache_dir, exist_ok=True)
        cp = os.path.join(cache_dir, file_key(path, hint, max_sec, mel_jump) + '.json')
        if os.path.exists(cp): return json.load(open(cp))
    s = analyze_song(path, hint, max_sec, mel_jump)
    s.pop('vel', None)
    if cache_dir: json.dump(s, open(cp, 'w'))
    return s

def _job(args):
    path, hint, cache_dir, max_sec, mel_jump = args
    try: return analyze_cached(path, hint, cache_dir, max_sec, mel_jump), None
    except Exception as e: return None, str(e)

# ═══════════ 오디오 추출 잡음 정리 (캐시 뒤에 적용 — 다시 분석하지 않아도 된다) ═══════════
def tidy_audio(s):
    """① 같은 근음이 이어지면 한 코드로(장·단, 3화음·7화음만 오락가락하는 크로마 인식 흔들림 — 더 오래 울린 성질을 따른다)
    ② 멜로디에서 쉼 없이(1칸 이내) 이어지는 같은 음은 한 음으로(길게 끄는 현악·합창 음을 여러 번 친 것으로 잡은 것)"""
    if s.get('mel_src') != 'audio': return s
    ch = []
    for c in s['ch']:
        if ch and ch[-1]['c']['deg'] == c['c']['deg']:
            if c['d'] > ch[-1]['d']: ch[-1]['c'] = c['c']
            ch[-1]['d'] = c['t'] + c['d'] - ch[-1]['t']
        else: ch.append(dict(c))
    mel = []
    for m in s['mel']:
        if mel and mel[-1]['p'] == m['p'] and m['t'] - (mel[-1]['t'] + mel[-1]['d']) <= 1: mel[-1]['d'] = m['t'] + m['d'] - mel[-1]['t']
        else: mel.append(dict(m))
    return dict(s, ch=ch, mel=mel)

# ═══════════ 섹션 나누기 ═══════════
def segment(song, thr=0.35, CW=0.35, band=2.0):
    """4마디 블록 → 비슷한 블록끼리 같은 글자(코드 근음 + 멜로디 음이름 격자) → 멜로디 적은 앞·뒤는 인트로·아웃트로
    → 후렴 = 여러 번 나오고 음역이 높은 글자, 벌스 = 첫 후렴 앞의 반복 글자 → 같은 역할 연속 구간을 8마디 섹션으로.
    (POP909 사람 구조 라벨과 마디 단위로 맞춰 본 일치율: docs/GRAMMAR.md §13)"""
    nb = song['bars']; B = 4; nblk = nb // B
    if nblk < 2: return [{'L': 'A', 'b0': 0, 'n': nb, 'role': 'chorus'}]
    import bisect
    starts = [c['t'] for c in song['ch']]
    def root_at(t):
        i = bisect.bisect_right(starts, t) - 1
        return song['ch'][i]['c']['deg'] if i >= 0 and t < song['ch'][i]['t'] + song['ch'][i]['d'] else None
    feats = []
    for k in range(nblk):
        a = k * B * 16
        mel = [m for m in song['mel'] if a <= m['t'] < a + B * 16]
        grid = [None] * (B * 8)
        for m in mel:
            for g in range((m['t'] - a) // 2, min(B * 8, (m['t'] + m['d'] - a + 1) // 2)): grid[g] = m['p'] % 12
        feats.append({'ch': [root_at(a + h * 8) for h in range(B * 2)], 'grid': grid, 'n': len(mel), 'pitch': st.mean([m['p'] for m in mel]) if mel else None})
    def sim(x, y):
        c = sum(a == b for a, b in zip(x['ch'], y['ch'])) / len(x['ch'])
        both = [(a, b) for a, b in zip(x['grid'], y['grid']) if a is not None or b is not None]
        m = sum(a == b for a, b in both) / len(both) if both else 1
        return CW * c + (1 - CW) * m
    melodic = [f['n'] >= 5 for f in feats]
    first = next((i for i, v in enumerate(melodic) if v), nblk); last = max((i for i, v in enumerate(melodic) if v), default=-1)
    if last < first: return [{'L': 'A', 'b0': 0, 'n': nb, 'role': 'chorus'}]
    reps, lab = [], [None] * nblk
    for k in range(first, last + 1):
        f = feats[k]
        best = max(range(len(reps)), key=lambda j: sim(f, feats[reps[j]]), default=None)
        if best is not None and sim(f, feats[reps[best]]) >= thr: lab[k] = best
        else: reps.append(k); lab[k] = len(reps) - 1
    cnt = collections.Counter(lab[first:last + 1])
    pitch = collections.defaultdict(list)
    for k in range(first, last + 1):
        if feats[k]['pitch'] is not None: pitch[lab[k]].append(feats[k]['pitch'])
    allp = [p for v in pitch.values() for p in v]; med = st.median(allp) if allp else 60
    rep_l = [L for L in cnt if cnt[L] >= 2]
    score = {L: (st.mean(pitch[L]) - med if pitch[L] else -9) + 0.6 * min(cnt[L], 4) for L in rep_l}
    role = [None] * nblk
    if score:
        top = max(score.values())
        ch_set = {L for L in rep_l if score[L] >= top - band and (not pitch[L] or st.mean(pitch[L]) >= med - 0.5)}
        for k in range(first, last + 1):
            if lab[k] in ch_set: role[k] = 'chorus'
        # 후렴 사이 한 블록 틈 메우기
        for k in range(first + 1, last):
            if role[k] is None and role[k - 1] == 'chorus' and role[k + 1] == 'chorus' and k - 2 >= 0 and role[k - 2] == 'chorus': role[k] = 'chorus'
        fc = next((k for k in range(first, last + 1) if role[k] == 'chorus'), last + 1)
        v_set = {lab[k] for k in range(first, fc) if cnt[lab[k]] >= 2 and lab[k] not in ch_set}
        if not v_set and fc > first: v_set = {lab[first]}
        for k in range(first, last + 1):
            if role[k] is None and lab[k] in v_set: role[k] = 'verse'
    else:
        for k in range(first, last + 1): role[k] = 'chorus' if k >= (first + last + 1) // 2 else 'verse'
    for k in range(first, last + 1):
        if role[k] is None: role[k] = 'other'
    for k in range(nblk):
        if k < first: role[k] = 'intro'
        elif k > last: role[k] = 'outro'
    out = []; k = 0; Lmap = {'verse': 'A', 'chorus': 'B', 'intro': 'i', 'outro': 'o'}; other_n = 0
    while k < nblk:
        r = role[k]; e = k
        while e + 1 < nblk and role[e + 1] == r: e += 1
        n_bl = e - k + 1
        if r == 'other':
            other_n += 1; L = chr(ord('C') + min(other_n - 1, 20))
        else: L = Lmap[r]
        if r in ('intro', 'outro'): out.append({'L': L, 'b0': k * B, 'n': n_bl * B, 'role': r})
        else:
            for c0 in range(0, n_bl, 2):
                out.append({'L': L, 'b0': (k + c0) * B, 'n': min(2, n_bl - c0) * B, 'role': None if r == 'other' else r})
        k = e + 1
    if nb > nblk * B and out: out[-1]['n'] += nb - nblk * B
    AP.assign_roles(out, lambda L: {'A': 'verse', 'B': 'chorus', 'i': 'intro', 'o': 'outro'}.get(L))
    return out

# ═══════════ 카테고리 통계 ═══════════
LIST_KEYS = ('section_progressions', 'cadence_formulas', 'bar_rhythms', 'form_templates')
def item_keys(S):
    """목록 항목 열쇠(같은 곡 안 중복은 한 번)"""
    ks = set()
    for k in ('section_progressions', 'cadence_formulas', 'bar_rhythms'):
        for sub, lst in (S.get(k) or {}).items():
            for e in lst: ks.add((k, sub, json.dumps(e[:-1])))
    for e in S.get('form_templates') or []: ks.add(('form_templates', '', json.dumps(e[:-1])))
    return ks

def safe_stats(songs):
    """stats_timed는 항목이 비면 평균을 못 내므로, 한 곡짜리는 빈 반복 통계를 채워 넣고 돌린다"""
    try: return AP.stats_timed(songs)
    except Exception:
        return None

MEL_KEYS = ('notes_per_bar', 'bar_rhythms', 'phrase_first_onset16', 'interval', 'degree_strong', 'degree_weak', 'phrase_final_degree',
            'chordtone_strong', 'rest_share_in_phrase', 'range_semitones', 'interval_shares', 'repeat', 'peak', 'register_chorus_minus_verse')
FORM_KEYS = ('phrase_bars', 'section_bars', 'form_templates', 'register_chorus_minus_verse', 'repeat', 'peak')

def mel_check(s):
    """멜로디를 제대로 잡았나: 5도 이상 도약 30% 넘거나 음역(10~90%) 24반음 넘으면 반주 윗소리를 잡은 것으로 본다(실측 대중가요 멜로디: 도약 14% 안팎, 음역 17반음 안팎)"""
    m = s['mel']; iv = [abs(b['p'] - a['p']) for a, b in zip(m, m[1:]) if b['t'] - a['t'] <= 16]
    leap = sum(x >= 5 for x in iv) / max(1, len(iv)); ps = sorted(x['p'] for x in m)
    rng = ps[int(len(ps) * .9)] - ps[int(len(ps) * .1)] if ps else 0
    return leap <= 0.3 and rng <= 24, leap, rng

def form_check(s):
    """형식 통계를 믿을 수 있나: 오디오 섹션 구분은 4마디 블록 단위 대략값(POP909 일치율 53~63%)이라
    섹션 길이·형식 템플릿이 4마디로 쏠린다 → 오디오는 형식 통계에 쓰지 않는다(MIDI·악보만)"""
    if s.get('mel_src') == 'audio': return False
    roles = {x['role'] for x in s['secs']}
    return 'verse' in roles and 'chorus' in roles

def category_stats(songs, meta=None):
    """meta.weights {파일: 배수}: 그 곡을 통계에 여러 번 넣는다(중점 곡). meta.groups {파일: 묶음}: 같은 곡의 다른 버전 —
    '2곡 이상 공통' 셈에서는 한 곡으로 센다(버전끼리 겹치는 진행이 원곡 진행으로 남지 않게)."""
    meta = meta or {}
    W = meta.get('weights') or {}; G = meta.get('groups') or {}
    for s in songs: s['len'] = s['bars'] * 16
    S = AP.stats_timed([dict(s) for s in songs for _ in range(max(1, int(round(W.get(s['id'], 1)))))])
    # 멜로디·형식을 제대로 못 잡은 곡은 그 통계에서 뺀다(빠진 항목은 생성 때 참고 자료 통계로 채워진다)
    notes = []
    for keys, ok, what in ((MEL_KEYS, [x for x in songs if mel_check(x)[0]], '멜로디'), (FORM_KEYS, [x for x in songs if form_check(x)], '형식')):
        if len(ok) == len(songs): continue
        sub = None
        if ok:
            try: sub = AP.stats_timed([dict(x) for x in ok])
            except Exception: sub = None
        for k in keys:
            if sub is not None and k in sub: S[k] = sub[k]
            else: S.pop(k, None)
        notes.append(f"{what} 통계: {len(songs) - len(ok)}곡을 믿기 어려워 뺐습니다" + (f" ({len(ok)}곡으로 계산)" if sub is not None else ' → 참고 자료 통계로 채움'))
    for k in [k for k, v in S.items() if v in ([], {}, None)]: del S[k]
    S['excluded'] = notes
    # 2곡 이상에서 나온 목록 항목만
    df = collections.Counter(); per = collections.defaultdict(set)
    for s in songs:
        one = safe_stats([dict(s)])
        if one: per[G.get(s['id'], s['id'])] |= item_keys(one)
    for ks in per.values(): df.update(ks)
    keep = {k for k, n in df.items() if n >= 2}
    dropped = 0
    for k in ('section_progressions', 'cadence_formulas', 'bar_rhythms'):
        for sub in list((S.get(k) or {}).keys()):
            before = len(S[k][sub]); S[k][sub] = [e for e in S[k][sub] if (k, sub, json.dumps(e[:-1])) in keep]; dropped += before - len(S[k][sub])
            if not S[k][sub]: del S[k][sub]
    if S.get('form_templates'):
        before = len(S['form_templates']); S['form_templates'] = [e for e in S['form_templates'] if ('form_templates', '', json.dumps(e[:-1])) in keep]; dropped += before - len(S['form_templates'])
    S['tempo']['all'] = sorted(s['tempo'] for s in songs)
    S['n_versions'] = len(songs); S['n_songs'] = len({G.get(s['id'], s['id']) for s in songs})   # 버전 묶은 곡 수
    # 코드 이동 잡음 거르기(오디오 코드 인식 오류): 3번 미만이거나, 그 코드에서 떠나는 이동의 10% 미만인 것은 뺀다
    big = S.get('chord_bigram') or []
    out_tot = collections.Counter()
    for a, b, n in big: out_tot[a] += n
    far = lambda tok: int(tok.split(':')[0]) in (1, 6)   # 조에서 먼 근음(♭II·♯IV) — 곡 안 전조가 원래 조 기준으로 세어진 것일 때가 많다
    S['chord_bigram'] = [[a, b, n] for a, b, n in big if n >= (6 if far(a) or far(b) else 3) and n >= 0.1 * out_tot[a]]
    S['chord_bigram_dropped'] = len(big) - len(S['chord_bigram'])
    S['quality_by_deg'] = quality_by_deg(songs)
    for k in [k for k, v in S.items() if v in ([], {}, None)]: del S[k]
    S['dropped_single_song_items'] = dropped
    return S

# ═══════════ 마디 단위 코드 프레이즈 (v5) ═══════════
TRIAD = {'M': 'M', 'M7': 'M', 'add9': 'M', '6': 'M', 'm': 'm', 'm7': 'm', '7': '7', 'sus4': 'sus4', 'dim': 'dim', 'aug': 'aug'}
PHRASE_START = {'major': {0, 5, 9}, 'minor': {9, 5, 0, 2}}   # 프레이즈 첫 코드: 장조 I·IV·vi, 단조 i·VI·III·iv (나란한조 장조 기준 도수)
def quality_by_deg(songs):
    """도수마다 실제로 울린 코드 성질의 길이(16분음표) — 생성기가 3화음에 색(M7·m7·sus4 …)을 입힐 때 쓴다"""
    qual = collections.defaultdict(collections.Counter)
    for s in songs:
        for c in s.get('ch') or []: qual[c['c']['deg']][c['c']['q']] += c['d']
    return {str(d): dict(c.most_common()) for d, c in qual.items()}

def song_flows(s):
    """코드 흐름: 코드가 바뀌는 순서(길이 무시, 3화음 계열로 묶음)의 4~6개 묶음. 프레이즈 첫 코드로 흔한 화음에서 시작하고 서로 다른 코드가 3개 이상인 것만.
    같은 흐름이라도 곡마다 코드 길이(화성 리듬)가 달라서, 마디 단위 프레이즈로는 곡끼리 거의 겹치지 않았다(서정 판타지 2개 → 흐름 149개)"""
    md, seq = s['mode'], []
    for c in s.get('ch') or []:
        tok = f"{c['c']['deg']}:{TRIAD.get(c['c']['q'], 'M')}"
        if not seq or seq[-1] != tok: seq.append(tok)
    out = set()
    for n in (4, 5, 6):
        for i in range(len(seq) - n + 1):
            w = seq[i:i + n]
            if int(w[0].split(':')[0]) in PHRASE_START[md] and len(set(w)) >= 3: out.add(md + ' ' + ' '.join(w))
    return out

# style.json key_hint {파일: "D" | "F#m"}: 오디오 조 추정이 틀린 곡(딸림조·나란한조로 잡힘)의 조를 바로잡는다 — 코드 도수·멜로디를 옮긴다
NOTE_PC = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
def apply_key_hint(s, kh):
    pc = (NOTE_PC[kh[0].upper()] + (1 if '#' in kh or '♯' in kh else -1 if (len(kh) > 1 and kh[1] in 'b♭') else 0)) % 12
    mode = 'minor' if kh.endswith('m') else 'major'
    old = s['tonic'] if s['mode'] == 'major' else (s['tonic'] + 3) % 12
    new = pc if mode == 'major' else (pc + 3) % 12
    sh = (old - new) % 12
    ch = [dict(c, c=dict(c['c'], deg=(c['c']['deg'] + sh) % 12)) for c in s['ch']]
    mel = [dict(m, p=m['p'] + sh - (12 if sh > 6 else 0)) for m in s['mel']]
    return dict(s, ch=ch, mel=mel, tonic=pc, mode=mode)

# ═══════════ 원곡 코드 진행 그대로(v1.21, style.json "copy") ═══════════
# 사용자가 지정한 레퍼런스 카테고리는 곡마다 섹션 역할별 코드 진행(반마디 토큰열)을 그대로 남긴다. 멜로디는 남기지 않는다.
def copy_phrases(s, B=16):
    """반마디 코드열에서 후렴(가장 많이 되풀이되는 8마디) · 벌스(첫 후렴 바로 앞 8마디) · 프리(첫 후렴 바로 앞 4마디) ·
    브리지(후렴·벌스와 가장 다른 8마디, 둘째 후렴 뒤)를 찾는다. 오디오 섹션 나누기보다 되풀이로 찾는 편이 안정적이었다"""
    nh = s['bars'] * 2; H = [None] * nh
    for c in s['ch']:
        for k in range(c['t'] // 8, min(nh, (c['t'] + c['d'] + 7) // 8)): H[k] = AP.tok_str(c['c'])
    for k in range(1, nh):
        if H[k] is None: H[k] = H[k - 1]
    first = next((k for k, x in enumerate(H) if x), 0); last = max((k for k, x in enumerate(H) if x), default=nh - 1)
    first -= first % 2; H = H[first:last + 1]; n = len(H)
    if n < B: return None
    root = lambda x: x.split(':')[0] if x else None
    sim = lambda a, b: sum(root(H[a + i]) == root(H[b + i]) for i in range(B)) / B
    starts = list(range(0, n - B + 1, 2))
    def reps(a): return [b for b in starts if abs(b - a) >= B and sim(a, b) >= 0.75]
    ch0 = max(starts, key=lambda a: (len(reps(a)), -a))
    occ = sorted([ch0] + reps(ch0)); c1 = occ[0]
    win = lambda a, L=B: H[a:a + L]
    out = {'chorus': [win(ch0)]}
    v0 = c1 - B if c1 - B >= 0 else 0
    if sim(v0, ch0) < 0.75 and v0 + B <= n: out['verse'] = [win(v0)]
    if c1 >= 8 and (c1 - 8) >= v0 + B - 8: out['pre'] = [win(c1 - 8, 8)]
    after = [a for a in starts if a >= (occ[1] + B if len(occ) > 1 else c1 + B) and a + B <= n]
    if after:
        far = min(after, key=lambda a: max(sim(a, ch0), sim(a, v0)))
        if max(sim(far, ch0), sim(far, v0)) < 0.6: out['bridge'] = [win(far)]
    alt = [a for a in starts if a not in occ and sim(a, ch0) >= 0.5 and a != ch0]
    if alt: out['chorus'].append(win(alt[0]))
    return out

ROMAN = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII']
def roman(tok, mode):
    d, rest = tok.split(':'); d = int(d); q = rest.split('/')[0]
    if mode == 'minor': d = (d - 9) % 12   # 나란한조 장조 기준 → 단조 으뜸음 기준
    r = ROMAN[d]
    if q.startswith('m') and not q.startswith('M'): r = r.lower(); q = q[1:]
    return r + ({'M': '', 'dim': '°'}.get(q, q))

def report(cid, meta, songs, S, fails):
    mmode = 'minor' if S['tempo']['minor_share'] > 0.5 else 'major'
    src = collections.Counter('MIDI·악보 트랙' if s['mel_src'] not in ('skyline', 'audio') else ('오디오 멜로디 추적' if s['mel_src'] == 'audio' else '윗소리(합친 트랙)') for s in songs)
    L = [f"## {meta.get('name', cid)} (`{cid}`)", '',
         f"- 분석한 곡: {len(songs)}곡" + (f" (읽지 못한 파일 {len(fails)}개)" if fails else '') + ' · 멜로디 출처: ' + ', '.join(f'{k} {v}' for k, v in src.items()),
         f"- 템포: {S['tempo']['all']} → 중앙값 {S['tempo']['q'][1]:.0f} BPM · 단조 비율 {S['tempo']['minor_share']:.0%}"]
    cd = S.get('chord_dur16') or {}; tot = sum(cd.values()) or 1
    if cd: L.append('- 화성 리듬(코드 하나 길이): ' + ', '.join(f"{ {'8': '반마디', '16': '1마디', '24': '1마디 반', '32': '2마디'}.get(k, k + '칸') } {v / tot:.0%}" for k, v in sorted(cd.items(), key=lambda x: -x[1])[:4]))
    big = sorted(S.get('chord_bigram', []), key=lambda e: -e[2])[:8]
    if big: L.append('- 자주 나오는 코드 이동: ' + ', '.join(f"{roman(a, mmode)}→{roman(b, mmode)}" for a, b, _ in big))
    for role in ('verse', 'chorus', 'pre', 'bridge'):
        P = (S.get('section_progressions') or {}).get(role)
        if P: L.append(f"- {({'verse': '벌스', 'chorus': '후렴', 'pre': '프리코러스', 'bridge': '브리지'})[role]} 진행(2곡 이상 공통, 반마디 단위): " + ' / '.join(' '.join(roman(t, mmode) for t in p.split()[:8]) for p, _ in P[:3]))
    for k, v in [(k, v) for k, v in (S.get('cadence_formulas') or {}).items() if k.startswith('any_') and v][:2]:
        L.append(f"- 종지({'단조' if 'minor' in k else '장조'}): " + ' / '.join(' '.join(roman(t, mmode) for t in f.split()) for f, _ in v[:3]))
    if S.get('phrase_end_tonic_dominant') is not None: L.append(f"- 프레이즈 끝 으뜸·딸림화음 {S['phrase_end_tonic_dominant']:.0%}")
    if S.get('interval_shares'):
        npb = S.get('notes_per_bar') or {}
        L.append(f"- 멜로디: " + (f"마디당 {min(npb.values()):.1f}~{max(npb.values()):.1f}음 · " if npb else '') + f"강박 코드톤 {S['chordtone_strong']:.0%} · 같은 음 {S['interval_shares']['repeat']:.0%}, 2도 이내 {S['interval_shares']['step']:.0%}, 5도 이상 도약 {S['interval_shares']['leap5plus']:.0%} · 음역 {S['range_semitones']['median']}반음")
    for s in songs:
        ok, leap, rng = mel_check(s)
        if not ok: L.append(f"- 멜로디를 반주와 구분하지 못한 곡: 5도 이상 도약 {leap:.0%}, 음역 {rng}반음(대중가요 멜로디는 14%·17반음 안팎) — 반주 윗소리를 잡은 것으로 보여 멜로디 통계에서 뺌")
    for n in S.get('excluded', []): L.append('- ' + n)
    if S.get('dropped_single_song_items'): L.append(f"- 한 곡에서만 나온 진행·리듬 {S['dropped_single_song_items']}개는 원곡 재현을 막으려고 버렸습니다(같은 느낌의 곡이 2곡 이상이면 남습니다).")
    return '\n'.join(L) + '\n'

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('root'); ap.add_argument('--only'); ap.add_argument('--report', default=os.path.join(HERE, '..', 'docs', 'STYLES.md'))
    ap.add_argument('--keep', action='store_true', help='이번에 분석하지 않은 기존 카테고리 통계를 남긴다')
    ap.add_argument('--jobs', type=int, default=2, help='동시에 분석할 곡 수(코어 수)')
    ap.add_argument('--out-dir', help='시험용: 저장소 대신 이 폴더에 style_stats.json·style_stats.js를 쓴다')
    a = ap.parse_args()
    global OUT, OUT_JS
    if a.out_dir: OUT = os.path.join(a.out_dir, 'style_stats.json'); OUT_JS = os.path.join(a.out_dir, 'style_stats.js')
    out = {'version': 1, 'note': '사용자 샘플에서 뽑은 통계(2곡 이상 공통 항목)와, style.json에 copy를 켠 레퍼런스 카테고리의 원곡 코드 진행(ref_songs, 곡 이름 없음). 멜로디 음표열은 없다.', 'styles': {}}
    if a.keep and os.path.exists(OUT): out['styles'] = json.load(open(OUT, encoding='utf-8')).get('styles', {})
    only = set(a.only.split(',')) if a.only else None
    flows_raw, alias = collections.defaultdict(list), {}
    reps = ['# 샘플 분석 보고서', '', '`tools/analyze_samples.py`가 만든 카테고리별 규칙 요약. 로마 숫자는 그 카테고리 주 조성(장조면 장조 으뜸음, 단조면 단조 으뜸음) 기준.', '']
    for cid in sorted(os.listdir(a.root)):
        d = os.path.join(a.root, cid)
        if not os.path.isdir(d) or (only and cid not in only): continue
        meta = json.load(open(os.path.join(d, 'style.json'), encoding='utf-8')) if os.path.exists(os.path.join(d, 'style.json')) else {}
        songs, fails = [], []
        files = [fn for fn in sorted(os.listdir(d)) if fn.lower().endswith(MIDI_EXT + SCORE_EXT + AUDIO_EXT)]
        hints = [(meta.get('tempo_hint') or {}).get(fn) if isinstance(meta.get('tempo_hint'), dict) else meta.get('tempo_hint') for fn in files]
        cache = os.path.join(a.root, '.cache')
        import multiprocessing as mp   # spawn: numpy·onnxruntime 스레드가 있는 채로 fork하면 작업이 서로 기다리다 멈춘다
        with mp.get_context('spawn').Pool(max(1, a.jobs)) as pool: res = pool.map(_job, [(os.path.join(d, fn), h, cache, int(meta.get('max_sec', 240)), float(meta.get('mel_jump', 1.2))) for fn, h in zip(files, hints)])
        for fn, (s, err) in zip(files, res):
            try:
                if err: raise ValueError(err)
                s = tidy_audio(s)
                kh = (meta.get('key_hint') or {}).get(fn)
                if kh: s = apply_key_hint(s, kh)
                if s['bars'] < 4 or len(s['mel']) < 8 or len(s['ch']) < 2: raise ValueError('너무 짧거나 멜로디·코드를 찾지 못함')
                s['secs'] = segment(s); s['id'] = fn
                songs.append(s)
                print(f"  {cid}/{fn}: {s['tempo']}BPM {'단조' if s['mode'] == 'minor' else '장조'} {s['bars']}마디 멜로디 {len(s['mel'])}음({s['mel_src']}) 형식 " + ' '.join(f"{x['L']}{x['n']}:{x['role']}" for x in s['secs']), file=sys.stderr)
            except Exception as e:
                fails.append((fn, str(e))); print(f'  {cid}/{fn}: 건너뜀 — {e}', file=sys.stderr)
        if not songs: print(f'{cid}: 분석된 곡 없음', file=sys.stderr); continue
        GR = meta.get('groups') or {}
        for s in songs:
            h = file_key(os.path.join(d, s['id']), None).split('_')[0]
            if s['id'] in GR: alias[h] = 'g:' + GR[s['id']]
            flows_raw[cid].append((h, max(1, (meta.get('weights') or {}).get(s['id'], 1)), song_flows(s)))
        for s in songs: s.pop('vel', None)
        S = category_stats(songs, meta)
        S['source'] = f'사용자 샘플 {len(songs)}곡 (곡 목록은 저장하지 않음)'; S['license'] = meta.get('license', '사용자 샘플 — 통계만')
        S['meta'] = {k: meta[k] for k in ('name', 'base', 'group', 'ex', 'weight', 'keywords', 'arr', 'harmony', 'tempo', 'minor', 'flat7', 'copy') if k in meta}
        if meta.get('copy'):
            # 원곡 코드 진행(사용자 지정 레퍼런스, 곡 이름 없이 번호만). 같은 곡의 다른 버전은 하나만
            seen, refs = set(), []
            for s in songs:
                g = GR.get(s['id'], s['id'])
                if g in seen: continue
                ph = copy_phrases(s)
                if ph: seen.add(g); refs.append({'mode': s['mode'], 'tempo': s['tempo'], 'phrases': ph})
            S['ref_songs'] = refs
        out['styles'][cid] = S
        reps.append(report(cid, meta, songs, S, fails))
    # 코드 흐름: 이번에 분석한 모든 카테고리의 곡을 통틀어 서로 다른 2곡(같은 곡 버전은 한 곡) 이상에서 나온 것만.
    # 카테고리별 빈도 = 그 카테고리 안에서 그 흐름이 나온 곡 수(중점 곡 가중 포함)
    df = collections.defaultdict(set)
    for cid, L in flows_raw.items():
        for h, w, fs in L:
            for f in fs: df[f].add(alias.get(h, h))
    for cid, L in flows_raw.items():
        if cid not in out['styles']: continue
        cnt = collections.Counter()
        for h, w, fs in L:
            for f in fs:
                if len(df[f]) >= 2: cnt[f] += w
        fl = {}
        for f, n in cnt.most_common():
            md, p = f.split(' ', 1); fl.setdefault(md, [])
            if len(fl[md]) < 250: fl[md].append([p, n])
        out['styles'][cid]['chord_flows'] = fl
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(out, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False)
    with open(OUT_JS, 'w', encoding='utf-8') as f:
        f.write('/* 생성 파일 — tools/analyze_samples.py 산출물. 손으로 고치지 말 것. 사용자 샘플 카테고리 통계 + copy 카테고리의 원곡 코드 진행(멜로디 음표열 없음). */\n')
        f.write('var STYLE_STATS=' + json.dumps(out, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/') + ';\n')
    if a.report:
        open(a.report, 'w', encoding='utf-8').write('\n'.join(reps))
    print('\n'.join(reps))

if __name__ == '__main__':
    main()
