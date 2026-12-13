// GeneralUser GS에서 곡 스케치가 쓰는 프리셋만 남긴다 (bank 0 + 표준 드럼 킷)
import { SoundBankLoader } from 'spessasynth_core';
import fs from 'fs';
const [src, dst] = process.argv.slice(2);
const KEEP = new Set([0, 4, 8, 9, 11, 12, 14, 24, 25, 27, 29, 30, 33, 34, 38, 40, 45, 46, 47, 48, 49, 52, 56, 58, 60, 61, 65, 70, 71, 73, 78, 80, 81, 89]);
const buf = fs.readFileSync(src);
const sb = SoundBankLoader.fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
console.log('presets', sb.presets.length, 'samples', sb.samples.length);
const drop = sb.presets.filter(p => {
  if (p.isGMGSDrum || p.isAnyDrums) return !(p.program === 0 && p.bankMSB === 0 && p.bankLSB === 0) && !(p.isGMGSDrum && p.program === 0);
  return !(p.bankMSB === 0 && (p.bankLSB || 0) === 0 && KEEP.has(p.program));
});
for (const p of drop) sb.deletePreset(p);
sb.removeUnusedElements();
console.log('kept', sb.presets.map(p => `${p.isGMGSDrum ? 'DRUM' : p.bankMSB}:${p.program} ${p.name}`).join(' | '));
const out = sb.writeSF2();
fs.writeFileSync(dst, Buffer.from(out));
console.log('samples', sb.samples.length, 'bytes', out.byteLength);
