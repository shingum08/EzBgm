/* 엔진 전수 검사: node tools/test.js — 참고 자료 4종 × 6장르 × 2길이 × 20시드.
   무결성(겹침·음역·코드 구간 연속·곡 길이)·시드 재현·내보내기 형식·참고 실측 비교 */
const fs=require('fs');
const root=require('path').resolve(__dirname,'..');global.POP_STATS=JSON.parse(fs.readFileSync(root+'/tools/data/pop_stats.json','utf8'));
if(fs.existsSync(root+'/tools/data/style_stats.json'))global.STYLE_STATS=JSON.parse(fs.readFileSync(root+'/tools/data/style_stats.json','utf8'));   // 저장소의 샘플 카테고리도 전수 검사
const SS=require(root+'/engine/songsketch.js');
// v1.32: 레시피(정해진 조·템포·장단조)로 다시 만들면 같은 곡이어야 한다 — 옛 규칙(ev 없음)과 새 규칙(ev 1) 모두
{let bad=0,tot=0;for(const ev of [undefined,1,2])for(const genre of Object.keys(SS.GENRES))for(let seed=1;seed<=8;seed++){const a=SS.generate({genre,seed,ev}),b=SS.generate({genre,seed,ev,mode:a.mode,tonic:a.tonic,tempo:a.tempo,ref:a.ref,melody:a.melodyMode,introDrums:a.introDrums,harmony:a.harmony!=='color'?a.harmony:undefined,harmSeed:a.harmSeed,melSeed:a.melSeed,secSeeds:a.secSeeds});tot++;if(JSON.stringify(a.tracks)!==JSON.stringify(b.tracks))bad++}
 console.log('레시피 재현',tot-bad,'/',tot);if(bad)throw 'recipe not reproducible '+bad}
// v1.33: 간주에는 늘 선율(멜로디 또는 솔로)이 있고, 듀엣은 후렴 멜로디의 대부분에 3·6도 화음이 붙는다
{let inst=0,empty=0,mn=0,hn=0,ts=0,bad=0;for(const genre of Object.keys(SS.GENRES).filter(g=>!SS.GENRES[g].pan||SS.GENRES[g].panEv))for(let seed=1;seed<=12;seed++)for(const duet of [false,true]){const s=SS.generate({genre,seed,ev:2,duet,lead:duet?'flute':undefined}),C=s.tracks.counter,M=s.tracks.melody;
  for(const x of s.secs)if(x.role==='inst'&&x.n>=2){inst++;const a=x.b0*16,z=a+x.n*16;let hole=0;for(let b=a;b<z;b+=32)if(![...M,...C].some(e=>e.t<Math.min(z,b+32)&&e.t+e.d>b))hole++;if(hole)empty++}
  if(duet)for(const m of M)if(s.secs[m.sec].role==='chorus'){mn++;const h=C.find(c=>c.t===m.t);if(h){hn++;if([3,4,8,9].includes(Math.abs(m.p-h.p)))ts++;if([1,2,6,10,11].includes(Math.abs(m.p-h.p)))bad++}}}
 console.log('간주',inst,'곳 · 2마디 넘게 빈 곳',empty,'· 듀엣 후렴: 화음 붙은 음',(hn/mn).toFixed(2),'· 3·6도',(ts/hn).toFixed(2),'· 불협',(bad/hn).toFixed(3));if(empty/inst>0.05||hn/mn<0.9||ts/hn<0.7||bad/hn>0.03)throw 'interlude/duet'}
let errs=0,n=0;const agg={},strictAgg=[];
const v129={iv:0,step:0,rep:0,leap:0,pre:0,preTon:0,verse:0,verseTon:0,mel:0,under:0,longN:0,m7root:0};   // v1.29 기본 모드 검사(GRAMMAR §26)
const REFS=Object.keys(SS.REFS);
for(const ref of REFS)for(const genre of Object.keys(SS.GENRES))for(const length of ['short','full'])for(let seed=1;seed<=20;seed++){
  let s;try{s=SS.generate({genre,length,seed,ref,ev:2})}catch(e){errs++;if(errs<5)console.log('ERR',ref,genre,length,seed,e.stack.split('\n').slice(0,3).join(' | '));continue}
  n++;
  const m=s.tracks.melody;
  for(let i=0;i<m.length;i++){if(m[i].d<=0)throw 'dur '+genre;if(i&&m[i].t<m[i-1].t+m[i-1].d)throw 'overlap '+genre+seed;if(m[i].p<40||m[i].p>96)throw 'range '+m[i].p}
  let t=0;for(const c of s.chords){if(c.t!==t)throw 'chord gap '+ref+genre+seed+' '+c.t+' '+t;t+=c.d}
  if(t!==s.bars*16)throw 'chord len';
  const end=Math.max(...Object.values(s.tracks).flat().map(e=>e.t+e.d));if(end>s.bars*16)throw 'past end '+genre+' '+end+' '+s.bars*16;
  if(!s.secs.some(x=>x.role==='chorus'))throw 'no chorus '+ref+genre+seed;
  for(const c of (s.tracks.counter||[])){const ch=[...s.chords].reverse().find(x=>x.t<=c.t);const kr=s.keyRef+(ch.sec.shift||0);if(!SS.chordTones(ch.c).includes(((c.p-kr)%12+12)%12)&&!(c.d<=2&&c.t%4!==0&&[0,2,4,5,7,9,11].includes(((c.p-kr)%12+12)%12)))throw 'counter non-chord '+genre+seed;if(c.t+c.d>s.bars*16)throw 'counter past end'}
  if(SS.GENRES[genre].drums&&s.introDrums!==true)throw 'intro drums default '+genre;
  if(SS.GENRES[genre].drums&&!s.tracks.drums.some(d=>d.t<s.secs[0].n*16&&d.t<16))throw 'no drums in first bar '+genre+seed;
  if(s.percOnly)continue;   // 사물놀이 타악만: 선율·화성 검사는 해당 없음
  if(s.melodyMode==='chord'){ // 코드 구성음 모드: 강박 코드톤 100%, 반음계 음 0, 코드 밖 음은 박자 사이 짧은 음만
    if(s.diag.chordtoneStrong<1)throw 'strong non-chord '+ref+genre+seed+' '+s.diag.chordtoneStrong;
    if(s.diag.chromatic>0)throw 'chromatic '+ref+genre+seed;
    strictAgg.push(s.diag);
    // v1.29: 브리지·프리코러스 4마디 이상, 후렴 ≥ 첫 벌스, △7은 7음이 조 안인 자리에만(원곡 진행 제외), 음정·섹션 끝·멜로디 위 반주 집계
    const TON=s.mode==='minor'?9:0,v1=s.secs.find(x=>x.role==='verse'),c1=s.secs.find(x=>x.role==='chorus'),seenL={};
    for(const x of s.secs){if((x.role==='bridge'||x.role==='pre')&&x.n<4)throw 'short section '+ref+genre+seed+' '+x.role+x.n;
      if(seenL[x.L]||!s.harmSource[x.L])continue;seenL[x.L]=1;const last=x.half[x.half.length-1];
      if(s.harmSource[x.L]!=='copy')for(const c of x.half)if((c.q==='M7'||c.q==='M9')&&![0,2,4,5,7,9,11].includes((c.deg+11)%12))throw 'M7 on deg '+c.deg+' '+ref+genre+seed;
      if(x.role==='pre'){v129.pre++;if(last.deg===TON)v129.preTon++}if(x.role==='verse'){v129.verse++;if(last.deg===TON)v129.verseTon++}}
    if(v1&&c1&&length==='full'){let e=s.secs.indexOf(c1),tot=0;while(s.secs[e]&&s.secs[e].role==='chorus')tot+=s.secs[e++].n;if(tot<v1.n)throw 'chorus shorter than verse '+ref+genre+seed}
    for(let i=1;i<m.length;i++){if(m[i].t-(m[i-1].t+m[i-1].d)>=8)continue;const d=Math.abs(m[i].p-m[i-1].p);v129.iv++;if(d===0)v129.rep++;else if(d<=2)v129.step++;else v129.leap++}
    for(const nt of m){if(nt.d<4)continue;const ch=[...s.chords].reverse().find(c=>c.t<=nt.t),kr=s.keyRef+(ch.sec.shift||0);v129.longN++;if((ch.c.q==='M7'||ch.c.q==='M9')&&((nt.p-kr)%12+12)%12===ch.c.deg)v129.m7root++}
    if(seed<=4){const K=s.tracks.keys;for(const nt of m){if(nt.d<2)continue;let top=-1;for(const e of K){if(e.t>nt.t)break;if(e.t+e.d>nt.t)for(const p of (e.chord||[e.p]))if(p!=null&&p>top)top=p}v129.mel++;if(top>=nt.p)v129.under++}}}
  if(SS.GENRES[genre].pan)continue;   // 판 형식(외침·쉬는 마디)은 대중가요 실측 비교에서 뺀다
  const k=ref+'/'+(['newage','ambient'].includes(genre)?'newage':'pop')+'/'+length;(agg[k]=agg[k]||[]).push(SS.generate({genre,length,seed,ref,melody:'stats',harmony:'stats'}).diag);   // 실측 비교는 실측 멜로디 + 실측 코드 진행
  if(seed===1){const s2=SS.generate({genre,length,seed,ref,ev:2});if(JSON.stringify(s2.tracks)!==JSON.stringify(s.tracks))throw 'not reproducible';}
}
console.log('songs',n,'errors',errs);
{const m=a=>a.reduce((x,y)=>x+y,0)/a.length;const md=a=>{a=a.filter(x=>x!=null).sort((x,y)=>x-y);return a[a.length>>1]};
 console.log('코드 구성음 모드(기본)',strictAgg.length,'곡: 강박 코드톤',m(strictAgg.map(d=>d.chordtoneStrong)).toFixed(3),'· 모든 음 코드톤',m(strictAgg.map(d=>d.chordtoneAll)).toFixed(3),'· 반음계 음',m(strictAgg.map(d=>d.chromatic)).toFixed(4),'· 같은 음 반복',md(strictAgg.map(d=>d.repeatNote)).toFixed(3),'· 반음 진행',md(strictAgg.map(d=>d.semitone)).toFixed(3),'· 프레이즈 끝 I·V',m(strictAgg.map(d=>d.phraseEnd||0)).toFixed(2));
 const p=(a,b)=>b?a/b:0,leap=p(v129.leap,v129.iv),step=p(v129.step,v129.iv),preT=p(v129.preTon,v129.pre),verT=p(v129.verseTon,v129.verse),und=p(v129.under,v129.mel),m7=p(v129.m7root,v129.longN);
 console.log('기본 모드 v1.29: 순차',step.toFixed(3),'· 같은 음',p(v129.rep,v129.iv).toFixed(3),'· 도약(3반음+)',leap.toFixed(3),'(실측 순차 0.45~0.50 · 도약 0.26~0.33) · 프리코러스 끝 으뜸화음',preT.toFixed(2),'· 벌스 끝 으뜸화음',verT.toFixed(2),'(실측 0.17~0.25) · 반주가 멜로디 이상',und.toFixed(3),'· △7 위 근음(1박+)',m7.toFixed(4));
 if(leap>0.38||step<0.40)throw 'default melody too leapy '+leap.toFixed(3);if(preT>0.15)throw 'pre-chorus ends on tonic '+preT.toFixed(2);if(verT>0.38)throw 'verse ends on tonic '+verT.toFixed(2);if(und>0.12)throw 'keys over melody '+und.toFixed(3);if(m7>0.015)throw 'root over M7 '+m7.toFixed(4);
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
// v1.34 사극: 선율은 5음 음계만, 국악 킷·국악기 프로그램이 MIDI에 들어가고, 별달거리 벌스는 사물이 받는 마디에 선율이 없다. 옛 카테고리에는 5음 음계가 새지 않는다
{let bad=0,n=0;for(const genre of Object.keys(SS.GENRES).filter(g=>SS.GENRES[g].group==='saguk'))for(let seed=1;seed<=60;seed++){const s=SS.generate({genre,seed,ev:2,ref:'mit'});n++;
  for(const m of s.tracks.melody){const x=(((m.p-s.keyRef-(s.secs[m.sec].shift||0))%12)+12)%12;if(![0,2,4,7,9].includes(x))bad++}
  if(SS.programsOf(s).drumKit!==49)bad++;if(s.jang==='byeol')for(const x of s.secs)if(x.role==='verse'&&s.tracks.melody.slice(0,-1).some(m=>m.sec===s.secs.indexOf(x)&&m.t>=x.b0*16&&((m.t/16|0)-x.b0)%4>1))bad++;
  if(s.trip&&s.tracks.melody.some(m=>m.t%2))bad++;SS.toMidi(s)}
 SS.generate({genre:'sagukwar',seed:1});const p=SS.generate({genre:'pop',seed:1,ref:'kr'});if(!p.tracks.melody.some(m=>[5,11].includes((((m.p-p.keyRef-(p.secs[m.sec].shift||0))%12)+12)%12)))bad++;
 for(const [t,g] of [['사극 전투','sagukwar'],['조용한 사극','saguklyric'],['국악 승리','sagukwin'],['비장한 사극','sagukepic'],['사물놀이','samultae'],['사물놀이 타악만','samulperc'],['별달거리','samul'],['사물놀이 승리','samulwin'],['사물놀이 합주','samulmix']])if(SS.parsePrompt(t).genre!==g)bad++;
 const o=SS.parsePrompt('가야금과 태평소 듀엣');if(o.lead!=='gayageum'||o.duetWith!=='taepyeongso')bad++;
 if(bad)throw 'saguk '+bad;console.log('사극 카테고리 검사 통과',n,'곡')}
// v1.36 사물놀이: 사물 킷(50), 구간마다 장단, 타악만은 선율 없음, 장단은 한 곡에 4가지 이상(긴 곡), 사물 구간·4마디 끝은 선율이 비고, 3분박 구간 선율은 8분 자리·굿거리는 4분 자리에만
{let bad=[],n=0;const seen=new Set();for(const genre of Object.keys(SS.GENRES).filter(g=>SS.GENRES[g].group==='samul'))for(const length of [undefined,'short','full'])for(let seed=1;seed<=40;seed++){const s=SS.generate({genre,seed,ev:3,length,ref:'mit'}),M=s.tracks.melody;n++;s.secs.forEach(x=>seen.add(x.label));
  if(SS.programsOf(s).drumKit!==50)bad.push('kit');if((genre==='samulperc')!==!M.length)bad.push('melody '+genre+seed);if(length==='full'&&new Set(s.secs.map(x=>x.jang)).size<4)bad.push('jangdan '+seed);
  if(s.tracks.drums.length/(s.bars*240/s.tempo)<14)bad.push('thin '+genre+seed);for(const x of s.secs)for(let k=0;k<x.n;k++)if(!s.tracks.drums.some(d=>d.t>=(x.b0+k)*16-.1&&d.t<(x.b0+k+1)*16)&&x.jang!=='maejeum')bad.push('empty bar');
  for(const m of M.slice(0,-1)){const x=s.secs.find(q=>m.t>=q.b0*16&&m.t<(q.b0+q.n)*16),k=(m.t/16|0)-x.b0;if(x.role==='inst')bad.push('inst');if(x.n>=8&&k%4===3&&x.jang!=='byeol')bad.push('answer '+genre+seed);if(x.jang==='jajin'&&m.t%2||x.jang==='gutgeori'&&m.t%4)bad.push('grid')}
  if(genre==='samultae'&&(s.tracks.keys.length||s.tracks.bass.length))bad.push('bare');SS.toMidi(s);SS.toMusicXml(s)}
 for(const j of ['chilchae','semachi','eotmori','gutgeori','jjaksoe'])if(!SS.generate({genre:'samultae',seed:3,ev:3,jang:j}).secs.some(x=>x.jang===j))bad.push('ask '+j);
 if(bad.length)throw 'samul '+bad.length+' '+[...new Set(bad)].slice(0,6);console.log('사물놀이 검사 통과',n,'곡 · 장단',[...seen].join('·'))}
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
