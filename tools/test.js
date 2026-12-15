/* 엔진 전수 검사: node tools/test.js — 참고 자료 4종 × 6장르 × 2길이 × 20시드.
   무결성(겹침·음역·코드 구간 연속·곡 길이)·시드 재현·내보내기 형식·참고 실측 비교 */
const fs=require('fs');
const root=require('path').resolve(__dirname,'..');global.POP_STATS=JSON.parse(fs.readFileSync(root+'/tools/data/pop_stats.json','utf8'));
if(fs.existsSync(root+'/tools/data/style_stats.json'))global.STYLE_STATS=JSON.parse(fs.readFileSync(root+'/tools/data/style_stats.json','utf8'));   // 저장소의 샘플 카테고리도 전수 검사
const SS=require(root+'/engine/songsketch.js');
let errs=0,n=0;const agg={},strictAgg=[];
const REFS=Object.keys(SS.REFS);
for(const ref of REFS)for(const genre of Object.keys(SS.GENRES))for(const length of ['short','full'])for(let seed=1;seed<=20;seed++){
  let s;try{s=SS.generate({genre,length,seed,ref})}catch(e){errs++;if(errs<5)console.log('ERR',ref,genre,length,seed,e.stack.split('\n').slice(0,3).join(' | '));continue}
  n++;
  const m=s.tracks.melody;
  for(let i=0;i<m.length;i++){if(m[i].d<=0)throw 'dur '+genre;if(i&&m[i].t<m[i-1].t+m[i-1].d)throw 'overlap '+genre+seed;if(m[i].p<40||m[i].p>96)throw 'range '+m[i].p}
  let t=0;for(const c of s.chords){if(c.t!==t)throw 'chord gap '+ref+genre+seed+' '+c.t+' '+t;t+=c.d}
  if(t!==s.bars*16)throw 'chord len';
  const end=Math.max(...Object.values(s.tracks).flat().map(e=>e.t+e.d));if(end>s.bars*16)throw 'past end '+genre+' '+end+' '+s.bars*16;
  if(!s.secs.some(x=>x.role==='chorus'))throw 'no chorus '+ref+genre+seed;
  for(const c of (s.tracks.counter||[])){const ch=[...s.chords].reverse().find(x=>x.t<=c.t);const kr=s.keyRef+(ch.sec.shift||0);if(!SS.chordTones(ch.c).includes(((c.p-kr)%12+12)%12))throw 'counter non-chord '+genre+seed;if(c.t+c.d>s.bars*16)throw 'counter past end'}
  if(SS.GENRES[genre].drums&&s.introDrums!==true)throw 'intro drums default '+genre;
  if(SS.GENRES[genre].drums&&!s.tracks.drums.some(d=>d.t<s.secs[0].n*16&&d.t<16))throw 'no drums in first bar '+genre+seed;
  if(s.melodyMode==='chord'){ // 코드 구성음 모드: 강박 코드톤 100%, 반음계 음 0, 코드 밖 음은 박자 사이 짧은 음만
    if(s.diag.chordtoneStrong<1)throw 'strong non-chord '+ref+genre+seed+' '+s.diag.chordtoneStrong;
    if(s.diag.chromatic>0)throw 'chromatic '+ref+genre+seed;
    strictAgg.push(s.diag);}
  const k=ref+'/'+(['newage','ambient'].includes(genre)?'newage':'pop')+'/'+length;(agg[k]=agg[k]||[]).push(SS.generate({genre,length,seed,ref,melody:'stats',harmony:'stats'}).diag);   // 실측 비교는 실측 멜로디 + 실측 코드 진행
  if(seed===1){const s2=SS.generate({genre,length,seed,ref});if(JSON.stringify(s2.tracks)!==JSON.stringify(s.tracks))throw 'not reproducible';}
}
console.log('songs',n,'errors',errs);
{const m=a=>a.reduce((x,y)=>x+y,0)/a.length;const md=a=>{a=a.filter(x=>x!=null).sort((x,y)=>x-y);return a[a.length>>1]};
 console.log('코드 구성음 모드(기본)',strictAgg.length,'곡: 강박 코드톤',m(strictAgg.map(d=>d.chordtoneStrong)).toFixed(3),'· 모든 음 코드톤',m(strictAgg.map(d=>d.chordtoneAll)).toFixed(3),'· 반음계 음',m(strictAgg.map(d=>d.chromatic)).toFixed(4),'· 같은 음 반복',md(strictAgg.map(d=>d.repeatNote)).toFixed(3),'· 반음 진행',md(strictAgg.map(d=>d.semitone)).toFixed(3),'· 프레이즈 끝 I·V',m(strictAgg.map(d=>d.phraseEnd||0)).toFixed(2));
 console.log('아래 표는 실측 분포 모드(melody·harmony:\'stats\') — 실측 비교용');}
const med=a=>{a=a.filter(x=>x!==null&&x!==undefined&&!isNaN(x)).sort((x,y)=>x-y);return a.length?a[a.length>>1]:null};
const f=(x,d=2)=>x===null?'—':x.toFixed(d);
console.log('참고'.padEnd(20),'음/마디 강박CT 후렴-벌스 반복마디 최고음위치 최고음섹션 반음진행 같은음 프레이즈끝I·V');
for(const ref of REFS){const r=SS.stats(ref);
  console.log(('['+SS.REFS[ref].name+' 실측]').padEnd(20),f(r.notes_per_bar.B_mid),f(r.chordtone_strong),f((r.register_chorus_minus_verse||{}).median??null,1),f(r.repeat.same_letter_bar_exact),f(r.peak.first_pos_q[1]),String(Math.round(r.peak.sections_touching_top_median)).padStart(3),f(r.interval_shares.semitone,3),f(r.interval_shares.repeat,3),f(r.phrase_end_tonic_dominant));
  for(const [k,v] of Object.entries(agg))if(k.startsWith(ref+'/'))console.log(('  '+k.slice(ref.length+1)).padEnd(20),f(med(v.map(d=>d.notesPerBar))),f(med(v.map(d=>d.chordtoneStrong))),f(med(v.map(d=>d.chorusMinusVerse)),1),f(med(v.map(d=>d.repeatExact))),f(med(v.map(d=>d.topFirstPos))),String(med(v.map(d=>d.topSections))).padStart(3),f(med(v.map(d=>d.semitone)),3),f(med(v.map(d=>d.repeatNote)),3),f(v.reduce((a,d)=>a+(d.phraseEnd||0),0)/v.length));
}
for(const ref of ['kr','jp','cn']){const s=SS.generate({genre:'pop',seed:7,ref});console.log(s.refName,'·',s.title,'·',s.secs.map(x=>x.label+x.n+(x.shift?'↑'+x.shift:'')).join(' '));
  console.log('   ',s.chords.slice(0,12).map(c=>SS.chordName(c.c,s.keyRef)).join(' '),' 화성 출처',JSON.stringify(s.harmSource));}
// 형식 출처 비율(한국 중심): 마디 수 없는 템플릿(한국 코드표) 비중
{let kr=0,N=200;for(let seed=1;seed<=N;seed++){const s=SS.generate({genre:'pop',seed,ref:'kr'});if(s.template.includes('?'))kr++}console.log('한국 중심에서 한국 형식 템플릿 비율',(kr/N).toFixed(2),'(목표 0.60)')}
// 리듬 반복(4·2·1마디 뒤 시작점 같음)
const lag={1:[],2:[],4:[]};
for(const genre of ['ballad','pop','newage'])for(let seed=1;seed<=30;seed++){const s=SS.generate({genre,seed,ref:'cn'});
  for(const sec of s.secs){if(!['verse','chorus','bridge','pre'].includes(sec.role)||sec.n<8)continue;
    const on=k=>s.tracks.melody.filter(m=>m.t>=(sec.b0+k)*16&&m.t<(sec.b0+k+1)*16).map(m=>m.t%16).join(',');
    for(let k=0;k<sec.n;k++){if(!on(k))continue;for(const L of [1,2,4])if(k>=L)lag[L].push(+(on(k)===on(k-L)))}}}
const mean=a=>(a.reduce((x,y)=>x+y,0)/a.length).toFixed(3);
console.log('중국 중심 onset lag repeat  1:',mean(lag[1]),' 2:',mean(lag[2]),' 4:',mean(lag[4]),'  (POP909 0.041 / 0.135 / 0.209)');
// 멜로디 악기 바꾸기: 문장 → lead, MIDI 멜로디 트랙 프로그램
{const o=SS.parsePrompt('아련하고 밝은 판타지 게임 OST, EP멜로디, 전조, 풀버전');if(o.genre!=='rpg'||o.lead!=='epiano')throw 'lead parse '+JSON.stringify(o);
 const s=SS.generate(Object.assign({seed:3},o));const mid=SS.toMidi(s);let found=false;for(let i=0;i<mid.length-1;i++)if(mid[i]===0xc0&&mid[i+1]===4)found=true;if(!found)throw 'lead program not in midi';
 for(const [t,id] of [['피아노 반주에 바이올린 멜로디','violin'],['뉴에이지 피아노',undefined],['기타 등등 신나는 댄스',undefined],['통기타 감성 발라드','guitar'],['칩튠 게임 bgm','square']])if(SS.parsePrompt(t).lead!==id)throw 'lead parse '+t;
 for(const [t,g,dr] of [['몽환적인 미디움 락','rock',true],['몽환적인 앰비언트','ambient',true],['몽환적인 분위기','ambient',true],['기록하고 싶은 발라드','ballad',false],['하드록 밴드','rock',false],['연락이 끊긴 밤의 팝','pop',false],['몽환적인 시티팝','citypop',true]]){const o=SS.parsePrompt(t);if(o.genre!==g||!!o.dreamy!==dr)throw 'genre parse '+t+' '+JSON.stringify(o)}
 console.log('멜로디 악기 검사 통과')}
// 카테고리 예시 문장(칩)이 그 카테고리로 읽히는지
{const bad=Object.entries(SS.GENRES).filter(([id,g])=>SS.parsePrompt(g.ex).genre!==id).map(([id])=>id);if(bad.length)throw 'category example parse '+bad;console.log('카테고리 예시 문장 '+Object.keys(SS.GENRES).length+'개 인식 통과')}
// 샘플 카테고리: 같은 스키마 통계를 STYLE_STATS로 넣으면 ① 기존 카테고리에 섞이고 ② 새 카테고리(base 편곡 빌림)가 생긴다 — 실제 통계 대신 중국 통계로 흉내
{const cn=global.POP_STATS.corpora.cn;
 global.STYLE_STATS={styles:{lofi:Object.assign({},cn,{n_songs:8,tempo:{q:[70,76,82],minor_share:1},meta:{}}),
   spacegame:Object.assign({},cn,{n_songs:3,tempo:{q:[100,110,120],minor_share:0},meta:{name:'게임 · 우주 탐험',base:'rpg',group:'game',ex:'광활한 우주 탐험 게임 BGM',keywords:['우주']}})}};
 SS.registerStyles();
 const G=SS.GENRES.spacegame;if(!G||G.group!=='game'||G.lead!==SS.GENRES.rpg.lead)throw 'style genre '+JSON.stringify(G);
 if(SS.parsePrompt('광활한 우주 탐험 게임 BGM').genre!=='spacegame')throw 'style parse';
 let bad=0;for(let seed=1;seed<=40;seed++){for(const genre of ['lofi','spacegame']){const s=SS.generate({genre,seed});
   const sty=SS.styleInfo(genre);if(!s.style||s.style.weight!==sty.weight||!(s.refWeights['style:'+genre]>0))bad++;
   if(s.tempo<sty.tempo[0]||s.tempo>sty.tempo[1])bad++;if(s.mode!==(genre==='lofi'?'minor':'major'))bad++;
   if(s.diag.chordtoneStrong<1||s.diag.chromatic>0)bad++;if(!s.secs.some(x=>x.role==='chorus'))bad++;}}
 const off=SS.generate({genre:'lofi',seed:1,style:false});if(off.style)bad++;
 // 샘플 코드 흐름(2곡 이상 공통)이 있는 카테고리: 그 흐름을 통째로 쓴다(v1.15)
 global.STYLE_STATS={styles:{fewcat:{n_songs:1,tempo:{q:[96,96,96],minor_share:0},chord_bigram:[['0:M7','5:M7',5],['5:M7','4:7',5],['4:7','9:m7',5],['9:m7','2:m7',4],['2:m7','7:7',4],['7:7','0:M7',4]],chord_dur16:{'8':10,'16':2},chord_flows:{major:[['0:M 5:M 7:M 0:M',2],['0:M 9:m 5:M 7:M',2],['0:M 9:m 5:M 4:m 10:M 7:M',3],['9:m 5:M 0:M 7:M',2]]},meta:{name:'게임 · 시험',base:'rpg',group:'game',ex:'시험용 카테고리',keywords:['시험용']}}}};
 SS.registerStyles();{let st=0;for(let seed=1;seed<=40;seed++){const s=SS.generate({genre:'fewcat',seed});st+=Object.values(s.harmSource).filter(v=>v==='style').length;if(s.diag.chordtoneStrong<1||s.diag.chromatic>0)bad++;if(s.tempo<92||s.tempo>100)bad++}if(!st)bad++}
 global.STYLE_STATS={styles:{}};SS.registerStyles();if(SS.GENRES.spacegame||SS.GENRES.fewcat)bad++;
 if(bad)throw 'style checks '+bad;console.log('샘플 카테고리 검사 통과 (기존 카테고리 섞기 · 새 카테고리 등록·문장 인식 · 템포·조 반영 · 강박 코드톤)')}
// 내보내기 형식: MIDI 헤더, MusicXML 마디 합, zip 서명
{const s=SS.generate({genre:'citypop',seed:3});const mid=SS.toMidi(s);if(String.fromCharCode(...mid.slice(0,4))!=='MThd')throw 'midi header';
 const xml=SS.toMusicXml(s);const ms=xml.split('<measure ').slice(1);let bad=0;for(const m of ms){const d=[...m.matchAll(/<duration>(\d+)<\/duration>/g)].reduce((a,x)=>a+ +x[1],0);if(d!==16)bad++}
 if(ms.length!==s.bars||bad)throw 'musicxml measures '+ms.length+'/'+s.bars+' bad '+bad;
 const z=SS.zip([{name:'a.mid',data:mid},{name:'a.musicxml',data:xml}]);if(z[0]!==0x50||z[1]!==0x4b)throw 'zip';
 console.log('내보내기 검사: MIDI·MusicXML('+ms.length+'마디, 오류 0)·zip 통과')}
if(errs)process.exitCode=1;
