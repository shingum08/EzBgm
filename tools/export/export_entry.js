/* 곡 스케치 내보내기 모듈(빌드: tools/build_export.sh → vendor/export/songsketch_export.js)
   · renderSF: 사운드폰트(GeneralUser GS + Salamander 피아노)로 MIDI를 실시간보다 빠르게 렌더 — spessasynth_core(Apache-2.0)
   · encodeMp3: 스테레오 PCM → MP3 — lamejs(LGPL-3.0, @breezystack/lamejs)
   모듈 워커로 띄우면 메시지로, 메인 스레드에서 import하면 함수로 쓴다. */
import { BasicMIDI, SoundBankLoader, SpessaSynthProcessor, SpessaSynthSequencer } from 'spessasynth_core';
import { Mp3Encoder } from '@breezystack/lamejs';

const tick = () => new Promise(r => setTimeout(r, 0));

export async function renderSF({ bank, piano, orch, gugak, midi, sampleRate = 44100, tail = 2.5, onProgress }) {
  const synth = new SpessaSynthProcessor(sampleRate, { eventsEnabled: false });
  synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(bank), 'main');
  /* Salamander 그랜드 피아노(0번)를 GeneralUser GS 피아노보다 먼저(재생과 같은 우선순위) */
  if (piano) synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(piano), 'piano');
  /* 오케스트라(VSCO 2 CE·VCSL, CC0): 현악·금관·팀파니·하프·오케스트라 킷을 GeneralUser GS보다 먼저 */
  if (orch) synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(orch), 'orch');
  /* 국악기(국립국악원, 공공누리 1유형) */
  if (gugak) synth.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(gugak), 'gugak');
  synth.soundBankManager.priorityOrder = [gugak && 'gugak', orch && 'orch', piano && 'piano', 'main'].filter(Boolean);
  await synth.ready;
  synth.setSystemParameter('autoAllocateVoices', true);
  const mid = BasicMIDI.fromArrayBuffer(midi);
  const seq = new SpessaSynthSequencer(synth);
  seq.skipToFirstNoteOn = false;
  seq.loadNewSongList([mid]);
  seq.loopCount = 0;
  seq.play();
  const total = Math.ceil(sampleRate * (mid.duration + tail));
  const L = new Float32Array(total), R = new Float32Array(total);
  const BS = 128; let done = 0, last = 0;
  while (done < total) {
    seq.processTick();
    const n = Math.min(BS, total - done);
    synth.process(L, R, done, n);
    done += n;
    if (done - last > sampleRate * 2) { last = done; if (onProgress) onProgress(done / total); await tick(); }
  }
  return [L, R];
}

export async function encodeMp3(L, R, sampleRate = 44100, kbps = 192, onProgress) {
  const enc = new Mp3Encoder(2, sampleRate, kbps), out = [];
  const FR = 1152, CH = FR * 40, l16 = new Int16Array(CH), r16 = new Int16Array(CH);
  const to16 = (src, dst, o, n) => { for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, src[o + i])); dst[i] = x < 0 ? x * 32768 : x * 32767; } };
  for (let o = 0; o < L.length; o += CH) {
    const n = Math.min(CH, L.length - o);
    to16(L, l16, o, n); to16(R, r16, o, n);
    const b = enc.encodeBuffer(l16.subarray(0, n), r16.subarray(0, n));
    if (b.length) out.push(new Uint8Array(b));
    if (onProgress) onProgress(Math.min(1, (o + n) / L.length));
    if ((o / CH) % 8 === 7) await tick();
  }
  const e = enc.flush(); if (e.length) out.push(new Uint8Array(e));
  const len = out.reduce((a, b) => a + b.length, 0), mp3 = new Uint8Array(len); let p = 0;
  for (const b of out) { mp3.set(b, p); p += b.length; }
  return mp3;
}

/* 모듈 워커로 쓸 때: {type:'render'|'encode', …} → {type:'progress', stage, value} … {type:'done', …} */
if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = async ev => {
    const m = ev.data;
    try {
      if (m.type === 'render') {
        const [L, R] = await renderSF({ bank: m.bank, piano: m.piano, orch: m.orch, gugak: m.gugak, midi: m.midi, sampleRate: m.sampleRate, onProgress: v => self.postMessage({ type: 'progress', stage: 'render', value: v }) });
        self.postMessage({ type: 'done', L, R }, [L.buffer, R.buffer]);
      } else if (m.type === 'encode') {
        const mp3 = await encodeMp3(m.L, m.R, m.sampleRate, m.kbps, v => self.postMessage({ type: 'progress', stage: 'encode', value: v }));
        self.postMessage({ type: 'done', mp3 }, [mp3.buffer]);
      }
    } catch (e) { self.postMessage({ type: 'error', message: String(e && e.message || e) }); }
  };
}
