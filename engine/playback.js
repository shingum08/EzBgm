/* ═══════════ 재생 v1.0 — 곡 스케치 트랙(멜로디·건반·패드·베이스·드럼) 룩어헤드 스케줄러 ═══════════
   · 샘플 가상악기: midi-js-soundfonts(FluidR3_GM CC BY 3.0 · MusyngKite CC BY-SA 3.0, Benjamin Gleitzman).
     필요한 음만 장3도 간격으로 받아 가까운 샘플을 피치 이동한다(v0.21 재즈 앱 방식 계승).
   · 샘플을 못 받으면(오프라인·차단·Claude 아티팩트처럼 외부 요청이 막힌 곳) 자동으로 내장 신스로 재생.
   · 드럼은 항상 내장 신스. 시간 단위: 엔진과 같은 16분음표. */
'use strict';
const Playback = (() => {
  const SAMPLE_BASE = 'https://gleitz.github.io/midi-js-soundfonts/';
  const SETS = {
    /* 피아노: Salamander Grand Piano V3(Alexander Holm, CC BY 3.0) 30개 음 — 같은 폴더 sounds/piano/<MIDI>.mp3, 못 받으면 FluidR3 */
    piano: { font: 'FluidR3_GM', inst: 'acoustic_grand_piano', lo: 33, hi: 96, local: './sounds/piano/', notes: [21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78, 81, 84, 87, 90, 93, 96, 99, 102, 105, 108] },
    epiano: { font: 'FluidR3_GM', inst: 'electric_piano_1', lo: 41, hi: 89 },
    nylon: { font: 'FluidR3_GM', inst: 'acoustic_guitar_nylon', lo: 45, hi: 81 },
    ebass: { font: 'FluidR3_GM', inst: 'electric_bass_finger', lo: 28, hi: 60 },
    synthbass: { font: 'FluidR3_GM', inst: 'synth_bass_1', lo: 28, hi: 60 },
    flute: { font: 'FluidR3_GM', inst: 'flute', lo: 58, hi: 96 },
    alto: { font: 'MusyngKite', inst: 'alto_sax', lo: 52, hi: 88 },
    strings: { font: 'FluidR3_GM', inst: 'string_ensemble_1', lo: 41, hi: 89 },
    warmpad: { font: 'FluidR3_GM', inst: 'pad_2_warm', lo: 41, hi: 89 },
    sawlead: { font: 'FluidR3_GM', inst: 'lead_2_sawtooth', lo: 48, hi: 96 },
    squarelead: { font: 'FluidR3_GM', inst: 'lead_1_square', lo: 48, hi: 96 },
    celesta: { font: 'FluidR3_GM', inst: 'celesta', lo: 60, hi: 100 },
    vibes: { font: 'FluidR3_GM', inst: 'vibraphone', lo: 52, hi: 92 },
    violin: { font: 'FluidR3_GM', inst: 'violin', lo: 55, hi: 100 },
    cleangtr: { font: 'FluidR3_GM', inst: 'electric_guitar_clean', lo: 40, hi: 84 },
    odgtr: { font: 'FluidR3_GM', inst: 'overdriven_guitar', lo: 40, hi: 88 },
    pickbass: { font: 'FluidR3_GM', inst: 'electric_bass_pick', lo: 28, hi: 60 },
    glock: { font: 'FluidR3_GM', inst: 'glockenspiel', lo: 72, hi: 104 }, marimba: { font: 'FluidR3_GM', inst: 'marimba', lo: 48, hi: 96 },
    steelgtr: { font: 'FluidR3_GM', inst: 'acoustic_guitar_steel', lo: 40, hi: 84 }, pizz: { font: 'FluidR3_GM', inst: 'pizzicato_strings', lo: 36, hi: 88 },
    harp: { font: 'FluidR3_GM', inst: 'orchestral_harp', lo: 36, hi: 96 }, timpani: { font: 'FluidR3_GM', inst: 'timpani', lo: 36, hi: 60 },
    choir: { font: 'FluidR3_GM', inst: 'choir_aahs', lo: 48, hi: 84 }, trumpet: { font: 'FluidR3_GM', inst: 'trumpet', lo: 52, hi: 88 },
    tuba: { font: 'FluidR3_GM', inst: 'tuba', lo: 28, hi: 60 }, trombone: { font: 'FluidR3_GM', inst: 'trombone', lo: 34, hi: 72 },
    viola: { font: 'FluidR3_GM', inst: 'viola', lo: 48, hi: 88 }, cello: { font: 'FluidR3_GM', inst: 'cello', lo: 36, hi: 76 }, contrabass: { font: 'FluidR3_GM', inst: 'contrabass', lo: 28, hi: 60 },
    spic: { font: 'FluidR3_GM', inst: 'string_ensemble_1', lo: 36, hi: 96 }, horn: { font: 'FluidR3_GM', inst: 'french_horn', lo: 40, hi: 80 },
    brass: { font: 'FluidR3_GM', inst: 'brass_section', lo: 40, hi: 84 }, bassoon: { font: 'FluidR3_GM', inst: 'bassoon', lo: 32, hi: 72 },
    clarinet: { font: 'FluidR3_GM', inst: 'clarinet', lo: 48, hi: 92 }, whistle: { font: 'FluidR3_GM', inst: 'whistle', lo: 60, hi: 96 }
  };
  /* 장르 → 트랙별 음원(샘플 이름 · 신스 대체 이름) */
  const SOUND = {
    ballad:  { melody: ['piano', 'piano'], keys: ['piano', 'piano'], pad: ['strings', 'strings'], bass: ['ebass', 'bass'] },
    pop:     { melody: ['squarelead', 'pluck'], keys: ['piano', 'piano'], pad: ['warmpad', 'pad'], bass: ['ebass', 'bass'] },
    citypop: { melody: ['alto', 'square'], keys: ['epiano', 'epiano'], pad: ['warmpad', 'pad'], bass: ['ebass', 'bass'] },
    dance:   { melody: ['sawlead', 'saw'], keys: ['squarelead', 'keysPluck'], pad: ['strings', 'sawpad'], bass: ['synthbass', 'bass'] },
    newage:  { melody: ['piano', 'piano'], counter: ['piano', 'piano'], keys: ['piano', 'piano'], pad: ['warmpad', 'pad'], bass: ['piano', 'bass'] },
    rock:    { melody: ['odgtr', 'saw'], keys: ['cleangtr', 'pluck'], pad: ['odgtr', 'saw'], bass: ['pickbass', 'bass'] },
    rpg:     { melody: ['flute', 'flute'], keys: ['piano', 'piano'], pad: ['strings', 'strings'], bass: ['ebass', 'bass'] },
    ambient: { melody: ['celesta', 'bell'], counter: ['vibes', 'bell'], keys: ['warmpad', 'pad'], pad: ['warmpad', 'pad'], bass: ['warmpad', 'drone'] }
  };
  /* 멜로디 악기를 바꾼 곡: [샘플 묶음, 대체 신스] */
  const LEAD_SND = { egtr: ['odgtr', 'saw'], violin: ['violin', 'flute'], epiano: ['epiano', 'epiano'], piano: ['piano', 'piano'], flute: ['flute', 'flute'], guitar: ['nylon', 'pluck'],
    celesta: ['celesta', 'bell'], bell: ['celesta', 'bell'], vibes: ['vibes', 'bell'], sax: ['alto', 'square'], square: ['squarelead', 'square'], saw: ['sawlead', 'saw'],
    gayageum: ['nylon', 'pluck'], taepyeongso: ['alto', 'square'], ajaeng: ['cello', 'strings'], saenghwang: ['clarinet', 'square'], yanggeum: ['harp', 'pluck'], piri: ['clarinet', 'square'] };
  const sndFor = s => { const b = sndBase(s), I = typeof SongSketch !== 'undefined' ? SongSketch.INST : null; return s.counterKey && I && I[s.counterKey] ? Object.assign({}, b, { counter: [I[s.counterKey][1], I[s.counterKey][2]] }) : b; };
  const lvl = k => k === 'counter' && song && song.counterFront ? 0.5 : LEVEL[k];   /* v1.33: 간주 솔로·듀엣은 멜로디만큼 */
  const sndBase = s => {
    /* 카테고리가 악기 목록(song.inst)을 주면 그것으로, 아니면 장르별 SOUND */
    const I = typeof SongSketch !== 'undefined' ? SongSketch.INST : null;
    let b = SOUND[s.genre] || SOUND.ballad;
    if (s.inst && I) { b = Object.assign({}, SOUND.ballad); for (const k of ['melody', 'keys', 'pad', 'bass', 'counter']) if (s.inst[k] && I[s.inst[k]]) b[k] = [I[s.inst[k]][1], I[s.inst[k]][2]]; if (!s.inst.counter) b.counter = b.melody; return b; }
    return s.leadOverride && LEAD_SND[s.lead] ? Object.assign({}, b, { melody: LEAD_SND[s.lead] }) : b; };
  const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const RAW = {}, DEC = new WeakMap();
  /* 음질: 'sf' = GeneralUser GS 사운드폰트(SpessaSynth, 기본, GitHub 데모에서만), 'std' = FluidR3_GM, 'hq' = MusyngKite(같은 GM 악기 이름, 다른 샘플 — 피아노·플루트·첼레스타 등 결이 다르다) */
  let quality = 'sf';
  const fontOf = s => quality === 'hq' ? 'MusyngKite' : s.font;
  const getAll = (ms, url) => Promise.all(ms.map(m => fetch(url(m)).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); }).then(b => [m, b]))).then(a => Object.fromEntries(a));
  const fetchSet = name => {
    const s = SETS[name], key = name + '@' + (s.local ? 'local' : quality);
    if (RAW[key]) return RAW[key];
    const gm = () => { const ms = []; for (let m = s.lo; m <= s.hi; m += 4) ms.push(m); return getAll(ms, m => SAMPLE_BASE + fontOf(s) + '/' + s.inst + '-mp3/' + NAMES[m % 12] + (Math.floor(m / 12) - 1) + '.mp3'); };
    /* 자체 음원(local)이 있으면 그것부터, 없으면(대화창 등) GM 샘플 */
    RAW[key] = (s.local ? getAll(s.notes, m => new URL(s.local + m + '.mp3', document.baseURI).href).catch(gm) : gm()).catch(e => { delete RAW[key]; throw e; });
    return RAW[key];
  };
  async function decodeSet(ac, name) {
    let per = DEC.get(ac); if (!per) { per = {}; DEC.set(ac, per); }
    const key = name + '@' + quality;
    if (per[key]) return per[key];
    const raw = await fetchSet(name), out = {};
    await Promise.all(Object.keys(raw).map(async m => { out[m] = await ac.decodeAudioData(raw[m].slice(0)); }));
    return (per[key] = out);
  }
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

  let ctx = null, master = null, rev = null, noiseBuf = null, buses = {}, banks = {};
  let song = null, events = [], playing = false, startAt = 0, offset = 0, ptr = 0, timer = null, onEnd = null;
  /* 믹스(샘플·신스 재생): 피아노·건반을 앞으로, 베이스·드럼을 또렷하게, 패드는 뒤로 — 사운드폰트 재생은 MIDI CC7(songsketch.js toMidi)이 같은 균형 */
  const muted = {}, LEVEL = { melody: 0.52, counter: 0.34, keys: 0.42, pad: 0.15, bass: 0.66, drums: 0.68 };
  let mode = 'synth';   /* 'soundfont' | 'samples' | 'synth' — 마지막 재생이 무엇으로 났는지 */

  /* ── 사운드폰트 재생(SpessaSynth + GeneralUser GS): 같은 폴더의 vendor·sounds 파일이 있을 때(GitHub 데모)만.
     곡을 MIDI로 바꿔 시퀀서로 튼다. 받을 수 없으면(대화창 미리보기 등) 아래 샘플·신스 경로로 넘어간다. */
  const SF = { lib: './vendor/spessasynth/spessasynth.js', worklet: './vendor/spessasynth/spessasynth_processor.min.js', bank: './sounds/songsketch-gu.sf2?v=1.8', piano: './sounds/piano.sf3?v=1.9', orch: './sounds/orchestra.sf3?v=1.18', gugak: './sounds/gugak.sf3?v=1.36',   /* 사운드폰트를 바꾸면 v를 올려 브라우저 캐시를 피한다 */ ready: null, synth: null, seq: null, playing: false };
  const CH = { melody: 0, keys: 1, pad: 2, bass: 3, counter: 4, drums: 9 };
  function loadSF() {
    if (SF.ready) return SF.ready;
    SF.ready = (async () => {
      const lib = await import(new URL(SF.lib, document.baseURI).href);
      await ctx.audioWorklet.addModule(new URL(SF.worklet, document.baseURI).href);
      const get = u => fetch(new URL(u, document.baseURI).href).then(r => { if (!r.ok) throw new Error('sound bank ' + r.status); return r.arrayBuffer(); });
      /* 내 사운드폰트(v1.26)가 있으면 내장 음원을 못 받아도(대화창 아티팩트) 그것만으로 재생 */
      const [buf, pbuf] = await Promise.all([get(SF.bank).catch(e => { if (SF.user) return null; throw e; }), SF.user ? null : get(SF.piano).catch(() => null)]);
      const synth = new lib.WorkletSynthesizer(ctx);
      synth.connect(master);
      const order = [];
      if (SF.user) { await synth.soundBankManager.addSoundBank(SF.user.buf.slice(0), 'user'); order.push('user'); }
      if (buf) { await synth.soundBankManager.addSoundBank(buf, 'main'); }
      /* Salamander 그랜드 피아노(0번)를 GeneralUser GS 피아노보다 먼저 */
      if (pbuf) { await synth.soundBankManager.addSoundBank(pbuf, 'piano'); order.push('piano'); SF.hasPiano = true; } else SF.hasPiano = false;
      if (buf) order.push('main');
      if (order.length > 1) synth.soundBankManager.priorityOrder = order;
      await synth.isReady;
      const seq = new lib.Sequencer(synth, { skipToFirstNoteOn: false });
      seq.loopCount = 0;
      seq.eventHandler.addEvent('songEnded', 'songsketch', () => { if (SF.playing) { SF.playing = false; playing = false; offset = 0; if (onEnd) onEnd(); } });
      SF.synth = synth; SF.seq = seq;
    })().catch(e => { SF.ready = null; throw e; });
    return SF.ready;
  }
  /* 오케스트라 음원(v1.18, VSCO 2 CE·VCSL CC0, 4MB): 현악·금관·팀파니·하프를 쓰는 곡에서만 처음 한 번 받아 GeneralUser GS보다 먼저 */
  const ORCH = new Set([40, 41, 42, 43, 44, 46, 47, 48, 49, 56, 57, 58, 60, 61]);
  /* 국악 음원(v1.34, 국립국악원 단음 음원 — 공공누리 1유형): 국악기·장단을 쓰는 곡에서만 */
  const GUGAK = new Set([15, 20, 68, 107, 110, 111]);
  const needsGugak = s => { if (typeof SongSketch === 'undefined' || !SongSketch.programsOf || !s) return false; const P = SongSketch.programsOf(s); return P.drumKit === 49 || P.drumKit === 50 || P.programs.some(p => GUGAK.has(p)); };
  const needsOrch = s => { if (typeof SongSketch === 'undefined' || !SongSketch.programsOf || !s) return false; const P = SongSketch.programsOf(s); return P.drumKit === 48 || P.programs.some(p => ORCH.has(p)); };
  const getBuf = u => fetch(new URL(u, document.baseURI).href).then(r => { if (!r.ok) throw new Error('sound bank ' + r.status); return r.arrayBuffer(); });
  const bankOrder = () => { SF.synth.soundBankManager.priorityOrder = [].concat(SF.hasGugak ? ['gugak'] : [], SF.hasOrch ? ['orch'] : [], SF.hasPiano ? ['piano'] : [], ['main']); };
  function ensureGugak() {
    if (!SF.gugakReady) SF.gugakReady = (async () => { await SF.synth.soundBankManager.addSoundBank(await getBuf(SF.gugak), 'gugak'); SF.hasGugak = true; bankOrder(); })().catch(e => { SF.gugakReady = null; throw e; });
    return SF.gugakReady;
  }
  async function ensureOrch() {
    if (SF.orchReady) return SF.orchReady;
    SF.orchReady = (async () => {
      const buf = await getBuf(SF.orch);
      await SF.synth.soundBankManager.addSoundBank(buf, 'orch');
      SF.hasOrch = true; bankOrder();   /* 내 사운드폰트를 쓰는 동안은 받지 않는다(playSF) */
    })().catch(e => { SF.orchReady = null; throw e; });
    return SF.orchReady;
  }
  function sfMutes() { if (!SF.synth) return; for (const k in CH) { const c = SF.synth.midiChannels[CH[k]]; if (c) c.setSystemParameter('isMuted', !!muted[k]); } }
  async function playSF(opt) {
    const midi = opt.midi || (typeof SongSketch !== 'undefined' ? SongSketch.toMidi(song) : null);
    if (!midi) throw new Error('no midi');
    await withTimeout(loadSF(), opt.sfWaitMs || 30000);
    if (needsOrch(song) && !SF.user) { try { await withTimeout(ensureOrch(), 20000); } catch (_) { /* 못 받으면 GeneralUser GS 악기로 */ } }
    if (needsGugak(song) && !SF.user) { try { await withTimeout(ensureGugak(), 20000); } catch (_) { /* 못 받으면 비슷한 악기로 */ } }
    const seq = SF.seq;
    await new Promise(res => { seq.eventHandler.addEvent('songChange', 'songsketch-load', () => { seq.eventHandler.removeEvent('songChange', 'songsketch-load'); res(); }); seq.loadNewSongList([{ binary: midi.buffer.slice(midi.byteOffset, midi.byteOffset + midi.byteLength), fileName: 'songsketch.mid' }]); setTimeout(res, 3000); });
    sfMutes();
    master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(.9, ctx.currentTime);
    seq.currentTime = opt.from || 0;
    seq.play();
    SF.playing = true; playing = true; mode = 'soundfont';
    return mode;
  }

  const MAKEUP = 1.4;   /* 출력 크기: 브라우저 녹음 기준 -13~-16 LUFS, 최고 -1dBFS 안팎 */
  function softClip(knee, ceil) { const n = 4096, c = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1, a = Math.abs(x); c[i] = Math.sign(x) * (a <= knee ? a : knee + (ceil - knee) * Math.tanh((a - knee) / (ceil - knee))); } return c; }
  /* 마스터 체인을 아무 오디오 컨텍스트에나(재생·MP3 내보내기 렌더 공용) */
  function buildChain(ac, raw) {
    const m = ac.createGain(); m.gain.value = raw ? 1 : 0.9;
    /* 마스터: 저음 살짝(작은 스피커에서 베이스가 들리게) → 컴프레서 → 소리 키우기 → 리미터 → 부드러운 클리핑(tanh) */
    const lowS = ac.createBiquadFilter(); lowS.type = 'lowshelf'; lowS.frequency.value = 120; lowS.gain.value = 2.5;
    const body = ac.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 700; body.Q.value = .8; body.gain.value = 1.2;   /* 베이스 배음·피아노 몸통 */
    const comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 8; comp.ratio.value = 3; comp.attack.value = .006; comp.release.value = .25;
    const make = ac.createGain(); make.gain.value = MAKEUP;
    const lim = ac.createDynamicsCompressor(); lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = .001; lim.release.value = .12;
    const clip = ac.createWaveShaper(); clip.curve = softClip(.85, .95);
    if (raw) m.connect(ac.destination);   /* 내보내기 조각 렌더: 마스터링은 이어 붙인 뒤 한 번만 */
    else { m.connect(lowS); lowS.connect(body); body.connect(comp); comp.connect(make); make.connect(lim); lim.connect(clip); clip.connect(ac.destination); }
    const rv = ac.createConvolver(); const len = ac.sampleRate * 2.6, ir = ac.createBuffer(2, len, ac.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    rv.buffer = ir; rv.connect(m);
    const nb = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    return { master: m, rev: rv, noiseBuf: nb };
  }
  function ensure() {
    if (ctx) return ctx;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    ({ master, rev, noiseBuf } = buildChain(ctx));
    return ctx;
  }
  function makeBuses() {
    for (const b of Object.values(buses)) { try { b.g.disconnect(); } catch (_) {} }
    buses = {};
    const send = Math.min(.8, (song.reverb ?? ({ ballad: .28, pop: .16, citypop: .13, dance: .1, newage: .36, ambient: .62, rpg: .3, rock: .14 }[song.genre] || .2)) + (song.dreamy ? .3 : 0));
    for (const k of Object.keys(LEVEL)) { const g = ctx.createGain(); g.gain.value = muted[k] ? 0 : lvl(k); const s = ctx.createGain(); s.gain.value = k === 'drums' ? send * .35 : send; if (song.duet && (k === 'melody' || k === 'counter') && ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = k === 'melody' ? -.25 : .28; g.connect(pn); pn.connect(master); } else g.connect(master); g.connect(s); s.connect(rev); buses[k] = { g }; }
  }

  /* ── 신스 대체 음색 ── */
  const fq = m => 440 * Math.pow(2, (m - 69) / 12);
  function env(g, t, a, peak, dec, sus, end, rel) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(.0002, peak), t + a); g.gain.exponentialRampToValueAtTime(Math.max(.0002, peak * sus), t + a + dec); g.gain.setValueAtTime(Math.max(.0002, peak * sus), Math.max(t + a + dec, end)); g.gain.exponentialRampToValueAtTime(.0001, Math.max(t + a + dec, end) + rel); }
  function osc(type, freq, t, stop, dest, detune) { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; if (detune) o.detune.value = detune; o.connect(dest); o.start(t); o.stop(stop); return o; }
  function synth(inst, dest, t, m, dur, vel) {
    const fr = fq(m), end = t + dur, g = ctx.createGain(); g.connect(dest);
    if (inst === 'piano') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(1200 + vel * 3500, t); lp.frequency.exponentialRampToValueAtTime(900, t + 1.2); lp.connect(g); osc('triangle', fr, t, end + 1.6, lp); const g2 = ctx.createGain(); g2.gain.value = .22; g2.connect(lp); osc('sine', fr * 2, t, end + 1.6, g2); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vel * .9, t + .006); g.gain.exponentialRampToValueAtTime(vel * .25, t + Math.min(1.4, .25 + dur)); g.gain.exponentialRampToValueAtTime(.0001, end + Math.min(1.5, .3 + dur * .5)); }
    else if (inst === 'flute') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600; lp.connect(g); const o = osc('sine', fr, t, end + .3, lp); const o2 = ctx.createGain(); o2.gain.value = .18; o2.connect(lp); osc('triangle', fr * 2, t, end + .3, o2); const lf = ctx.createOscillator(), lg = ctx.createGain(); lf.frequency.value = 5.2; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(fr * .006, t + .35); lf.connect(lg); lg.connect(o.frequency); lf.start(t); lf.stop(end + .3); env(g, t, .06, vel * .7, .2, .8, end, .18); }
    else if (inst === 'pluck' || inst === 'keysPluck') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(3500, t); lp.frequency.exponentialRampToValueAtTime(500, t + .25); lp.connect(g); osc('square', fr, t, end + .4, lp); env(g, t, .004, vel * .55, .35, .25, end, .2); }
    else if (inst === 'square') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400; lp.connect(g); osc('square', fr, t, end + .2, lp); osc('square', fr, t, end + .2, lp, 7); env(g, t, .01, vel * .32, .12, .75, end, .12); }
    else if (inst === 'saw') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200; lp.connect(g); osc('sawtooth', fr, t, end + .25, lp, -8); osc('sawtooth', fr, t, end + .25, lp, 8); env(g, t, .01, vel * .3, .15, .7, end, .15); }
    else if (inst === 'bell') { const mod = ctx.createOscillator(), mg = ctx.createGain(); mod.frequency.value = fr * 3.5; mg.gain.setValueAtTime(fr * 2.2, t); mg.gain.exponentialRampToValueAtTime(fr * .05, t + 1.5); mod.connect(mg); const o = osc('sine', fr, t, end + 2.5, g); mg.connect(o.frequency); mod.start(t); mod.stop(end + 2.5); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vel * .45, t + .005); g.gain.exponentialRampToValueAtTime(.0001, end + 2.4); }
    else if (inst === 'epiano') { const mod = ctx.createOscillator(), mg = ctx.createGain(); mod.frequency.value = fr; mg.gain.setValueAtTime(fr * 1.6, t); mg.gain.exponentialRampToValueAtTime(fr * .12, t + .5); mod.connect(mg); const o = osc('sine', fr, t, end + .8, g); mg.connect(o.frequency); mod.start(t); mod.stop(end + .8); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(vel * .6, t + .005); g.gain.exponentialRampToValueAtTime(vel * .2, t + .6); g.gain.exponentialRampToValueAtTime(.0001, end + .35); }
    else if (inst === 'strings' || inst === 'pad' || inst === 'sawpad') { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = inst === 'sawpad' ? 2400 : inst === 'strings' ? 1800 : 1100; lp.connect(g); const ty = inst === 'pad' ? 'triangle' : 'sawtooth'; osc(ty, fr, t, end + 1.2, lp, -7); osc(ty, fr, t, end + 1.2, lp, 7); if (inst !== 'pad') osc(ty, fr / 2, t, end + 1.2, lp); const at = inst === 'sawpad' ? .05 : inst === 'strings' ? .3 : .6; env(g, t, at, vel * (inst === 'pad' ? .35 : .16), .3, .9, end, inst === 'pad' ? 1 : .6); }
    else { const dr = inst === 'drone', lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(dr ? 400 : 900, t); lp.frequency.exponentialRampToValueAtTime(dr ? 300 : 420, t + .3); lp.connect(g); osc('sine', fr, t, end + .5, lp); const s2 = ctx.createGain(); s2.gain.value = .35; s2.connect(lp); osc('sawtooth', fr, t, end + .5, s2); dr ? env(g, t, .8, vel * .6, .5, .9, end, 1.2) : env(g, t, .005, vel * .75, .3, .6, end, .08); }
  }
  function drum(dest, t, n, vel) {
    { const m = /^(?:[kj][12]|b|z)([A-Zkt])2?$/.exec(n); if (m && n !== 'kick') n = { G: 'ohat', J: 'hat', M: 'hat', D: 'tomL', k: 'tomM', t: 'snare', B: 'kick', W: 'tomL', X: 'kick', Z: 'crash' }[m[1]]; }   /* 사물놀이 킷 → 신스 드럼 */
    n = { bdrum: 'kick', timpL: 'tomL', timpH: 'tomM', susc: 'crash', swell: 'crash' }[n] || n;   /* 오케스트라 킷 이름 → 신스 드럼 */
    const g = ctx.createGain(); g.connect(dest);
    const noise = (hp, bp, dec, amp) => { const s = ctx.createBufferSource(); s.buffer = noiseBuf; const fl = ctx.createBiquadFilter(); fl.type = bp ? 'bandpass' : 'highpass'; fl.frequency.value = bp || hp; const gg = ctx.createGain(); gg.gain.setValueAtTime(amp * vel, t); gg.gain.exponentialRampToValueAtTime(.0001, t + dec); s.connect(fl); fl.connect(gg); gg.connect(g); s.start(t); s.stop(t + dec + .05); };
    if (n === 'kick') { const o = ctx.createOscillator(), gg = ctx.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + .12); gg.gain.setValueAtTime(vel * 1.1, t); gg.gain.exponentialRampToValueAtTime(.0001, t + .32); o.connect(gg); gg.connect(g); o.start(t); o.stop(t + .35); }
    else if (n === 'snare') { noise(0, 1800, .16, .6); const o = ctx.createOscillator(), gg = ctx.createGain(); o.type = 'triangle'; o.frequency.value = 185; gg.gain.setValueAtTime(vel * .35, t); gg.gain.exponentialRampToValueAtTime(.0001, t + .1); o.connect(gg); gg.connect(g); o.start(t); o.stop(t + .12); }
    else if (n === 'rim') noise(0, 3200, .04, .5);
    else if (n === 'hat') noise(7500, 0, .045, .35);
    else if (n === 'ohat') noise(7000, 0, .22, .3);
    else if (n === 'clap') { for (const dt of [0, .012, .024]) noise(0, 1500, .12 + dt, .45); }
    else if (n === 'crash') noise(5000, 0, 1.3, .35);
    else if (n === 'tomL' || n === 'tomM' || n === 'tomH') { const f0 = { tomL: 110, tomM: 150, tomH: 200 }[n], o = ctx.createOscillator(), gg = ctx.createGain(); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * .55, t + .25); gg.gain.setValueAtTime(vel, t); gg.gain.exponentialRampToValueAtTime(.001, t + .35); o.connect(gg); gg.connect(g); o.start(t); o.stop(t + .4); }
    else if (n === 'shaker') noise(6000, 0, .05, .22);
    else if (n === 'tamb') { noise(8000, 0, .12, .3); noise(0, 5000, .08, .2); }
  }
  /* 샘플 한 음: 가장 가까운 샘플을 playbackRate로 맞춘다 */
  function sample(bank, dest, t, m, dur, vel, rel) {
    let best = null; for (const k in bank) { const d = Math.abs(+k - m); if (best === null || d < Math.abs(best - m)) best = +k; }
    if (best === null) return false;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = bank[best]; src.playbackRate.value = Math.pow(2, (m - best) / 12);
    g.gain.setValueAtTime(vel * 0.9, t); g.gain.setValueAtTime(vel * 0.9, t + Math.max(0.02, dur)); g.gain.exponentialRampToValueAtTime(0.0008, t + Math.max(0.02, dur) + rel);
    src.connect(g); g.connect(dest); src.start(t); src.stop(t + dur + rel + 0.05);
    return true;
  }

  const spb = () => 60 / song.tempo / 4;
  function flatten() {
    events = [];
    for (const k of ['melody', 'counter', 'keys', 'pad', 'bass', 'drums']) for (const e of (song.tracks[k] || [])) {
      if (k === 'drums') { events.push({ k, t: e.t, n: e.n, v: e.v }); continue; }
      for (const p of (e.chord || [e.p])) if (p !== null && p !== undefined) events.push({ k, t: song.pan ? SongSketch.swingAt(song, e.t, k === 'drums') : e.t + (song.swing && e.t % 4 === 2 ? song.swing * (song.trip ? 2 / 3 : 0.67) : 0), d: e.d, p, v: e.v, strings: e.inst === 'strings' && !song.inst });
    }
    events.sort((a, b) => a.t - b.t);
  }
  function schedule() {
    const now = ctx.currentTime, ahead = now + .15, sp = spb(), snd = sndFor(song);
    while (ptr < events.length) {
      const e = events[ptr], tt = startAt + (e.t * sp - offset); if (tt > ahead) break;
      if (tt >= now - .02 && buses[e.k]) playEvent(e, Math.max(now, tt), sp, snd);
      ptr++;
    }
    if (ptr >= events.length && ctx.currentTime > startAt + song.bars * 16 * sp - offset + .3) { stop(); offset = 0; if (onEnd) onEnd(); }
  }
  function playEvent(e, at, sp, snd) {
    const bus = buses[e.k].g;
    if (e.k === 'drums') return drum(bus, at, e.n, e.v);
    const [smp, syn] = e.strings ? ['strings', 'strings'] : (snd[e.k] || snd.melody), dur = Math.max(.06, e.d * sp * .96);
    const rel = e.k === 'pad' ? .8 : e.k === 'bass' ? .08 : .25;
    if (!(mode === 'samples' && banks[smp] && sample(banks[smp], bus, at, e.p, dur, e.v, rel))) synth(syn, bus, at, e.p, dur, e.v);
  }
  /* 재생: 샘플을 최대 waitMs 동안 받아 보고, 안 되면 신스로 바로 시작 */
  async function play(s, opt) {
    opt = opt || {};
    stop();
    song = s; onEnd = opt.onEnd || null;
    if (MO.port && MO.enabled) return playMidiOut(opt);   /* DAW로 보내기: 소리는 사용자 DAW의 가상 악기에서 */
    ensure(); if (ctx.state === 'suspended') ctx.resume();
    if ((quality === 'sf' || SF.user) && opt.samples !== false && typeof document !== 'undefined' && ctx.audioWorklet) {
      try { return await playSF(opt); } catch (_) { /* 사운드폰트를 못 받으면 샘플·신스로 */ }
    }
    const snd = sndFor(song);
    const need = [...new Set(['melody', 'keys', 'pad', 'bass'].map(k => snd[k][0]).concat(['strings'], (song.tracks.counter || []).length ? [(snd.counter || snd.melody)[0]] : []))];
    mode = 'synth';
    if (opt.samples !== false && typeof fetch === 'function') {
      try { const got = await withTimeout(Promise.all(need.map(n => decodeSet(ctx, n))), opt.waitMs || (quality === 'hq' ? 15000 : 6000)); need.forEach((n, i) => { banks[n] = got[i]; }); mode = 'samples'; }
      catch (_) { mode = 'synth'; }
    }
    master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(.9, ctx.currentTime);
    makeBuses(); flatten();
    offset = opt.from || 0; startAt = ctx.currentTime + .08;
    const t16 = offset / spb(); ptr = events.findIndex(e => e.t >= t16 - 1e-6); if (ptr < 0) ptr = events.length;
    playing = true; clearInterval(timer); timer = setInterval(schedule, 25); schedule();
    return mode;
  }
  function stop() {
    if (MO.playing) { stopMidiOut(); return; }
    if (SF.playing) { SF.playing = false; playing = false; offset = SF.seq.currentTime; SF.seq.pause(); SF.synth.stopAll(); return; }
    if (!playing) return;
    playing = false; clearInterval(timer); offset = position();
    if (master && ctx) { const g = master.gain; g.cancelScheduledValues(ctx.currentTime); g.setValueAtTime(g.value, ctx.currentTime); g.linearRampToValueAtTime(0, ctx.currentTime + .08);
      const old = buses; setTimeout(() => { for (const b of Object.values(old)) { try { b.g.disconnect(); } catch (_) {} } }, 150); buses = {}; }
  }
  /* ═══ MP3 내보내기 (v1.16) ═══
     사운드폰트를 받을 수 있으면(GitHub 데모) 모듈 워커에서 spessasynth_core로 실시간보다 빠르게 렌더 → 재생과 같은 마스터 체인 → MP3(lamejs, 192kbps).
     못 받으면(대화창 등) 재생과 같은 샘플·신스 그래프를 OfflineAudioContext에 한꺼번에 예약해 렌더. 꺼 둔 트랙은 빼고 내보낸다. */
  const EXPORT_MOD = './vendor/export/songsketch_export.js?v=1.34', SR = 44100;
  const withoutMuted = s => Object.assign({}, s, { tracks: Object.fromEntries(Object.entries(s.tracks).map(([k, v]) => [k, muted[k] ? [] : v])) });
  function viaWorker(msg, transfer, onProg) {
    return new Promise((res, rej) => {
      let w; try { w = new Worker(new URL(EXPORT_MOD, document.baseURI), { type: 'module' }); } catch (e) { return rej(e); }
      w.onmessage = ev => { const m = ev.data; if (m.type === 'progress') onProg && onProg(m.value); else { w.terminate(); m.type === 'done' ? res(m) : rej(new Error(m.message)); } };
      w.onerror = e => { w.terminate(); rej(e instanceof Error ? e : new Error(e.message || 'worker')); };
      w.postMessage(msg, transfer.filter(Boolean));
    });
  }
  async function exportCall(fn, msg, transfer, onProg) {
    try { return await viaWorker(msg, transfer, onProg); }
    catch (_) { const mod = await import(new URL(EXPORT_MOD, document.baseURI).href); return fn(mod, onProg); }   /* 워커를 못 띄우는 곳: 메인 스레드에서 */
  }
  async function masterOffline(L, R) {
    const off = new OfflineAudioContext(2, L.length, SR), b = off.createBuffer(2, L.length, SR);
    b.copyToChannel(L, 0); b.copyToChannel(R, 1);
    const src = off.createBufferSource(); src.buffer = b; src.connect(buildChain(off).master); src.start(0);
    return off.startRendering();
  }
  /* 샘플·신스 렌더: 곡 전체 음을 한 그래프에 올리면 노드가 수천 개라 실시간보다 느렸다(3분 42초 곡 8분) →
     15초 조각마다 그 조각에서 시작하는 음만 새 OfflineAudioContext에 올리고(꼬리 4초 포함) 이어 더한 뒤, 마스터 체인은 전체에 한 번 */
  async function renderGraph(s, onProg) {
    const keep = { ctx, master, rev, noiseBuf, buses, banks, song, mode, events };
    const CH = 15, TAIL = 4, dur = s.bars * 16 * (60 / s.tempo / 4) + 3, total = Math.ceil(dur * SR);
    const OL = new Float32Array(total), OR = new Float32Array(total);
    try {
      song = s; banks = {}; mode = 'synth';
      const snd = sndFor(song);
      const need = [...new Set(['melody', 'keys', 'pad', 'bass'].map(k => snd[k][0]).concat(['strings'], (song.tracks.counter || []).length ? [(snd.counter || snd.melody)[0]] : []))];
      if (typeof fetch === 'function') {
        const dec = new OfflineAudioContext(2, SR, SR);   /* 디코딩한 AudioBuffer는 다른 컨텍스트에서도 쓸 수 있다 */
        try { const got = await withTimeout(Promise.all(need.map(n => decodeSet(dec, n))), 15000); need.forEach((n, i) => { banks[n] = got[i]; }); mode = 'samples'; } catch (_) { mode = 'synth'; }
      }
      const used = mode; flatten();
      const sp = spb(), all = events;
      for (let c0 = 0; c0 < dur; c0 += CH) {
        /* 꼬리: 조각에서 시작한 음 중 가장 늦게 끝나는 음 + 울림(잔향 2.6초·패드 놓임) — 길게 끄는 패드가 조각 끝에서 잘리지 않게 */
        let end = c0 + CH;
        for (const e of all) { const at = .05 + e.t * sp; if (at >= c0 && at < c0 + CH) end = Math.max(end, at + (e.d || 1) * sp); }
        const len = Math.min(total - Math.floor(c0 * SR), Math.ceil((end - c0 + TAIL) * SR));
        if (len <= 0) break;
        const off = new OfflineAudioContext(2, len, SR);
        ctx = off; ({ master, rev, noiseBuf } = buildChain(off, true)); buses = {}; makeBuses();
        for (const e of all) { const at = .05 + e.t * sp; if (at >= c0 && at < c0 + CH && buses[e.k]) playEvent(e, at - c0, sp, snd); }
        const b = await off.startRendering(), o = Math.floor(c0 * SR), L = b.getChannelData(0), R = b.getChannelData(1);
        for (let i = 0; i < L.length && o + i < total; i++) { OL[o + i] += L[i]; OR[o + i] += R[i]; }
        onProg && onProg(Math.min(1, (c0 + CH) / dur));
      }
      return { buf: await masterOffline(OL, OR), used };
    } finally { ({ ctx, master, rev, noiseBuf, buses, banks, song, mode, events } = keep); }
  }
  /* 내보낼 소리 크기: 400ms 블록 RMS(-70dB 절대·-10dB 상대 게이트, BS.1770 방식에서 K 필터만 뺀 근사)를 -14로, 최고점은 -1dBFS 안.
     사운드폰트 렌더는 -13 LUFS 안팎, 내장 신스는 -6 LUFS로 너무 컸다 */
  function loudness(L, R, target = -14, ceil = 0.89) {
    const B = Math.round(SR * 0.4), blk = [];
    for (let o = 0; o + B <= L.length; o += B) { let e = 0; for (let i = o; i < o + B; i++) e += L[i] * L[i] + R[i] * R[i]; blk.push(e / (2 * B)); }
    const db = e => 10 * Math.log10(e + 1e-12), abs = blk.filter(e => db(e) > -70);
    if (!abs.length) return 1;
    const rel = db(abs.reduce((a, b) => a + b, 0) / abs.length) - 10, g2 = abs.filter(e => db(e) > rel);
    const lv = db(g2.reduce((a, b) => a + b, 0) / g2.length);
    let pk = 0; for (let i = 0; i < L.length; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
    const g = Math.min(Math.pow(10, (target - lv) / 20), ceil / (pk || 1));
    for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
    return g;
  }
  async function renderMaster(s, prog) {
    stop();
    const sm = withoutMuted(s);
    let buf = null, used = SF.user ? 'user' : 'soundfont';
    if ((quality === 'sf' || SF.user) && typeof OfflineAudioContext !== 'undefined') {
      try {
        const get = u => fetch(new URL(u, document.baseURI).href).then(r => { if (!r.ok) throw new Error('sound bank ' + r.status); return r.arrayBuffer(); });
        /* 내 사운드폰트(v1.26): 그 음원 하나로 렌더(내장 피아노·오케스트라를 얹지 않는다) */
        const [bank, piano, orch, gugak] = SF.user ? [SF.user.buf.slice(0), null, null, null] : await Promise.all([get(SF.bank), get(SF.piano).catch(() => null), needsOrch(sm) ? get(SF.orch).catch(() => null) : null, needsGugak(sm) ? get(SF.gugak).catch(() => null) : null]);
        const mid = SongSketch.toMidi(sm), midi = mid.buffer.slice(mid.byteOffset, mid.byteOffset + mid.byteLength);
        const r = await exportCall((mod, p) => mod.renderSF({ bank, piano, orch, gugak, midi, sampleRate: SR, onProgress: p }).then(([L, R]) => ({ L, R })),
          { type: 'render', bank, piano, orch, gugak, midi, sampleRate: SR }, [], v => prog('render', v));
        prog('render', 1);
        buf = await masterOffline(r.L, r.R);
      } catch (_) { buf = null; }
    }
    if (!buf) { const g = await renderGraph(sm, v => prog('render', v)); buf = g.buf; used = g.used; }
    loudness(buf.getChannelData(0), buf.getChannelData(1));
    return { buf, used };
  }
  /* WAV(v1.26): 언리얼 등 게임 엔진은 MP3를 가져오지 못한다 — 16비트 44.1kHz 스테레오 PCM */
  async function exportWav(s, opt) {
    opt = opt || {}; const prog = opt.onProgress || (() => {});
    const { buf, used } = await renderMaster(s, prog);
    const L = buf.getChannelData(0), R = buf.getChannelData(1), n = L.length, out = new DataView(new ArrayBuffer(44 + n * 4));
    const w = (o, t) => { for (let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
    w(0, 'RIFF'); out.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 2, true);
    out.setUint32(24, SR, true); out.setUint32(28, SR * 4, true); out.setUint16(32, 4, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * 4, true);
    for (let i = 0, o = 44; i < n; i++, o += 4) { out.setInt16(o, Math.max(-1, Math.min(1, L[i])) * 32767, true); out.setInt16(o + 2, Math.max(-1, Math.min(1, R[i])) * 32767, true); }
    prog('encode', 1);
    return { blob: new Blob([out.buffer], { type: 'audio/wav' }), mode: used, seconds: buf.duration };
  }
  async function exportMp3(s, opt) {
    opt = opt || {}; const prog = opt.onProgress || (() => {});
    const { buf, used } = await renderMaster(s, prog);
    const L = buf.getChannelData(0).slice(), R = buf.getChannelData(1).slice();
    /* 워커로 넘긴 L·R은 옮겨져 비므로, 워커가 실패하면 렌더 결과(buf)에서 다시 읽는다 */
    const r = await exportCall((mod, p) => mod.encodeMp3(buf.getChannelData(0), buf.getChannelData(1), SR, 192, p).then(mp3 => ({ mp3 })), { type: 'encode', L, R, sampleRate: SR, kbps: 192 }, [L.buffer, R.buffer], v => prog('encode', v));
    return { blob: new Blob([r.mp3], { type: 'audio/mpeg' }), mode: used, seconds: buf.duration };
  }
  /* ═══ 내 사운드폰트(v1.26) ═══ 사용자가 고른 .sf2·.sf3·.dls를 이 브라우저 안에서만 쓴다(올리거나 나누지 않는다).
     바꾸면 사운드폰트 재생기를 내리고, 다음 재생 때 새 구성으로 다시 띄운다 */
  function resetSF() {
    if (SF.playing) stop();
    if (SF.synth) { try { SF.seq.pause(); SF.synth.stopAll(); SF.synth.disconnect(); SF.synth.destroy(); } catch (_) {} }
    SF.ready = null; SF.synth = null; SF.seq = null; SF.orchReady = null; SF.hasOrch = false; SF.gugakReady = null; SF.hasGugak = false;
  }
  function setUserBank(buf, name) { resetSF(); SF.user = buf ? { buf, name: name || '내 사운드폰트', size: buf.byteLength } : null; }

  /* ═══ DAW로 보내기(v1.26, Web MIDI) ═══ 곡을 MIDI 파일로 만든 뒤 그 이벤트를 고른 MIDI 출력(가상 포트 → DAW)으로 제때 보낸다.
     채널 1 멜로디 · 2 건반 · 3 패드 · 4 베이스 · 5 대선율 · 10 드럼(파일과 같은 프로그램·CC7·CC91). 끈 트랙은 보내지 않는다.
     MIDI 클럭(선택): 4분음표당 24번 + 시작·정지·위치 — DAW를 곡 템포에 맞춰 녹음할 때 */
  const MO = { lastSent: 0, port: null, enabled: false, clock: false, playing: false, ev: [], ptr: 0, t0: 0, from: 0, spt: 0, active: new Set(), timer: 0, nextClk: 0, clkStep: 0, end: 0 };
  const CH_OF = { 0: 'melody', 1: 'keys', 2: 'pad', 3: 'bass', 4: 'counter', 9: 'drums' };
  function parseMidi(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), ppq = dv.getUint16(12), ev = []; let p = 14, uspq = 500000;
    while (p + 8 <= u8.length) {
      const len = dv.getUint32(p + 4), end = p + 8 + len; let q = p + 8, tick = 0, run = 0;
      if (String.fromCharCode(...u8.slice(p, p + 4)) === 'MTrk') while (q < end) {
        let d = 0, b; do { b = u8[q++]; d = (d << 7) | (b & 0x7f); } while (b & 0x80); tick += d;
        let st = u8[q];
        if (st === 0xff) { const ty = u8[q + 1]; q += 2; let l = 0; do { b = u8[q++]; l = (l << 7) | (b & 0x7f); } while (b & 0x80); if (ty === 0x51) uspq = (u8[q] << 16) | (u8[q + 1] << 8) | u8[q + 2]; q += l; continue; }
        if (st === 0xf0 || st === 0xf7) { q++; let l = 0; do { b = u8[q++]; l = (l << 7) | (b & 0x7f); } while (b & 0x80); q += l; continue; }
        if (st & 0x80) { run = st; q++; } else st = run;
        const n = (st & 0xf0) === 0xc0 || (st & 0xf0) === 0xd0 ? 1 : 2, msg = [st, ...u8.slice(q, q + n)]; q += n;
        ev.push({ tick, msg, ch: st & 0x0f, kind: st & 0xf0 });
      }
      p = end;
    }
    ev.sort((a, b) => a.tick - b.tick || (a.kind === 0x80 || (a.kind === 0x90 && a.msg[2] === 0) ? -1 : 0) - (b.kind === 0x80 || (b.kind === 0x90 && b.msg[2] === 0) ? -1 : 0));
    return { ev, spt: uspq / 1e6 / ppq, ppq };
  }
  const isOff = e => e.kind === 0x80 || (e.kind === 0x90 && e.msg[2] === 0);
  function midiTick() {
    const now = performance.now(), ahead = now + 150;
    while (MO.ptr < MO.ev.length) {
      const e = MO.ev[MO.ptr], at = MO.t0 + (e.tick * MO.spt - MO.from) * 1000;
      if (at > ahead) break; MO.ptr++;
      if (e.tick * MO.spt < MO.from - 1e-6 && (e.kind === 0x90 || e.kind === 0x80)) continue;
      const k = CH_OF[e.ch]; if (k && muted[k] && (e.kind === 0x90)) continue;
      /* 같은 음이 겹쳐 울리는 곳(한 곡에 수십 번)이 있어 끄기 신호는 하나도 빼지 않고 보낸다(v1.27.1 — 빼면 음이 안 꺼져 '삐~'가 남았다).
         켠 음은 모두 기억해 두고, 멈출 때 하나하나 끈다 */
      if (e.kind === 0x90 && !isOff(e)) MO.active.add(e.ch * 128 + e.msg[1]);
      const ts = Math.max(now, at); if (ts > MO.lastSent) MO.lastSent = ts;
      try { MO.port.send(e.msg, ts); } catch (_) {}
    }
    if (MO.clock) while (MO.nextClk < ahead) { try { MO.port.send([0xf8], Math.max(now, MO.nextClk)); } catch (_) {} MO.nextClk += MO.clkStep; }
    /* 마지막 이벤트(끄기 신호 포함)까지 다 보낸 뒤에 끝낸다 */
    if (MO.ptr >= MO.ev.length && now > MO.t0 + (Math.max(MO.end, MO.lastT) - MO.from) * 1000 + 400) { stopMidiOut(); offset = 0; if (onEnd) onEnd(); }
  }
  function playMidiOut(opt) {
    const raw = typeof SongSketch !== 'undefined' ? SongSketch.toMidi(song) : null; if (!raw) throw new Error('no midi');
    const { ev, spt, ppq } = parseMidi(raw);
    Object.assign(MO, { ev, spt, ptr: 0, from: opt.from || 0, t0: performance.now() + 120, active: new Set(), end: song.bars * 16 * (60 / song.tempo / 4), lastT: ev.length ? ev[ev.length - 1].tick * spt : 0 });
    /* 처음부터가 아니어도 악기·볼륨(0틱의 프로그램·CC)은 먼저 보낸다 */
    for (const e of ev) if (e.tick === 0 && (e.kind === 0xc0 || e.kind === 0xb0)) { try { MO.port.send(e.msg); } catch (_) {} }
    if (MO.clock) {
      MO.clkStep = spt * ppq / 24 * 1000; MO.nextClk = MO.t0;
      if (MO.from > 0) { const sp16 = Math.round(MO.from / (spt * ppq / 4)); try { MO.port.send([0xf2, sp16 & 0x7f, (sp16 >> 7) & 0x7f]); MO.port.send([0xfb], MO.t0); } catch (_) {} }
      else try { MO.port.send([0xfa], MO.t0); } catch (_) {}
    }
    MO.playing = true; playing = true; mode = 'midi';
    clearInterval(MO.timer); MO.timer = setInterval(midiTick, 20); midiTick();
    return Promise.resolve(mode);
  }
  /* 크롬은 MIDIOutput.clear()(예약된 메시지 취소)를 아직 하지 않는다 — 150ms 앞까지 예약해 둔 음 켜기가 끄기 뒤에 도착해 음이 남았다(v1.28.1).
     그래서 끄기는 지금 한 번, 마지막으로 예약한 시각 뒤에 한 번 더 보낸다 */
  function allOff() {
    if (!MO.port) return; offAt(performance.now()); offAt(Math.max(performance.now(), MO.lastSent) + 15);
  }
  function offAt(t) {
    /* 켠 적 있는 음마다 끄기를 보낸다(겹친 음 몫까지 두 번) + 서스테인 페달 떼기 + 모든 음 끄기(CC123)·모든 소리 끄기(CC120) — CC123을 무시하는 악기(ReaSynth 등)도 꺼지게 */
    for (const key of MO.active) { try { const m = [0x80 | (key >> 7), key & 127, 0]; MO.port.send(m, t); MO.port.send(m, t); } catch (_) {} }
    for (let c = 0; c < 16; c++) { try { MO.port.send([0xb0 | c, 64, 0], t); MO.port.send([0xb0 | c, 123, 0], t); MO.port.send([0xb0 | c, 120, 0], t); } catch (_) {} }
  }
  function stopMidiOut() {
    clearInterval(MO.timer); if (!MO.playing) return;
    offset = Math.max(0, (performance.now() - MO.t0) / 1000 + MO.from);
    MO.playing = false; playing = false;
    MO.ev = []; MO.ptr = 0;   /* 남은 예약을 더 보내지 않게 */
    if (MO.port) { try { MO.port.clear && MO.port.clear(); } catch (_) {} if (MO.clock) try { MO.port.send([0xfc]); } catch (_) {} }
    allOff(); MO.active.clear(); MO.lastSent = 0;
  }
  function setMidiOut(port, o) {
    if (MO.playing) stopMidiOut();
    MO.port = port || null; o = o || {};
    if (o.enabled !== undefined) MO.enabled = !!o.enabled; if (o.clock !== undefined) MO.clock = !!o.clock;
  }
  function midiTest() {
    if (!MO.port) return false; const t = performance.now();
    [60, 64, 67].forEach((n, i) => { MO.port.send([0x90, n, 96], t + i * 120); MO.port.send([0x80, n, 0], t + 900); });
    MO.port.send([0x99, 36, 100], t + 1000); MO.port.send([0x89, 36, 0], t + 1100);
    return true;
  }

  function position() { if (MO.playing) return Math.max(0, (performance.now() - MO.t0) / 1000 + MO.from); if (SF.playing) return SF.seq.currentTime; return playing && ctx ? Math.max(0, ctx.currentTime - startAt + offset) : offset; }
  function setMute(k, on) { muted[k] = !!on; sfMutes(); if (buses[k] && ctx) buses[k].g.gain.setTargetAtTime(on ? 0 : lvl(k), ctx.currentTime, .02); }
  return { exportMp3, exportWav, setUserBank, userBank: () => SF.user ? { name: SF.user.name, size: SF.user.size } : null, setMidiOut, midiOut: () => ({ port: MO.port, enabled: MO.enabled, clock: MO.clock }), midiTest, _parseMidi: parseMidi, needsOrch, _sf: () => SF, setQuality: q => { quality = q === 'hq' || q === 'std' ? q : 'sf'; }, quality: () => quality, play, stop, position, setMute, isPlaying: () => playing, mode: () => mode, seek: s => { offset = s; }, SETS, SOUND, _synth: (i, t, m) => { ensure(); synth(i, master, t, m, .5, .6); }, _drum: (n, t) => { ensure(); drum(master, t, n, .6); } };
})();
if (typeof module !== 'undefined') module.exports = Playback;
