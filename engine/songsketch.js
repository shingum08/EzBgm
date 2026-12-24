/* ═══════════ SongSketch 엔진 v0.1 — 대중가요·뉴에이지 곡 스케치 (DOM 없음 · 시드 재현) ═══════════
   Suno/YuE2식 "악보 먼저" 접근을 규칙+실측 통계로 구현한다.
   ① 프롬프트 → 곡 계획(장르·조·템포·형식)   ② 섹션별 코드 진행(POP909 실측 진행·전이)
   ③ 후렴 훅부터 멜로디 작곡(실측 마디 리듬 어휘·음도·음정 분포, 4마디 대구, 같은 섹션 반복 59%)
   ④ 편곡(장르·에너지별 반주 패턴)   ⑤ 이벤트 → 재생·MIDI·MusicXML
   통계: POP_STATS.corpora = { kr 한국, jp 일본, cn 중국 } — 같은 스키마의 분포만(원곡 음표열 없음).
   참고 비중(기본 한국 0.6 > 일본 0.3 > 중국 0.1)으로 섞는다. 어떤 통계가 없는 자료는 그 항목에서 빠지고
   나머지 비중을 다시 맞춘다(한국 자료는 코드·섹션 순서뿐이라 멜로디 통계는 일본 0.75 · 중국 0.25).
   시간 단위: 16분음표(마디 = 16), 4/4. 음높이: MIDI. */
'use strict';
const SongSketch = (() => {
  const RAW = () => (typeof POP_STATS !== 'undefined' ? POP_STATS : globalThis.POP_STATS);
  /* 사용자 샘플 카테고리 통계(tools/analyze_samples.py 산출물). 없으면 빈 묶음 */
  const STY = () => ((typeof STYLE_STATS !== 'undefined' ? STYLE_STATS : globalThis.STYLE_STATS) || { styles: {} }).styles || {};

  /* ── 참고 자료 비중 ── */
  const REFS = {
    kr: { name: '한국 중심', w: { kr: 0.6, jp: 0.3, cn: 0.1, pd: 0.1 } },
    jp: { name: '일본 중심', w: { kr: 0.2, jp: 0.6, cn: 0.2, pd: 0.1 } },
    cn: { name: '중국 중심', w: { kr: 0.1, jp: 0.2, cn: 0.7, pd: 0.1 } },
    mit: { name: '상업용 (중국 MIT + 퍼블릭 도메인)', w: { cn: 0.8, pd: 0.2 } }
  };
  /* 분포(합으로 정규화해 섞는) 항목. 나머지 수치는 가중 평균, [항목…, 빈도] 목록은 정규화 빈도를 합친다 */
  const DIST = new Set(['phrase_bars', 'interval', 'degree_strong', 'degree_weak', 'phrase_final_degree', 'phrase_first_onset16', 'chord_dur16', 'loop_len', 'intro', 'outro', 'inst', 'verse', 'pre', 'chorus', 'post', 'bridge', 'role']);
  const isWList = v => Array.isArray(v) && v.length > 0 && Array.isArray(v[0]) && typeof v[0][v[0].length - 1] === 'number';
  function mix(vals, ws, key, parent) {
    const pairs = vals.map((v, i) => [v, ws[i]]).filter(([v, w]) => v !== undefined && v !== null && w > 0);
    if (!pairs.length) return undefined;
    const W = pairs.reduce((a, [, w]) => a + w, 0);
    const v0 = pairs[0][0];
    if (typeof v0 === 'number') return pairs.reduce((a, [v, w]) => a + (typeof v === 'number' ? v : 0) * w, 0) / W;
    if (typeof v0 === 'string') return v0;
    if (isWList(v0)) {
      const acc = new Map();
      for (const [v, w] of pairs) {
        if (!isWList(v)) continue;
        const tot = v.reduce((a, e) => a + e[e.length - 1], 0) || 1;
        for (const e of v) { const k = JSON.stringify(e.slice(0, -1)); const o = acc.get(k); const add = w / W * e[e.length - 1] / tot; if (o) o[1] += add; else acc.set(k, [e.slice(0, -1), add]); }
      }
      return [...acc.values()].sort((a, b) => b[1] - a[1]).map(([it, n]) => [...it, n]);
    }
    if (Array.isArray(v0)) return v0.map((_, i) => pairs.reduce((a, [v, w]) => a + (v[i] || 0) * w, 0) / W);
    if (typeof v0 === 'object') {
      const keys = new Set(pairs.flatMap(([v]) => Object.keys(v)));
      const out = {};
      if (DIST.has(key)) {   /* 역할 이름(verse 등) 키는 section_bars 아래에서만 객체다(진행·루프는 목록) */
        const norm = pairs.map(([v, w]) => { const t = Object.values(v).reduce((a, b) => a + b, 0) || 1; return [v, w / W / t]; });
        for (const k of keys) out[k] = norm.reduce((a, [v, f]) => a + (v[k] || 0) * f, 0);
        return out;
      }
      for (const k of keys) { const m = mix(pairs.map(([v]) => v[k]), pairs.map(([, w]) => w), k, key); if (m !== undefined) out[k] = m; }
      return out;
    }
    return v0;
  }
  const blendCache = new Map();
  function refWeights(ref) { return typeof ref === 'object' && ref ? ref : (REFS[ref] || REFS.kr).w; }
  function stats(ref) {
    const w = refWeights(ref), key = JSON.stringify(w);
    if (blendCache.has(key)) return blendCache.get(key);
    const C = Object.assign({}, RAW().corpora);
    for (const [id, St] of Object.entries(STY())) C['style:' + id] = St;   /* 샘플 카테고리 통계도 같은 스키마로 섞는다 */
    const names = Object.keys(C);
    const b = mix(names.map(n => C[n]), names.map(n => w[n] || 0), 'root', null);
    /* 화성 출처: 박자 없는 섹션 루프(한국·일본 코드표) 대 실측 진행(일본 RWC·중국). 일본은 두 갈래를 반씩 */
    const styW = Object.keys(w).filter(k => k.startsWith('style:')).reduce((a, k) => a + w[k], 0);   /* 샘플 통계는 박자 있는 실측 진행 */
    const loopW = (w.kr || 0) + 0.5 * (w.jp || 0), progW = 0.5 * (w.jp || 0) + (w.cn || 0) + styW;
    b.loopShare = loopW + progW > 0 ? loopW / (loopW + progW) : 0;
    b.weights = w;
    b.sources = names.filter(n => (w[n] || 0) > 0).map(n => ({ id: n, w: w[n], source: C[n].source, license: C[n].license }));
    /* 반복 정도: 일본·중국 실측의 가중 평균(같은 섹션 그대로 마디, 4마디 뒤 리듬 반복) — 중국 기준값으로 생성 확률을 비례 조정 */
    b.cnRepeat = C.cn.repeat;
    blendCache.set(key, b);
    return b;
  }
  let CUR = null;
  const S = () => CUR || stats('kr');

  /* ── 난수 ── */
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const pickW = (r, items) => { let s = 0; for (const it of items) s += Math.max(0, it[1]); if (!(s > 0)) return items.length ? items[0][0] : null; let x = r() * s; for (const it of items) { x -= Math.max(0, it[1]); if (x <= 0) return it[0]; } return items[items.length - 1][0]; };
  const mod12 = x => ((x % 12) + 12) % 12;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  /* ── 장르 ── */
  /* ── 악기 목록: [GM 프로그램, 샘플 묶음 이름, 대체 신스] — 카테고리는 이 이름으로 트랙 악기를 고른다 ── */
  const INST = {
    piano: [0, 'piano', 'piano'], epiano: [4, 'epiano', 'epiano'], celesta: [8, 'celesta', 'bell'], glock: [9, 'glock', 'bell'], vibes: [11, 'vibes', 'bell'],
    marimba: [12, 'marimba', 'pluck'], bell: [14, 'celesta', 'bell'], nylon: [24, 'nylon', 'pluck'], steel: [25, 'steelgtr', 'pluck'], cleangtr: [27, 'cleangtr', 'pluck'],
    odgtr: [29, 'odgtr', 'saw'], fbass: [33, 'ebass', 'bass'], pbass: [34, 'pickbass', 'bass'], sbass: [38, 'synthbass', 'bass'], violin: [40, 'violin', 'flute'],
    viola: [41, 'viola', 'strings'], cello: [42, 'cello', 'strings'], cbass: [43, 'contrabass', 'bass'], spic: [44, 'spic', 'strings'], trombone: [57, 'trombone', 'saw'],
    pizz: [45, 'pizz', 'pluck'], harp: [46, 'harp', 'pluck'], timpani: [47, 'timpani', 'bass'], strings: [48, 'strings', 'strings'], choir: [52, 'choir', 'pad'],
    trumpet: [56, 'trumpet', 'saw'], tuba: [58, 'tuba', 'bass'], horn: [60, 'horn', 'flute'], brass: [61, 'brass', 'saw'], sax: [65, 'alto', 'square'],
    bassoon: [70, 'bassoon', 'square'], clarinet: [71, 'clarinet', 'flute'], flute: [73, 'flute', 'flute'], whistle: [78, 'whistle', 'flute'],
    square: [80, 'squarelead', 'square'], saw: [81, 'sawlead', 'saw'], warmpad: [89, 'warmpad', 'pad'],
    /* 국악기(v1.34, 국립국악원 단음 음원 — sounds/gugak.sf3). GM의 비슷한 악기 자리에 둔다 */
    gayageum: [107, 'nylon', 'pluck'], taepyeongso: [111, 'alto', 'square'], ajaeng: [110, 'cello', 'strings'], saenghwang: [20, 'clarinet', 'square'], yanggeum: [15, 'harp', 'pluck'], piri: [68, 'clarinet', 'square']
  };
  /* 카테고리 묶음(앱의 고르기 화면) */
  const GROUPS = { pop: '대중가요', game: '게임', media: '영상·미디어', mood: '무드·힐링', saguk: '국악·사극', samul: '사물놀이' };
  const GENRES = {
    ballad:  { group: 'pop', ex: '비 오는 밤에 듣는 애절한 발라드, 마지막 후렴에서 전조', name: '발라드', tempo: [62, 78], minor: 0.55, harm: 'asis', rhyT: 'slow', drums: 'ballad', bass: 'ballad', comp: 'arp', pad: 'strings', lead: 'piano', keyChange: 0.5, sparse: 0.05, center: 67 },
    pop:     { group: 'pop', ex: '산뜻하고 밝은 미디엄 팝, 풀버전', name: '미디엄 팝', tempo: [90, 112], minor: 0.35, harm: 'asis', rhyT: 'mid', drums: 'pop', bass: 'pop', comp: 'piano8', pad: 'pad', lead: 'pluck', keyChange: 0.25, sparse: 0, center: 69 },
    citypop: { group: 'pop', ex: '여름밤 드라이브 시티팝, 그루비하게', name: '시티팝', tempo: [98, 116], minor: 0.4, harm: 'jazzy', rhyT: 'mid', drums: 'citypop', bass: 'funk', comp: 'epStab', pad: null, lead: 'square', keyChange: 0.2, sparse: 0, center: 70 },
    dance:   { group: 'pop', ex: '신나는 댄스 팝, 운동할 때', name: '댄스 팝 · 운동', tempo: [118, 128], minor: 0.6, harm: 'loop', rhyT: 'fast', drums: 'dance', bass: 'offbeat', comp: 'saw', pad: 'saw', lead: 'saw', keyChange: 0.15, sparse: 0, center: 70 },
    newage:  { group: 'mood', ex: '잔잔한 뉴에이지 피아노, 새벽 감성', name: '뉴에이지 피아노', tempo: [66, 84], minor: 0.45, harm: 'airy', rhyT: 'slow', drums: null, bass: null, comp: 'lhArp', pad: null, lead: 'piano', keyChange: 0.1, sparse: 0.2, center: 72, counter: 'piano' },
    rock:    { group: 'pop', ex: '몽환적인 미디엄 록, 후렴에서 터지는 기타, 풀버전', name: '미디엄 록', tempo: [92, 128], minor: 0.4, harm: 'rock', rhyT: 'mid', drums: 'rock', bass: 'rock', comp: 'gtr', pad: 'odgtr', lead: 'egtr', keyChange: 0.35, sparse: 0, center: 69 },
    rpg:     { group: 'game', ex: '아련하고 밝은 판타지 게임 OST, 마을 테마, 풀버전', name: '게임 · 마을·감성', tempo: [84, 116], minor: 0.45, harm: 'emo', rhyT: 'mid', drums: 'ost', bass: 'pop', comp: 'arp', pad: 'strings', lead: 'flute', keyChange: 0.55, sparse: 0, center: 70, introDrums: true },
    /* ── v1.8 콘텐츠 카테고리(규칙): 형식·코드·멜로디 통계는 참고 자료 + (있으면) 카테고리 샘플 통계, 편곡·악기·템포는 규칙 ── */
    battle:   { group: 'game', ex: '긴박한 게임 전투 BGM, 루프', name: '게임 · 전투', tempo: [140, 168], minor: 0.85, harm: 'dark', rhyT: 'fast', drums: 'battle', bass: 'octave', comp: 'ostinato', pad: 'brassHit', lead: 'piano', drive: { npb: 5.4, share: 0.6 }, inst: { melody: 'piano', keys: 'strings', pad: 'brass', bass: 'fbass' }, keyChange: 0.2, sparse: 0, center: 72, form: 'loop', reverb: .16 },
    boss:     { group: 'game', ex: '웅장하고 어두운 보스전 BGM', name: '게임 · 보스전', tempo: [150, 176], minor: 1, harm: 'dark', rhyT: 'fast', drums: 'epic', bass: 'octave', comp: 'ostinato', pad: 'choirPad', lead: 'brass', drive: { npb: 4.6, share: 0.45 }, inst: { melody: 'brass', keys: 'strings', pad: 'choir', bass: 'fbass' }, keyChange: 0.1, sparse: 0, center: 66, form: 'loop', reverb: .24 },
    dungeon:  { group: 'game', ex: '어둡고 신비로운 던전 BGM', name: '게임 · 던전·미스터리', tempo: [68, 88], minor: 1, harm: 'dark', rhyT: 'slow', drums: 'pulse', bass: 'drone', comp: 'pizz', pad: 'slowPad', lead: 'celesta', inst: { melody: 'celesta', keys: 'pizz', pad: 'strings', bass: 'strings' }, keyChange: 0, sparse: 0.35, center: 72, form: 'loop', reverb: .45 },
    casual:   { group: 'game', ex: '귀엽고 통통 튀는 퍼즐 게임 BGM', name: '게임 · 퍼즐·캐주얼', tempo: [112, 132], minor: 0.15, harm: 'asis', rhyT: 'mid', drums: 'light', bass: 'staccato', comp: 'mallet', pad: null, lead: 'glock', inst: { melody: 'glock', keys: 'marimba', bass: 'pizz' }, keyChange: 0.1, sparse: 0, center: 78, form: 'loop', reverb: .16 },
    chiptune: { group: 'game', ex: '8비트 칩튠 레트로 게임 BGM', name: '게임 · 칩튠 레트로', tempo: [132, 160], minor: 0.35, harm: 'rock', rhyT: 'fast', drums: 'pop', bass: 'octave', comp: 'chip', pad: null, lead: 'square', inst: { melody: 'square', keys: 'square', bass: 'sbass' }, keyChange: 0.3, sparse: 0, center: 74, form: 'loop', reverb: .06 },
    menu:     { group: 'game', ex: '편안한 게임 메뉴·로비 BGM', name: '게임 · 메뉴·로비', tempo: [88, 104], minor: 0.3, harm: 'jazzy', rhyT: 'mid', drums: 'lofi', bass: 'sub', comp: 'lofi', pad: 'warm', lead: 'vibes', inst: { melody: 'vibes', keys: 'epiano', pad: 'warmpad', bass: 'fbass' }, keyChange: 0, sparse: 0.15, center: 72, form: 'loop', swing: 0.4, reverb: .3 },
    fanfare:  { group: 'game', ex: '스테이지 클리어 승리 팡파르', name: '게임 · 승리 팡파르', tempo: [108, 132], minor: 0, harm: 'fanfare', rhyT: 'mid', drums: 'march', bass: 'staccato', comp: 'brassStab', pad: 'strings', lead: 'trumpet', inst: { melody: 'trumpet', keys: 'brass', pad: 'strings', bass: 'tuba' }, keyChange: 0, sparse: 0, center: 72, form: 'jingle', reverb: .22 },
    gameover: { group: 'game', ex: '쓸쓸한 게임오버 짧은 음악', name: '게임 · 게임오버', tempo: [60, 76], minor: 1, harm: 'dark', rhyT: 'slow', drums: null, bass: 'sub', comp: 'arp', pad: 'strings', lead: 'clarinet', inst: { melody: 'clarinet', keys: 'piano', pad: 'strings', bass: 'strings' }, keyChange: 0, sparse: 0.1, center: 68, form: 'jingle', reverb: .4 },
    vlog:     { group: 'media', ex: '산뜻한 브이로그 어쿠스틱, 휘파람 멜로디', name: '브이로그 · 어쿠스틱', tempo: [96, 116], minor: 0.1, harm: 'asis', rhyT: 'mid', drums: 'light', bass: 'pop', comp: 'strum', pad: null, lead: 'whistle', inst: { melody: 'whistle', keys: 'steel', bass: 'fbass', counter: 'glock' }, counter: 'glock', keyChange: 0.1, sparse: 0, center: 74, reverb: .16 },
    lofi:     { group: 'media', ex: '공부할 때 듣는 로파이, 비 오는 카페', name: '로파이 · 공부', tempo: [72, 88], minor: 0.5, harm: 'jazzy', rhyT: 'slow', drums: 'boombap', bass: 'sub', comp: 'lofi', pad: 'warm', lead: 'piano', inst: { melody: 'piano', keys: 'epiano', pad: 'warmpad', bass: 'fbass' }, keyChange: 0, sparse: 0.3, center: 72, form: 'loop', swing: 0.5, reverb: .28 },
    /* v1.18 행사 · 웅장한 환희(규칙): 연말 시상식·기업 행사 오프닝의 인스파이어링 오케스트라 — 현악 스피카토 오스티나토 위에 호른 선율,
       후렴에서 큰북·팀파니·심벌즈, 후렴 끝 ♭VI–♭VII–I, 마지막 후렴 전조. 소리는 VSCO 2 CE·VCSL(CC0) 오케스트라 사운드폰트.
       맨 아래(베이스)는 일렉 베이스(v1.18.2, 사용자: 콘트라베이스·첼로로는 저음이 덮이지 않는다) — 1박 근음, 에너지 높으면 8분 리듬 */
    anthem:   { group: 'media', ex: '연말 시상식 오프닝처럼 웅장하고 환희에 찬 오케스트라', name: '행사 · 웅장한 환희', tempo: [100, 124], minor: 0.08, harm: 'anthem', rhyT: 'mid', drums: 'anthem', bass: 'ballad', bassOct: -12, comp: 'ostinato', pad: 'strings', lead: 'horn', counter: 'violin', inst: { melody: 'horn', keys: 'spic', pad: 'strings', bass: 'fbass', counter: 'violin' }, keyChange: 0.75, sparse: 0.02, center: 67, reverb: .45 },
    cinematic:{ group: 'media', ex: '웅장한 시네마틱 에픽 트레일러', name: '시네마틱 · 에픽', tempo: [76, 96], minor: 0.8, harm: 'dark', rhyT: 'slow', drums: 'epic', bass: 'sub', comp: 'ostinato', pad: 'choirPad', lead: 'horn', inst: { melody: 'horn', keys: 'strings', pad: 'choir', bass: 'strings' }, keyChange: 0.2, sparse: 0.05, center: 66, reverb: .4 },
    docu:     { group: 'media', ex: '다큐멘터리 잔잔한 피아노와 현악', name: '다큐 · 잔잔', tempo: [64, 80], minor: 0.4, harm: 'airy', rhyT: 'slow', drums: null, bass: null, comp: 'lhArp', pad: 'slowPad', lead: 'piano', inst: { melody: 'piano', keys: 'piano', pad: 'strings', counter: 'piano' }, counter: 'piano', keyChange: 0.05, sparse: 0.2, center: 72, reverb: .38 },
    corporate:{ group: 'media', ex: '희망찬 기업 광고 인스피레이셔널', name: '광고 · 인스피레이셔널', tempo: [100, 120], minor: 0.05, harm: 'asis', rhyT: 'mid', drums: 'light', bass: 'pop', comp: 'piano8', pad: 'strings', lead: 'piano', inst: { melody: 'piano', keys: 'piano', pad: 'strings', bass: 'fbass', counter: 'steel' }, counter: 'steel', keyChange: 0.15, sparse: 0, center: 74, reverb: .22 },
    comedy:   { group: 'media', ex: '엉뚱하고 코믹한 예능 BGM', name: '예능 · 코믹', tempo: [112, 132], minor: 0.2, harm: 'asis', rhyT: 'mid', drums: 'light', bass: 'staccato', comp: 'pizz', pad: null, lead: 'clarinet', inst: { melody: 'clarinet', keys: 'pizz', bass: 'tuba', counter: 'bassoon' }, counter: 'bassoon', keyChange: 0.1, sparse: 0, center: 70, form: 'loop', reverb: .14 },
    tech:     { group: 'media', ex: '깔끔한 테크 리뷰 일렉트로닉', name: '테크 · 일렉트로닉', tempo: [114, 126], minor: 0.4, harm: 'loop', rhyT: 'mid', drums: 'dance', bass: 'offbeat', comp: 'chip', pad: 'saw', lead: 'saw', inst: { melody: 'saw', keys: 'square', pad: 'warmpad', bass: 'sbass' }, keyChange: 0, sparse: 0.1, center: 72, form: 'loop', reverb: .2 },
    tropical: { group: 'media', ex: '여행 영상에 어울리는 트로피컬 하우스', name: '여행 · 트로피컬', tempo: [100, 112], minor: 0.3, harm: 'loop', rhyT: 'mid', drums: 'tropical', bass: 'offbeat', comp: 'offbeat', pad: 'warm', lead: 'marimba', inst: { melody: 'marimba', keys: 'epiano', pad: 'warmpad', bass: 'sbass' }, keyChange: 0, sparse: 0, center: 74, reverb: .2 },
    horror:   { group: 'media', ex: '긴장감 도는 공포 서스펜스', name: '공포 · 서스펜스', tempo: [60, 76], minor: 1, harm: 'dark', rhyT: 'slow', drums: 'heartbeat', bass: 'drone', comp: 'pad', pad: 'choirPad', lead: 'celesta', inst: { melody: 'celesta', keys: 'strings', pad: 'choir', bass: 'strings' }, keyChange: 0, sparse: 0.5, center: 76, reverb: .55 },
    emotional:{ group: 'mood', ex: '눈물 나는 감동 피아노와 현악', name: '감동 · 추모', tempo: [60, 74], minor: 0.45, harm: 'emo', rhyT: 'slow', drums: null, bass: null, comp: 'lhArp', pad: 'slowPad', lead: 'piano', inst: { melody: 'piano', keys: 'piano', pad: 'strings', counter: 'violin' }, counter: 'violin', keyChange: 0.3, sparse: 0.15, center: 72, reverb: .4 },
    hiphop:   { group: 'media', ex: '그루비한 붐뱁 힙합 비트', name: '힙합 · 붐뱁', tempo: [84, 96], minor: 0.7, harm: 'jazzy', rhyT: 'mid', drums: 'boombap', bass: 'sub', comp: 'lofi', pad: null, lead: 'piano', inst: { melody: 'piano', keys: 'epiano', bass: 'sbass' }, keyChange: 0, sparse: 0.25, center: 70, form: 'loop', swing: 0.35, reverb: .18 },
    ambient: { group: 'mood', ex: '몽환적인 앰비언트, 명상할 때', name: '앰비언트', tempo: [58, 70], minor: 0.4, harm: 'drone', rhyT: 'slow', drums: null, bass: 'drone', comp: 'pad', pad: 'pad', lead: 'bell', keyChange: 0, sparse: 0.4, center: 74, counter: 'vibes' },
    /* 국악·사극(v1.34, 규칙 — GRAMMAR §29): 5음 음계(penta) 멜로디, 장단(jang), 국악기 + 오케스트라. keys = 멜로디 악기 음역에 맞는 조(나란한 장조 으뜸음) */
    sagukwar: { group: 'saguk', ex: '사극 전투 장면, 태평소와 장구', name: '사극 · 전투', tempo: [126, 148], minor: 1, harm: 'dark', rhyT: 'mid', drums: 'jangdan', jang: ['hwimori', 'hwimori', 'jajin'], penta: true, keys: [3, 1, 5], bass: 'jang', comp: 'guk', pad: 'strings', lead: 'taepyeongso', counter: 'ajaeng', inst: { melody: 'taepyeongso', keys: 'spic', pad: 'strings', bass: 'fbass', counter: 'ajaeng' }, keyChange: 0, sparse: 0, center: 74, reverb: .3 },
    sagukepic: { group: 'saguk', ex: '비장한 대하사극 테마, 아쟁과 큰북', name: '사극 · 비장', tempo: [70, 88], minor: 1, harm: 'dark', rhyT: 'slow', drums: 'jangdan', jang: ['jinyang'], penta: true, keys: [0, 10, 2, 5], bass: 'sub', comp: 'guk', pad: 'strings', lead: 'ajaeng', counter: 'horn', inst: { melody: 'ajaeng', keys: 'spic', pad: 'strings', bass: 'strings', counter: 'horn' }, keyChange: 0, sparse: 0.05, center: 61, reverb: .42 },
    saguklyric: { group: 'saguk', ex: '잔잔한 사극 서정 테마, 가야금', name: '사극 · 서정', tempo: [66, 84], minor: 0.7, harm: 'emo', rhyT: 'slow', drums: 'jangdan', jang: ['gutgeori'], penta: true, keys: [0, 5, 7, 10], bass: 'jang', comp: 'guk', pad: 'slowPad', lead: 'gayageum', counter: 'ajaeng', inst: { melody: 'gayageum', keys: 'harp', pad: 'strings', bass: 'cello', counter: 'ajaeng' }, keyChange: 0, sparse: 0.08, center: 65, reverb: .4 },
    sagukwin: { group: 'saguk', ex: '사극 승리 장면, 태평소와 꽹과리', name: '사극 · 승리', tempo: [124, 144], minor: 0, harm: 'fanfare', rhyT: 'mid', drums: 'jangdan', jang: ['hwimori', 'jajin'], penta: true, keys: [3, 1, 5], bass: 'jang', comp: 'brassStab', pad: 'strings', lead: 'taepyeongso', counter: 'gayageum', inst: { melody: 'taepyeongso', keys: 'brass', pad: 'strings', bass: 'tuba', counter: 'gayageum' }, keyChange: 0, sparse: 0, center: 74, form: 'jingle', reverb: .28 },
    /* 사물놀이(v1.36, 규칙 — GRAMMAR §30): 꽹과리 둘·장구 둘·북·징이 주인공. 구간마다 장단이 바뀌는 '판'(PANS), 선율 악기는 곁들인다 */
    samulperc: { group: 'samul', minor: 1, harm: 'dark', rhyT: 'mid', drums: 'samul', penta: true, keys: [3, 1, 5], lead: 'taepyeongso', keyChange: 0, sparse: 0, center: 74, ex: '사물놀이 타악만, 꽹과리와 장구', name: '사물놀이 · 타악만', tempo: [124, 138], pan: 'perc', percOnly: true, bass: 'jang', comp: 'guk', pad: 'strings', inst: { melody: 'taepyeongso', keys: 'gayageum', pad: 'strings', bass: 'fbass' }, reverb: .24 },
    samultae: { group: 'samul', minor: 1, harm: 'dark', rhyT: 'mid', drums: 'samul', penta: true, keys: [3, 1, 5], lead: 'taepyeongso', keyChange: 0, sparse: 0, center: 74, ex: '태평소와 사물놀이', name: '사물놀이 · 태평소', tempo: [122, 136], pan: 'mel', bare: true, bass: 'jang', comp: 'guk', pad: 'strings', inst: { melody: 'taepyeongso', keys: 'gayageum', pad: 'strings', bass: 'fbass' }, reverb: .26 },
    samulmix: { group: 'samul', minor: 1, harm: 'dark', rhyT: 'mid', drums: 'samul', penta: true, keys: [3, 1, 5], lead: 'taepyeongso', keyChange: 0, sparse: 0, center: 74, ex: '사물놀이와 국악 합주', name: '사물놀이 · 국악 합주', tempo: [120, 134], pan: 'mel', bass: 'jang', comp: 'guk', pad: 'strings', counter: 'ajaeng', inst: { melody: 'taepyeongso', keys: 'gayageum', pad: 'strings', bass: 'fbass', counter: 'ajaeng' }, reverb: .28 },
    samul:    { group: 'samul', ex: '사물놀이 별달거리, 신나는 휘모리', name: '사물놀이 · 별달거리', tempo: [122, 138], minor: 1, harm: 'dark', rhyT: 'mid', drums: 'jangdan', jang: ['byeol'], pan: 'byeol', panEv: 3, penta: true, keys: [3, 1, 5], bass: 'jang', comp: 'guk', pad: 'strings', lead: 'taepyeongso', counter: 'ajaeng', inst: { melody: 'taepyeongso', keys: 'gayageum', pad: 'strings', bass: 'fbass', counter: 'ajaeng' }, keyChange: 0, sparse: 0, center: 74, reverb: .26 },
    samulwin: { group: 'samul', minor: 0, harm: 'fanfare', rhyT: 'mid', drums: 'samul', penta: true, keys: [3, 1, 5], lead: 'taepyeongso', keyChange: 0, sparse: 0, center: 74, ex: '사물놀이 승리 잔치', name: '사물놀이 · 승리', tempo: [132, 142], pan: 'win', panShort: true, bass: 'jang', comp: 'brassStab', pad: 'strings', counter: 'gayageum', inst: { melody: 'taepyeongso', keys: 'brass', pad: 'strings', bass: 'fbass', counter: 'gayageum' }, reverb: .26 }
  };
  const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const NOTE_NAMES_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
  const ROLE_LABEL = { intro: '인트로', verse: '벌스', pre: '프리코러스', chorus: '후렴', post: '포스트코러스', bridge: '브리지', inst: '간주', outro: '아웃트로' };
  const ROLE_R = role => role === 'chorus' || role === 'post' ? 'B' : role === 'verse' ? 'A' : 'C';   /* 리듬·밀도 통계 묶음 */
  const MELODIC = new Set(['verse', 'pre', 'chorus', 'post', 'bridge']);

  /* ── 멜로디 악기: 장르 기본값을 문장·옵션으로 바꿀 수 있다 ── */
  const LEADS = {   /* 앱 '멜로디 악기' 목록 순서 — 피아노·EP·플루트가 먼저 */
    piano: { name: '피아노', gm: 0, alias: ['피아노', 'piano'], weak: true },
    epiano: { name: '일렉 피아노(EP)', gm: 4, alias: ['일렉피아노', '일렉 피아노', '일렉트릭 피아노', 'electric piano', '로즈', 'rhodes', '워리처', 'wurli', /(^|[^a-z])e\.?p(?![a-z])/] },
    flute: { name: '플루트', gm: 73, alias: ['플루트', '플룻', 'flute'] },
    celesta: { name: '첼레스타·오르골', gm: 8, alias: ['첼레스타', 'celesta', '오르골', 'music box', '뮤직박스'] },
    vibes: { name: '비브라폰', gm: 11, alias: ['비브라폰', 'vibraphone', 'vibes'] },
    bell: { name: '벨', gm: 14, alias: ['종소리', 'bell', '벨'], weakAlias: ['벨'] },
    guitar: { name: '나일론 기타', gm: 24, alias: ['통기타', '어쿠스틱 기타', '나일론 기타', 'guitar', '기타'], weakAlias: ['기타'] },
    sax: { name: '알토 색소폰', gm: 65, alias: ['색소폰', 'saxophone', 'sax', '색소'] },
    violin: { name: '바이올린', gm: 40, alias: ['바이올린', 'violin'] },
    egtr: { name: '일렉 기타', gm: 29, alias: ['일렉 기타', '일렉기타', 'electric guitar', '기타 솔로', '리드 기타', '디스토션'] },
    square: { name: '스퀘어 리드(칩튠)', gm: 80, alias: ['스퀘어', 'square', '칩튠', 'chiptune', '8비트', '8bit'] },
    saw: { name: '신스 리드', gm: 81, alias: ['신스 리드', '신스리드', 'synth lead', '신디 리드', '신스 멜로디'] },
    gayageum: { name: '가야금', gm: 107, alias: ['가야금', '가얏고', 'gayageum'] },
    taepyeongso: { name: '태평소', gm: 111, alias: ['태평소', '날라리', 'taepyeongso'] },
    piri: { name: '대피리', gm: 68, alias: ['대피리', '피리', 'piri'], weakAlias: ['피리', 'piri'] },
    ajaeng: { name: '아쟁', gm: 110, alias: ['아쟁', 'ajaeng'] },
    saenghwang: { name: '생황', gm: 20, alias: ['생황', 'saenghwang'] },
    yanggeum: { name: '양금', gm: 15, alias: ['양금', 'yanggeum'] }
  };
  /* 문장에서 멜로디 악기 찾기: ① "악기 + 멜로디·리드·솔로·선율"이 붙어 있으면 그 악기 ② 아니면 뜻이 분명한 악기 이름(피아노·'기타'·'벨'처럼 다른 뜻·반주로도 쓰이는 말은 ①에서만) */
  function findLead(t) {
    const src = a => (a instanceof RegExp ? a.source : a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    let best = null;
    for (const [id, L] of Object.entries(LEADS)) for (const a of L.alias) {
      const re = new RegExp('(' + src(a) + ')\\s*(멜로디|리드|솔로|선율|주선율|lead|melody|solo)|(멜로디|리드|선율)\\s*(는|은|:|=)?\\s*(' + src(a) + ')');
      const m = t.match(re);
      if (m && (!best || best.strong < 2 || m.index < best.at)) best = { id, at: m.index, strong: 2 };
    }
    if (best) return best.id;
    for (const [id, L] of Object.entries(LEADS)) {
      if (L.weak) continue;
      for (const a of L.alias) {
        if ((L.weakAlias || []).includes(a)) continue;
        const m = a instanceof RegExp ? t.match(a) : (t.includes(a) ? { index: t.indexOf(a) } : null);
        if (m && (!best || m.index < best.at)) best = { id, at: m.index };
      }
    }
    return best ? best.id : null;
  }

  /* ── 프롬프트 해석 (Suno식 자유 문장 → 스타일 태그) ── */
  function parsePrompt(text, base) {
    const t = (text || '').toLowerCase(), o = Object.assign({}, base || {});
    const has = (...ws) => ws.some(w => t.includes(w));
    /* 2000년대 온라인게임·RPG BGM 감성(아련·밝음·몽롱): 피아노 분산화음 + 현악 + 바이올린, 인트로부터 드럼 */
    /* 카테고리 고르기: ① 장르·카테고리 이름(가장 먼저 나온 것, 같은 자리면 긴 말) ② 없으면 분위기·용도 말(가장 먼저 나온 것)
       ③ 둘 다 없고 '몽환·몽롱'만 있으면 앰비언트. '몽환·몽롱·드리미'는 어디에든 얹는 분위기 꾸밈(dreamy) */
    if (has('몽환', '몽롱', 'dreamy', '드리미', '슈게이즈', 'shoegaze', '아득')) o.dreamy = true;
    const firstHit = table => { let best = null;
      for (const [id, ws] of table) for (const w of ws) { const m = w instanceof RegExp ? t.match(w) : (t.includes(w) ? { index: t.indexOf(w), 0: w } : null);
        if (m && (!best || m.index < best.at || (m.index === best.at && m[0].length > best.len))) best = { id, at: m.index, len: m[0].length }; }
      return best ? best.id : null; };
    const NAMES = [
      ...STYLE_NAMES,
      ['rock', [/(^|[^가-힣])(하드\s*|모던\s*|얼터너티브\s*|펑크\s*|소프트\s*)?(락|록)(?=$|[^가-힣]|으로|이|을|은|는|도|풍|음악|밴드|발라드|사운드)/, 'rock', '얼터너티브', '슈게이즈', 'shoegaze']],
      ['battle', ['전투', 'battle', '배틀']], ['boss', ['보스', 'boss', '최종전', '마왕']], ['dungeon', ['던전', 'dungeon', '동굴', '유적']],
      ['casual', ['퍼즐', 'puzzle', '캐주얼', 'casual', '모바일 게임']], ['chiptune', ['칩튠', 'chiptune', '8비트', '8bit', '8-bit', '패미컴', '도트 게임']],
      ['menu', ['메뉴', '로비', 'lobby', '대기실', '상점']], ['fanfare', ['팡파르', 'fanfare', '승리', '클리어', 'victory', '레벨업', '레벨 업']],
      ['gameover', ['게임오버', '게임 오버', 'game over', '패배']],
      ['rpg', ['게임 ost', '게임ost', 'rpg', '알피지', 'mmorpg', '테일즈위버', '메이플', '라그나로크', '마을 테마', '마을']],
      ['vlog', ['브이로그', 'vlog', '어쿠스틱', 'acoustic']], ['lofi', ['로파이', 'lofi', 'lo-fi']],
      ['anthem', ['환희', '시상식', '연말 행사', '기업 행사', '행사 오프닝', '피날레', 'finale', 'anthem', '앤섬', '웅장한 오케스트라', '희망찬 오케스트라', '벅찬 오케스트라', '인스파이어링 오케스트라']],
      ['cinematic', ['시네마틱', 'cinematic', '에픽', 'epic', '트레일러', 'trailer', '오케스트라', 'orchestra']], ['docu', ['다큐', 'documentary']],
      ['corporate', ['광고', '기업', 'corporate', '인스피레이셔널', 'inspirational', '프레젠테이션']], ['comedy', ['예능', '코믹', 'comic', '코미디', 'comedy']],
      ['tech', ['테크', 'tech', '언박싱', '일렉트로닉', 'electronic']], ['tropical', ['트로피컬', 'tropical']],
      ['horror', ['공포', 'horror', '호러', '서스펜스', 'suspense', '스릴러', 'thriller']], ['emotional', ['추모', '감동']],
      ['hiphop', ['힙합', 'hiphop', 'hip-hop', '붐뱁', 'boom bap']], ['ambient', ['앰비언트', 'ambient', '명상', 'meditation']],
      ['newage', ['뉴에이지', 'new age', 'newage', '피아노 솔로', 'piano solo', '이루마']], ['citypop', ['시티팝', 'city pop', 'citypop']],
      ['dance', ['댄스', 'dance', 'edm', '클럽', '케이팝', 'k-pop', 'kpop', '운동', 'workout']], ['ballad', ['발라드', 'ballad']], ['pop', ['팝', 'pop']]
    ];
    const MOODS = [
      ['rpg', ['판타지', '아련', '추억', '노스탤', 'nostalg', '향수', '게임 음악']], ['battle', ['긴박', '액션', 'action']], ['dungeon', ['미스터리', 'mystery', '신비']],
      ['casual', ['귀여운', '귀엽', '통통', '아기자기']], ['chiptune', ['레트로 게임', '고전 게임', '도트']], ['fanfare', ['보상']],
      ['vlog', ['일상', '산책', '피크닉', '휘파람']], ['lofi', ['공부', 'study', '카페', 'cafe', 'chill']], ['cinematic', ['웅장', '영화']],
      ['docu', ['자연', '풍경', '내레이션']], ['corporate', ['홍보', '성장', '도전']], ['comedy', ['엉뚱', '장난', '웃긴', '우스꽝']],
      ['tech', ['리뷰', '미래', '기술']], ['tropical', ['여행', 'travel', '바다', '해변', '휴가', '여름']], ['horror', ['긴장감', '무서운']],
      ['emotional', ['눈물', '그리움', '회상', '감사']], ['anthem', ['벅찬', '벅차', '희망찬', '연말']], ['hiphop', ['랩', '비트']], ['ballad', ['애절', '감성']], ['dance', ['신나', 'upbeat']],
      ['newage', ['잔잔']], ['citypop', ['펑키', 'funky', '레트로']], ['pop', ['밴드', 'band']]
    ];
    /* 국악·사극(v1.34): '사극·국악'이 있으면 장면 말로 나눈다 */
    const sg = has('사물놀이', '별달거리', '풍물', '농악', '판굿') ? (has('승리', '승전', '잔치', '축하') ? 'samulwin' : has('별달거리') ? 'samul' : has('타악', '리듬만', '타악기만', '사물만') ? 'samulperc' : has('합주', '가야금', '아쟁', '생황', '양금', '현악') ? 'samulmix' : 'samultae') : has('사극', '국악', '굿거리', '자진모리', '휘모리', '칠채', '세마치', '엇모리', '동살풀이', '다드래기', '짝쇠') ? (has('승리', '승전', '개선', '축하', '팡파르') ? 'sagukwin' : has('전투', '전쟁', '추격', '출정', '행군', '행진', '휘모리', '자진모리', '긴박') ? 'sagukwar' : has('비장', '웅장', '대하', '긴장', '전야', '무거운', '슬픔') ? 'sagukepic' : 'saguklyric') : null;
    if (has('휘모리')) o.jang = 'hwimori'; else if (has('자진모리')) o.jang = 'jajin'; else if (has('굿거리')) o.jang = 'gutgeori'; else if (has('칠채')) o.jang = 'chilchae'; else if (has('세마치')) o.jang = 'semachi'; else if (has('엇모리')) o.jang = 'eotmori'; else if (has('동살풀이')) o.jang = 'dongsal'; else if (has('다드래기')) o.jang = 'dadeu'; else if (has('짝쇠')) o.jang = 'jjaksoe';
    const g = sg || firstHit(NAMES) || firstHit(MOODS) || (o.dreamy ? 'ambient' : null);
    if (g) o.genre = g;
    if (has('미디움', '미디엄', 'medium', '미드템포', 'mid tempo', 'midtempo')) o.tempoBias = 0;
    if (has('슬픈', '슬프', '애절', '우울', '쓸쓸', 'sad', 'dark', 'melanch', '단조', 'minor', '이별')) o.mode = 'minor';
    if (has('밝은', '밝게', '행복', '희망', 'happy', 'bright', '장조', 'major', '설레', '따뜻')) o.mode = 'major';
    const bpm = t.match(/(\d{2,3})\s*(bpm|비피엠)/); if (bpm) o.tempo = clamp(+bpm[1], 50, 180);
    else if (has('느린', '느리게', 'slow')) o.tempoBias = -1; else if (has('빠른', '빠르게', 'fast')) o.tempoBias = 1;
    /* 길이: 직접 말할 때만 짧게(v1.10.1 — 예전엔 '루프·BGM·게임'만 있어도 짧게 만들어 1절로 끝나는 곡이 많았다) */
    if (has('짧', 'short', '1절', '한 절', '30초', '1분')) o.length = 'short';
    if (has('풀버전', '완곡', 'full', '전체')) o.length = 'full';
    if (has('전조', 'key change', '키 체인지', '키체인지')) o.keyChange = true;
    { const ld = findLead(t); if (ld) o.lead = ld; }
    /* 듀엣(v1.33): "플룻 듀엣"은 같은 악기 둘, "플룻과 바이올린 듀엣"은 앞이 메인·뒤가 서브 */
    const dm = t.match(/([^,.\n]{0,24})(듀엣|듀오|이중주|2중주|duet)/);
    if (dm && !/(듀엣|듀오|이중주|2중주)\s*(없|빼|말고)/.test(t)) {
      o.duet = true;
      const seg = dm[1].replace(/^.*반주(에|와|로|는|,)?/, '');
      const hit = Object.entries(LEADS).map(([id, L]) => [id, Math.min(...L.alias.map(a => { const i = a instanceof RegExp ? seg.search(a) : seg.indexOf(a); return i < 0 ? 99 : i; }))]).filter(x => x[1] < 99).sort((a, b) => a[1] - b[1]);
      const two = hit.length > 1 && /(와|과|랑|하고|,|&|\+)/.test(seg);
      if (hit.length) o.lead = hit[two ? 0 : hit.length - 1][0];
      if (two) o.duetWith = hit[1][0];
    }
    if (has('인트로 드럼', '인트로부터 드럼', '인트로에도 드럼', '드럼 인트로', '처음부터 드럼')) o.introDrums = true;
    if (has('인트로 드럼 없', '드럼 없이 시작')) o.introDrums = false;
    /* 인트로: 기본 없음. "인트로 넣어·인트로 있게·인트로부터" 등이면 넣는다 */
    if (has('인트로') && !has('인트로 없', '인트로 빼', '인트로 생략', '바로 벌스')) o.intro = true;
    /* 코드: 기본 심플(머니코드). "다채로운 코드·재즈 코드·세련된 코드·텐션" 등이면 실측 진행 */
    if (has('다채로운 코드', '다채로운 화성', '재즈 코드', '재지한 코드', '복잡한 코드', '실측 진행')) o.harmony = 'stats';
    if (has('심플한 코드', '쉬운 코드', '단순한 코드', '3화음')) o.harmony = 'simple';
    if (has('재즈', 'jazz', '반음계', '크로매틱', 'chromatic')) o.melody = 'stats';   /* 재즈풍이면 실측 분포 멜로디(경과음·반음 허용) */
    /* 참고 자료: 일본·중국을 말하면 그쪽 중심, 한국·케이팝이면 한국 중심(기본값) */
    if (has('일본', '제이팝', 'j-pop', 'jpop', 'j pop', '애니', 'anime', '시부야')) o.ref = 'jp';
    else if (has('중국', '씨팝', 'c-pop', 'cpop', '만다린', 'mandopop')) o.ref = 'cn';
    else if (has('한국', '케이팝', 'k-pop', 'kpop', '가요')) o.ref = 'kr';
    const k = (text || '').match(/(?:키|key)\s*[:=]?\s*([A-Ga-g])([#♯b♭]?)\s*(m|minor|단조)?/);
    if (k) { const pc = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[k[1].toLowerCase()] + (/[#♯]/.test(k[2]) ? 1 : /[b♭]/.test(k[2]) ? -1 : 0); o.tonic = mod12(pc); if (k[3]) o.mode = 'minor'; }
    return o;
  }

  /* ── 형식 계획 ── */
  const snapBars = n => n <= 2 ? 2 : n <= 5 ? 4 : n <= 12 ? 8 : 16;
  /* 사물놀이 장단(v1.36). grid: 멜로디가 놓이는 칸 — 3분박(3)·느린 3분박(6: 굿거리, 한 장단이 2마디)·2분박(2)·선율 없음(0) */
  const JANG = { gutgeori: ['굿거리', 6, 0.56], semachi: ['세마치', 0, 0.62], dongsal: ['동살풀이', 2, 0.68], jajin: ['자진모리', 3, 0.74], chilchae: ['칠채', 0, 0.82], eotmori: ['엇모리', 0, 0.72], hwimori: ['휘모리', 2, 0.92], byeol: ['별달거리', 2, 0.84], jjaksoe: ['짝쇠', 0, 0.86], dadeu: ['다드래기', 0, 0.96], maejeum: ['맺음', 0, 0.9] };
  /* 판 짜기(규칙): '장단 마디수 역할'. v 벌스(선율) · c 후렴(선율) · - 사물만. 칠채는 36소박 = 3마디, 세마치 9소박 × 4 = 3마디, 엇모리 10소박 × 6 = 5마디라 그 배수로 둔다 */
  const PANS = {
    mel: ['gutgeori8v jajin8v chilchae6- hwimori8c byeol8v jjaksoe4- hwimori8c dadeu4- maejeum2o', 'jajin8v dongsal8v semachi6- hwimori8c chilchae6- byeol8v hwimori8c dadeu4- maejeum2o', 'dongsal8v byeol8v jjaksoe4- hwimori8c gutgeori8v chilchae6- jajin8v hwimori8c dadeu4- maejeum2o', 'jajin8v chilchae6- byeol8v hwimori8c eotmori5- dongsal8v jjaksoe4- hwimori8c dadeu4- maejeum2o'],
    perc: ['gutgeori8- jajin8- chilchae6- dongsal4- hwimori8- jjaksoe4- byeol8- hwimori4- dadeu4- maejeum2o', 'jajin8- semachi6- chilchae6- hwimori8- byeol4- jjaksoe4- hwimori8- dadeu4- maejeum2o', 'dongsal8- eotmori5- jajin8- chilchae6- hwimori8- byeol8- jjaksoe4- dadeu4- maejeum2o', 'gutgeori4- semachi6- jajin8- eotmori5- dongsal8- hwimori8- jjaksoe4- byeol4- dadeu4- maejeum2o'],
    byeol: ['gutgeori4v byeol8v hwimori8c jjaksoe4- byeol8v chilchae6- hwimori8c dadeu4- maejeum2o', 'jajin8v byeol8v hwimori8c chilchae6- byeol8v jjaksoe4- hwimori8c dadeu4- maejeum2o'],
    win: ['jajin8v byeol4v hwimori8c jjaksoe4- hwimori8c dadeu4- maejeum2o', 'dongsal8v hwimori8c byeol4v jajin8v hwimori8c dadeu4- maejeum2o'] };
  const PANS_S = {
    mel: ['jajin8v hwimori8c dadeu2- maejeum2o', 'dongsal4v byeol4v hwimori8c dadeu2- maejeum2o', 'gutgeori4v jajin4v hwimori8c dadeu2- maejeum2o'],
    perc: ['jajin4- chilchae3- hwimori4- jjaksoe4- dadeu2- maejeum2o', 'dongsal4- byeol4- hwimori4- dadeu2- maejeum2o', 'semachi3- jajin4- hwimori4- jjaksoe4- dadeu2- maejeum2o'],
    byeol: ['byeol8v hwimori8c dadeu2- maejeum2o', 'jajin4v byeol8v hwimori8c dadeu2- maejeum2o'],
    win: ['hwimori4c dadeu2- maejeum2o', 'jajin4c dadeu2- maejeum2o', 'byeol2- hwimori4c dadeu1- maejeum2o'] };
  function planPan(seed, G, o) {
    const short = o.length === 'short' || (G.panShort && o.length !== 'full'), all = (short ? PANS_S : PANS)[G.pan], r = mulberry32(seed ^ 0x3b9aca07);
    const want = JANG[o.jang] ? all.filter(p => p.includes(o.jang)) : [], pool = want.length ? want : all;
    let str = pool[Math.floor(r() * pool.length)];
    if (JANG[o.jang] && !want.length && o.jang !== 'maejeum') { const ir = { chilchae: short ? 3 : 6, semachi: short ? 3 : 6, eotmori: 5 }[o.jang];   /* 판에 없는 장단을 부탁하면: 혼소박은 휘모리 앞에 사물 구간으로 끼우고, 나머지는 첫 구간을 바꾼다 */
      if (ir) { const a = str.split(' '), k = a.findIndex(x => /^hwimori/.test(x)); a.splice(k < 0 ? 1 : k, 0, o.jang + ir + '-'); str = a.join(' '); } else str = str.replace(/^[a-z]+/, o.jang); }
    const LET = {}, role = { v: 'verse', c: 'chorus', '-': 'inst', o: 'outro' }; let b0 = 0;
    const secs = str.split(' ').map(x => { const [, jang, n, k] = x.match(/^([a-z]+)(\d+)(.)$/), key = jang + n + k;
      const L = k === 'o' ? 'o' : k === 'c' || (G.percOnly && jang === 'hwimori' && +n === 8) ? 'B' : LET[key] || (LET[key] = 'ACDEFGHIJKLM'[Object.keys(LET).length]);
      const s = { L, n: +n, role: G.percOnly && k === '-' ? (jang === 'hwimori' ? 'chorus' : 'verse') : role[k], jang, energy: JANG[jang][2], label: JANG[jang][0], b0, occ: 0 }; b0 += s.n; return s; });
    return { template: str, secs, bars: b0 };
  }

  function planForm(r, opt) {
    const st = S();
    /* 형식 템플릿: [문자, 마디 수, 역할] 열. 역할은 분석 때 정했다(벌스 전에 후렴이 오면 프리코러스, 아니면 브리지).
       한국 코드표는 마디 수가 없어(0) 역할별 실측 길이 분포(일본·중국)에서 뽑는다. 같은 문자의 두 번째부터는 첫 길이를 따른다 */
    if (opt.form === 'jingle') {
      /* 짧은 효과음악(팡파르·게임오버, 규칙): 후렴 역할 4마디 한 프레이즈 + 2마디 끝 화음 */
      const secs = [{ L: 'B', n: 4, role: 'chorus' }, { L: 'o', n: 2, role: 'outro' }];
      let b0 = 0; secs.forEach(s => { s.b0 = b0; b0 += s.n; s.occ = 0; s.energy = s.role === 'chorus' ? 0.9 : 0.5; s.label = ROLE_LABEL[s.role]; });
      return { template: 'B4 o2', secs, bars: b0 };
    }
    const tplEntry = pickW(r, st.form_templates.map(e => [e[0], e[1]]));
    const lenOf = {};
    const barsFor = (L, role, n) => {
      if (n > 0) return snapBars(n);
      if (lenOf[L]) return lenOf[L];
      const d = st.section_bars[role] || st.section_bars.verse;
      return (lenOf[L] = snapBars(+pickW(r, Object.entries(d).filter(([k]) => +k > 0))));
    };
    let secs = tplEntry.map(([L, n, role]) => ({ L, n: barsFor(L, role, n), role }));
    /* v1.29(규칙 — GRAMMAR §26): 브리지·프리코러스는 4마디 이상(실측 길이 분포의 1~2마디짜리는 연결구라 새 악상을 담기엔 짧다).
       후렴 묶음이 첫 벌스보다 짧으면 벌스 길이가 될 때까지 두 배로 — 같은 글자 후렴은 길이를 맞춘다 */
    for (const s of secs) if ((s.role === 'bridge' || s.role === 'pre') && s.n < 4) s.n = 4;
    { const v1 = secs.find(s => s.role === 'verse'), nL = {};
      if (v1) for (let i = 0; i < secs.length; i++) {
        if (secs[i].role !== 'chorus' || (i > 0 && secs[i - 1].role === 'chorus')) continue;
        let e = i; while (e + 1 < secs.length && secs[e + 1].role === 'chorus') e++;
        const grp = secs.slice(i, e + 1), tot = () => grp.reduce((a, s) => a + Math.max(s.n, nL[s.L] || 0), 0);
        for (let k = 0; k < 3 && tot() < v1.n; k++) for (const s of grp) nL[s.L] = Math.min(16, Math.max(s.n, nL[s.L] || 0) * 2);
      }
      for (const s of secs) if (s.role === 'chorus' && nL[s.L] > s.n) s.n = nL[s.L]; }
    secs = secs.filter(s => !(s.role === 'inst' && s.n <= 2 && r() < 0.6));   /* 1~2마디 짧은 간주는 대부분 생략 */
    if (secs[0].role !== 'intro') secs.unshift({ L: 'i', n: 4, role: 'intro' });
    secs.forEach(s => { if (s.role === 'intro') s.n = Math.min(s.n, 8); });
    /* v1.10: 인트로는 기본 없음 — 바로 벌스(첫 멜로디 섹션)로 시작. opt.intro가 참일 때만 남긴다(규칙) */
    if (!opt.intro) {
      while (secs.length > 1 && secs[0].role === 'intro') secs.shift();
      /* 후렴·간주로 여는 템플릿도 첫 벌스부터(그 뒤에 후렴이 남을 때만) */
      const v = secs.findIndex(s => s.role === 'verse');
      if (v > 0 && secs.slice(v).some(s => s.role === 'chorus')) secs = secs.slice(v);
    }
    /* 길이: short = 인트로 + 첫 후렴 묶음까지(+ 짧은 아웃트로), full = 96마디 이내 */
    if (opt.length === 'short') {
      let end = secs.findIndex(s => s.role === 'chorus');
      while (end + 1 < secs.length && secs[end + 1].role === 'chorus') end++;
      secs = secs.slice(0, end + 1);
      secs.push({ L: 'o', n: 2, role: 'outro' });
    } else {
      let tot = 0, cut = secs.length;
      for (let i = 0; i < secs.length; i++) { tot += secs[i].n; if (tot > 96 && secs[i].role === 'chorus' && (i + 1 >= secs.length || secs[i + 1].role !== 'chorus')) { cut = i + 1; break; } }
      secs = secs.slice(0, cut);
      /* 전체 길이는 2절 이상(규칙): 후렴 묶음이 하나뿐이면 첫 벌스(+프리코러스)~후렴 묶음을 한 번 더 */
      const groups = secs.filter((s, i) => s.role === 'chorus' && (i === 0 || secs[i - 1].role !== 'chorus')).length;
      if (groups < 2) {
        const v = Math.max(0, secs.findIndex(s => s.role === 'verse')), c = secs.findIndex(s => s.role === 'chorus');
        if (c >= 0) { let e = c; while (e + 1 < secs.length && secs[e + 1].role === 'chorus') e++;
          const again = secs.slice(Math.min(v, c), e + 1).map(s => Object.assign({}, s));
          const tail = secs[secs.length - 1].role === 'outro' ? [secs.pop()] : [];
          secs = secs.concat(again, tail); }
      }
      /* 너무 긴 곡(104마디 넘게) 줄이기: 연달아 나오는 같은 역할(후렴 빼고)은 하나로 → 그래도 길면 간주 빼기 */
      const total = () => secs.reduce((a, s) => a + s.n, 0);
      if (total() > 104) secs = secs.filter((s, i) => i === 0 || s.role === 'chorus' || s.role !== secs[i - 1].role);
      if (total() > 104) secs = secs.filter((s, i) => s.role !== 'inst' || i === secs.length - 1);
      if (secs[secs.length - 1].role !== 'outro') secs.push({ L: 'o', n: 4, role: 'outro' });
      else secs[secs.length - 1].n = Math.min(8, secs[secs.length - 1].n);
    }
    /* 에너지: 인트로 낮게 → 벌스 → 후렴 높게, 마지막 후렴 최고 */
    let b0 = 0; const occ = {};
    let lastG = secs.map(s => s.role).lastIndexOf('chorus');
    while (lastG > 0 && secs[lastG - 1].role === 'chorus') lastG--;
    secs.forEach((s, i) => {
      s.b0 = b0; b0 += s.n; s.occ = occ[s.L] = (occ[s.L] || 0) + 1; s.occ--;
      const base = { intro: 0.3, verse: 0.48, pre: 0.62, chorus: 0.85, post: 0.8, bridge: 0.6, inst: 0.7, outro: 0.28 }[s.role];
      s.energy = clamp(base + (s.role === 'verse' ? 0.05 * s.occ : 0) + (s.role === 'chorus' && i >= lastG ? 0.12 : 0), 0, 1);
      s.label = ROLE_LABEL[s.role];
    });
    const tpl = tplEntry.map(([L, n]) => L + (n || '?')).join(' ');
    return { template: tpl, secs, bars: b0 };
  }

  /* ── 화성 ── */
  const Q = {
    M: [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], M7: [0, 4, 7, 11], m7: [0, 3, 7, 10], sus2: [0, 2, 7], sus4: [0, 5, 7], '7sus4': [0, 5, 7, 10],
    '6': [0, 4, 7, 9], add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14], m9: [0, 3, 7, 10, 14], M9: [0, 4, 7, 11, 14], dim: [0, 3, 6], aug: [0, 4, 8],
    m7b5: [0, 3, 6, 10], m6: [0, 3, 7, 9], '9': [0, 4, 7, 10, 14], dim7: [0, 3, 6, 9], mM7: [0, 3, 7, 11], m11: [0, 3, 7, 10, 17], '11': [0, 4, 7, 10, 17], '13': [0, 4, 7, 10, 21]
  };
  const QSYM = { M: '', m: 'm', '7': '7', M7: 'maj7', m7: 'm7', sus2: 'sus2', sus4: 'sus4', '7sus4': '7sus4', '6': '6', add9: 'add9', madd9: 'm(add9)', m9: 'm9', M9: 'maj9', dim: 'dim', aug: 'aug', m7b5: 'm7♭5', m6: 'm6', '9': '9', dim7: 'dim7', mM7: 'm(maj7)', m11: 'm11', '11': '11', '13': '13' };
  const parseTok = s => { const [d, rest] = s.split(':'); const [q, b] = rest.split('/'); return { deg: +d, q: Q[q] ? q : 'M', bass: b === undefined ? null : +b }; };
  const tokStr = c => c.deg + ':' + c.q + (c.bass !== null && c.bass !== undefined ? '/' + c.bass : '');
  function chordTones(c) { return Q[c.q].map(x => mod12(c.deg + x)); }
  /* 멜로디·대선율이 짚는 코드톤(v1.13.1, 규칙): 조 안 음만 — 장식 코드(E7·F#dim·빌린 iv 등)의 조 밖 음(G#·F#·A♭)은 반주만 낸다.
     조 안 구성음이 없으면(드묾) 원래 코드톤 */
  function melodyTones(c) { const ct = chordTones(c), ink = ct.filter(x => SCALE.has(x)); return ink.length ? ink : ct; }

  const ROLE_FALLBACK = { verse: ['verse'], chorus: ['chorus'], pre: ['pre', 'verse'], post: ['post', 'chorus'], bridge: ['bridge', 'pre', 'verse'] };
  function progPool(table, role, mode) {
    const ok = p => { const tk = p.split(' '); const tonicMinor = tk.includes('9:m') && (tk[0].startsWith('9:') || tk[tk.length - 1].startsWith('9:'));
      return mode === 'minor' ? tonicMinor : (!tk[0].startsWith('9:') && tk.some(x => x.startsWith('0:'))); };
    for (const key of ROLE_FALLBACK[role] || ['verse']) {
      const pool = ((table || {})[key] || []).filter(([p]) => ok(p)).map(([p, n]) => [p, n]);
      if (pool.length >= 3) return pool;
    }
    return [];
  }
  /* 박자 없는 섹션 루프(코드 순서만) → 반마디 토큰: 화성 리듬(코드 하나 길이)은 실측 코드 길이 분포의 8·16칸 비율로 정한다 */
  function loopToHalves(r, loop, nHalf) {
    const st = S(), d = st.chord_dur16 || {};
    const span = pickW(r, [[1, d['8'] || 1], [2, d['16'] || 1]]);
    const out = [];
    while (out.length < nHalf) for (const t of loop) for (let k = 0; k < span && out.length < nHalf; k++) out.push(t);
    return out;
  }
  function markovProg(r, nHalf, mode, st = S(), lens = [[2, 5], [1, 2], [4, 1]]) {
    const next = {};
    for (const [a, b, n] of st.chord_bigram) (next[a] = next[a] || []).push([b, n]);
    const home = mode === 'minor' ? '9:m' : '0:M';
    /* 출발 화음: 으뜸화음, 그 통계에 없으면 그 통계에서 가장 많이 떠나는 화음 */
    const out = Object.entries(next).map(([a, l]) => [a, l.reduce((x, y) => x + y[1], 0)]);
    const start = next[home] || !out.length ? home : pickW(r, out);
    const seq = []; let cur = start;
    while (seq.length < nHalf) {
      const len = pickW(r, lens);
      for (let k = 0; k < len && seq.length < nHalf; k++) seq.push(cur);
      cur = next[cur] ? pickW(r, next[cur]) : start;
    }
    return seq;
  }
  /* 샘플 카테고리의 화성 리듬(코드 하나 길이) — 샘플 곡 코드 길이 분포(반마디 = 8칸) */
  function styleLens(st) {
    const d = st.chord_dur16 || {}, w = [[1, d['8'] || 0], [2, d['16'] || 0], [4, d['32'] || 0]].filter(x => x[1] > 0);
    return w.length ? w : [[2, 5], [1, 2], [4, 1]];
  }
  /* ── 심플 코드(v1.10 기본, 규칙): 조 안 3화음(I·ii·iii·IV·V·vi)만, 머니코드 계열 반복 진행 ──
     진행 고르기: 실측 섹션 루프(한국·일본 코드표) 중 조 안 3화음으로만 된 것(빈도 그대로). 모자라면 대표 머니코드 목록.
     마지막에 모든 코드를 조 안 3화음으로 맞춘다: 7화음·add9·sus → 3화음, 자리바꿈 없앰, 조 밖 근음 → 구성음이 가장 많이 겹치는 조 안 화음.
     단조(나란한조 장조 기준 vi 중심)는 으뜸화음 앞 V(E7 → Am)만 허용. */
  const SIMPLE = { 0: 'M', 2: 'm', 4: 'm', 5: 'M', 7: 'M', 9: 'm' };
  /* 심플 7화음('simple7', 퓨전 재즈 등 카테고리 기본): 같은 조 안 화음에 7음만 얹는다 — I△7·ii7·iii7·IV△7·V7·vi7 */
  const SIMPLE7 = { 0: 'M7', 2: 'm7', 4: 'm7', 5: 'M7', 7: '7', 9: 'm7' };
  const MONEY = {
    major: [['0:M 7:M 9:m 5:M', 30], ['0:M 9:m 5:M 7:M', 15], ['5:M 7:M 4:m 9:m', 15], ['0:M 4:m 9:m 5:M', 10], ['5:M 0:M 7:M 9:m', 10], ['5:M 7:M 9:m 0:M', 10]],
    minor: [['9:m 5:M 0:M 7:M', 40], ['9:m 5:M 7:M 9:m', 15], ['9:m 7:M 5:M 7:M', 15], ['9:m 0:M 7:M 5:M', 15], ['9:m 4:m 5:M 7:M', 10]]
  };
  const isSimpleTok = t => { const c = parseTok(t); return SIMPLE[c.deg] === c.q && c.bass === null; };
  function simpleLoops(st, role, mode) {
    const pool = progPool(st.section_loops, role, mode).filter(([p]) => p.split(' ').every(isSimpleTok));
    return pool.length >= 3 ? pool : MONEY[mode];
  }
  function simpleHalves(r, loop, nHalf) {
    const span = pickW(r, [[2, 6], [4, 1]]);   /* 코드 하나에 1마디, 가끔 2마디(v1.15: 반마디 없음) */
    const out = []; const tk = loop.split(' ');
    while (out.length < nHalf) for (const t of tk) for (let k = 0; k < span && out.length < nHalf; k++) out.push(t);
    return out;
  }
  const PCS = c => (Q[c.q] || Q.M).map(x => mod12(c.deg + x));
  function simplifyChord(c, next, mode, prev, sev) {
    if (mode === 'minor' && c.deg === 4 && (c.q === '7' || c.q === 'M') && next && next.deg === 9 && !(prev && prev.deg === 4)) return { deg: 4, q: '7', bass: null };   /* 단조 V7 → i (v 바로 뒤는 v 그대로) */
    if (sev) { const b = simplifyChord(c, next, mode, prev, false); return b.deg === 4 && b.q === '7' ? b : { deg: b.deg, q: SIMPLE7[b.deg], bass: null }; }
    if (SIMPLE[c.deg]) return { deg: c.deg, q: SIMPLE[c.deg], bass: null };
    const have = PCS(c);
    let best = null, bs = -Infinity;
    for (const [d, q] of Object.entries(SIMPLE)) {
      const pc = PCS({ deg: +d, q }), sc = pc.filter(x => have.includes(x)).length * 10 - Math.min(mod12(+d - c.deg), mod12(c.deg - +d)) + (pc[0] === have[0] ? 3 : 0);
      if (sc > bs) { bs = sc; best = { deg: +d, q, bass: null }; }
    }
    return best;
  }
  /* ── 컬러 코드(v1.12 기본, 규칙): 머니코드 계열 진행 + 코드 색(7·add9·sus) + 흐름 있는 장식(부속7·경과 dim·aug)만 ──
     조 밖 코드는 다음 코드로 '끌려가는' 경우만 남기고(부속7 → 4도 위, dim → 반음 위·아래, aug → 으뜸화음, 빌린 iv·♭VI·♭VII → 흔한 해결), 나머지는 가까운 조 안 코드로 */
  const FAM = { 0: ['M', 'M7', 'add9', '6', 'M9', 'sus2', 'sus4'], 5: ['M', 'M7', 'add9', '6', 'M9', 'sus2'], 7: ['M', '7', '9', 'sus4', '7sus4', '11', '13', 'add9'],
    2: ['m', 'm7', 'm9', 'madd9', 'm11'], 4: ['m', 'm7', 'm9', 'm11'], 9: ['m', 'm7', 'm9', 'madd9', 'm11', 'm6'], 11: ['dim', 'm7b5'] };
  const DOM = ['M', '7', '9', '13'], DIM = ['dim', 'dim7', 'm7b5'];
  function chordOK(c, n, mode, late = true) {
    const d = c.deg, q = c.q, to = n ? mod12(n.deg - d) : null;
    if (FAM[d] && FAM[d].includes(q)) return true;                                   /* 조 안 화음 */
    if (DOM.includes(q) && n && to === 5 && [0, 2, 4, 5, 7, 9].includes(n.deg)) return true;   /* 부속7(다음 코드의 V) */
    if (DIM.includes(q) && n && (to === 1 || to === 11)) return true;               /* 경과 dim: 반음 위·아래로 */
    if (q === 'aug' && n && ((d === 7 && n.deg === 0) || (d === 0 && [5, 9].includes(n.deg)) || to === 5)) return true;   /* V+ → I, I+ → IV·vi */
    /* 장조의 빌린 화음(iv·♭VI·♭VII): 섹션 끝 2마디(마무리 자리)에서만 — 곡 중간에 갑자기 어두워지지 않게 */
    if (late && d === 5 && ['m', 'm7', 'm6'].includes(q) && n && [0, 7].includes(n.deg)) return true;   /* 빌린 iv → I·V */
    if (late && d === 10 && ['M', 'M7', '7', 'add9'].includes(q) && n && [0, 5, 8, 7].includes(n.deg)) return true;   /* ♭VII → I·IV·♭VI·V(Journey's End C → A) */
    if (late && d === 8 && ['M', 'M7', 'add9'].includes(q) && n && [10, 7, 0].includes(n.deg)) return true;   /* ♭VI → ♭VII·V·I */
    if (mode === 'minor' && d === 4 && ['M', '7', 'aug'].includes(q) && n && n.deg === 9) return true;   /* 단조 V(7) → i */
    if (mode === 'minor' && d === 10 && ['M', 'M7'].includes(q) && n && n.deg === 9) return true;   /* 단조 ♭II(나폴리·프리지아) → i — 보스·던전 샘플에 흔하다 */
    return false;
  }
  function fixChromatic(halves, mode, anyPos = false) {
    const out = halves.map(c => Object.assign({}, c));
    for (let i = 0; i < out.length; i++) {
      const c = out[i]; let j = i + 1; while (j < out.length && tokStr(out[j]) === tokStr(c)) j++;
      const n = out[j] || out[0];
      if (c.bass !== null && c.bass !== undefined && !(Q[c.q] || Q.M).map(x => mod12(x)).includes(mod12(c.bass)) && ![0, 2, 4, 5, 7, 9, 11].includes(mod12(c.deg + c.bass))) c.bass = null;
      if (c.idm || chordOK(c, n, mode, anyPos || mode === 'minor' || i >= out.length - 4)) continue;   /* 명곡 진행 틀은 그대로 */
      const r7 = (Q[c.q] || Q.M).length >= 4, rep7 = simplifyChord(Object.assign({}, c, { q: c.q }), n, mode, out[i - 1], false);
      const nc = { deg: rep7.deg, q: rep7.q === '7' ? '7' : (r7 ? SIMPLE7[rep7.deg] : SIMPLE[rep7.deg]), bass: null };
      for (let k = i; k < j; k++) out[k] = nc;
      i = j - 1;
    }
    return out;
  }
  const COLOR = {
    plain: { 0: [['M', 4], ['M7', 3], ['add9', 2]], 2: [['m7', 5], ['m', 3]], 4: [['m7', 4], ['m', 4]], 5: [['M7', 4], ['M', 3], ['add9', 2]], 7: [['7', 3], ['M', 3], ['sus4', 1], ['7sus4', 1]], 9: [['m7', 5], ['m', 3]] },
    jazzy: { 0: [['M7', 5], ['add9', 2], ['6', 1], ['M9', 1]], 2: [['m7', 6], ['m9', 2]], 4: [['m7', 6], ['m', 1]], 5: [['M7', 6], ['add9', 2], ['M9', 1]], 7: [['7', 3], ['9', 2], ['7sus4', 2], ['13', 1]], 9: [['m7', 5], ['m9', 2]] },
    dark: { 0: [['M', 5], ['M7', 1]], 2: [['m', 4], ['m7', 2]], 4: [['m', 4], ['m7', 1]], 5: [['M', 5], ['M7', 1]], 7: [['M', 3], ['7', 3], ['sus4', 1]], 9: [['m', 5], ['m7', 2]] }
  };
  function colorize(r, halves, harm, mode) {
    const pal = harm === 'jazzy' || harm === 'airy' ? COLOR.jazzy : harm === 'dark' || harm === 'rock' || harm === 'loop' ? COLOR.dark : COLOR.plain;
    const pick = {};   /* 같은 섹션에서 같은 화음은 같은 색(반복이 흔들리지 않게) */
    let out = halves.map(c => { if (SIMPLE[c.deg] !== c.q || c.bass) return c; const k = c.deg; if (!pick[k]) pick[k] = pickW(r, pal[k]); return { deg: c.deg, q: pick[k], bass: null }; });
    /* 장식: 코드가 바뀌는 자리 앞 반마디(앞 코드가 1마디 이상일 때) */
    for (let i = 2; i < out.length; i++) {
      const a = out[i - 1], b = out[i];
      if (tokStr(a) === tokStr(b) || tokStr(out[i - 2]) !== tokStr(a) || (i < out.length - 1 && i % 2)) continue;
      const u = r();
      if ([2, 4, 5, 9].includes(b.deg) && u < 0.14) out[i - 1] = { deg: mod12(b.deg + 7), q: '7', bass: null };            /* 부속7: A7→Dm, E7→Am, C7→F … */
      else if (mod12(b.deg - a.deg) === 2 && u < 0.24) out[i - 1] = { deg: mod12(a.deg + 1), q: 'dim', bass: null };         /* 경과 dim: C–C#dim–Dm, F–F#dim–G … */
      else if (a.deg === 7 && b.deg === 0 && u < 0.22) out[i - 1] = { deg: 7, q: 'aug', bass: null };                        /* V+ → I */
    }
    if (mode === 'minor') out = out.map((c, i) => c.deg === 4 && out[i + 1] && out[i + 1].deg === 9 && c.q === 'm' && r() < 0.5 ? { deg: 4, q: '7', bass: null } : c);   /* 단조: v → V7 → i */
    return out;
  }
  /* ── 교회 화성(v1.15 기본 '컬러', 규칙): 게임 OST·감성 음악의 코드 진행 뼈대 ──
     사용자 피드백("좋은 진행을 해 놓고 갑자기 저 코드로", "후렴엔 마디마다 코드 2개") + Journey's End 악보(I–vi–IV–iii–♭VII–V, 마디당 한 코드):
     ① 기능 흐름 으뜸(I·vi·iii) → 버금딸림(IV·ii) → 딸림(V) → 으뜸. 근음 진행은 4도 위·3도 아래·2도 위아래 위주(FUNC_NEXT 가중).
     ② 화성 리듬은 마디 단위(빠르기에 따라 2마디), 종지 앞에서만 반마디. ③ 프레이즈 끝은 정격(V–I)·변격(IV–I)·반종지(–V)·거짓(V–vi).
     ④ 조 밖 코드는 ♭VII→V(감성 카테고리)만 규칙으로 넣고, 무작위 장식(부속7·경과 dim·aug)은 넣지 않는다.
     샘플 카테고리는 샘플의 4·8마디 프레이즈(2곡 이상 공통)를 통째로 쓰고, 아니면 위 규칙에 샘플 코드 이동 비율로 가중한다. */
  const FUNC_NEXT = {
    major: { 0: [[5, 3], [9, 3], [7, 2], [2, 1.5], [4, 1]], 2: [[7, 5], [5, 1], [4, 0.5]], 4: [[9, 4], [5, 3]], 5: [[7, 4], [0, 2], [2, 1.5], [4, 1], [9, 0.5]],
      7: [[0, 5], [9, 2], [5, 0.5], [4, 0.5]], 9: [[5, 3], [2, 3], [4, 1.5], [7, 1.5]] },
    minor: { 9: [[2, 3], [5, 3], [7, 2], [4, 2], [0, 1.5]], 2: [[4, 4], [7, 2], [9, 1.5], [0, 1]], 5: [[7, 4], [2, 2], [0, 1], [4, 1.5]], 7: [[0, 3], [9, 3], [5, 1]],
      0: [[5, 3], [2, 2], [7, 1]], 4: [[9, 5], [5, 2]] }
  };
  const TRIQ = { major: { 0: 'M', 2: 'm', 4: 'm', 5: 'M', 7: 'M', 9: 'm' }, minor: { 9: 'm', 2: 'm', 4: 'm', 5: 'M', 7: 'M', 0: 'M' } };
  /* 샘플 코드 이동 비율로 규칙 가중을 기울인다(규칙에 없는 이동은 여전히 0) */
  function funcTable(mode, sty) {
    const T = {}, base = FUNC_NEXT[mode];
    const cnt = {}, tot = {};
    for (const [a, b, n] of (sty && sty.chord_bigram) || []) { const x = +a.split(':')[0], y = +b.split(':')[0]; if (x === y) continue; cnt[x + '>' + y] = (cnt[x + '>' + y] || 0) + n; tot[x] = (tot[x] || 0) + n; }
    for (const a in base) T[a] = base[a].map(([b, w]) => [b, w * (tot[a] ? 0.5 + 4 * (cnt[a + '>' + b] || 0) / tot[a] : 1)]);
    return T;
  }
  /* 칸마다 허용 집합(cons)을 지키며 전이 가중대로 코드를 뽑는다(뒤에서부터 도달 가능성을 계산해 막다른 길을 피한다) */
  function chainCons(r, cons, T, prev) {
    const S = Object.keys(T).map(Number), n = cons.length, w = (a, b) => { const e = (T[a] || []).find(x => x[0] === b); return e ? e[1] : 0; };
    const ok = (i, s) => !cons[i] || cons[i].includes(s);
    const beta = Array.from({ length: n }, () => ({}));
    for (const s of S) beta[n - 1][s] = ok(n - 1, s) ? 1 : 0;
    for (let i = n - 2; i >= 0; i--) for (const s of S) { let t = 0; if (ok(i, s)) for (const x of S) t += w(s, x) * beta[i + 1][x]; beta[i][s] = t; }
    const c0 = S.map(s => [s, beta[0][s] * (prev === undefined || prev === null ? 1 : (w(prev, s) || 0.15))]).filter(x => x[1] > 0);
    if (!c0.length) return null;
    let cur = pickW(r, c0); const seq = [cur];
    /* 두 칸 전 코드로 바로 돌아가는 왕복(I–V–I–V)은 ×0.25 — 진행이 제자리걸음하지 않게 */
    for (let i = 1; i < n; i++) { const c = S.map(x => [x, w(cur, x) * beta[i][x] * (i >= 2 && x === seq[i - 2] && !(cons[i] && cons[i].length === 1) ? 0.25 : 1)]).filter(x => x[1] > 0); if (!c.length) return null; cur = pickW(r, c); seq.push(cur); }
    return seq;
  }
  /* 4마디 프레이즈의 화성 리듬(마디 수): 느린 곡·앰비언트는 2마디짜리가 많다. 마지막 칸이 반마디 둘이면 종지 앞 가속 */
  function phraseRhythm(r, bars, G) {
    if (bars <= 2) return bars === 2 ? pickW(r, [[[1, 1], 3], [[2], 1]]) : [1];
    const slow = G.harm === 'airy' || G.harm === 'drone' || G.tempo[1] < 90, fast = G.tempo[0] > 125;
    const T = [[[1, 1, 1, 1], slow ? 3 : 6], [[2, 1, 1], slow ? 3 : fast ? 3 : 2], [[2, 2], slow ? 4 : fast ? 3 : 1], [[1, 1, 1, 0.5, 0.5], slow ? 0.5 : 1.5]];
    const t = pickW(r, T); const tot = t.reduce((a, b) => a + b, 0);
    return bars === 4 ? t : t.map(x => x * bars / tot);
  }
  function churchSection(r, nBars, role, mode, G, sty, last, allow) {
    const T = funcTable(mode, sty), I = mode === 'minor' ? 9 : 0, V = mode === 'minor' ? 4 : 7, IV = mode === 'minor' ? 2 : 5, vi = mode === 'minor' ? 5 : 9;
    const starts = role === 'chorus' ? (mode === 'minor' ? [9, 5, 2] : [0, 5, 9]) : role === 'pre' ? (mode === 'minor' ? [2, 5] : [5, 2, 9]) : role === 'bridge' ? (mode === 'minor' ? [5, 2, 0] : [9, 5, 2]) : [I];
    /* 섹션 끝 종지: 후렴·마지막 섹션은 정격(V–I, 20% 변격 IV–I), 벌스·프리코러스는 반종지(–V) 60%, 브리지는 반종지 */
    const endKind = role === 'chorus' || last ? (r() < 0.8 ? 'auth' : 'plagal') : role === 'bridge' ? 'half' : (r() < 0.6 ? 'half' : 'auth');
    const phrases = []; for (let b = 0; b < nBars; b += 4) phrases.push(Math.min(4, nBars - b));
    const plan = [];   /* 칸: [마디 수, 프레이즈 번호] */
    const rhy = phrases.map(n => phraseRhythm(r, n, G));
    rhy.forEach((t, k) => t.forEach(d => plan.push([d, k])));
    const cons = plan.map(() => null);
    const firstOf = k => plan.findIndex(x => x[1] === k), lastOf = k => plan.length - 1 - [...plan].reverse().findIndex(x => x[1] === k);
    cons[0] = starts;
    const n = plan.length;
    if (endKind === 'half') cons[n - 1] = [V];
    else { cons[n - 1] = [I]; if (n >= 2) cons[n - 2] = endKind === 'plagal' ? [IV] : [V]; }
    /* 가운데 프레이즈 끝(8마디 섹션의 4마디째): 반종지·거짓 쪽으로(V·vi·IV) */
    for (let k = 0; k < phrases.length - 1; k++) if (r() < 0.7) cons[lastOf(k)] = [V, vi, IV];
    let seq = chainCons(r, cons, T) || chainCons(r, plan.map((_, i) => i === 0 ? null : cons[i]), T) || plan.map((_, i) => [I, IV, V, I][i % 4]);
    /* 8마디 섹션은 둘째 4마디가 첫 4마디를 되풀이하고 끝만 바뀌는 경우가 많다(A A') */
    if (phrases.length >= 2 && phrases[0] === 4 && phrases[1] === 4 && r() < 0.45) {
      const a0 = firstOf(0), a1 = lastOf(0), b0 = firstOf(1), b1 = lastOf(1);
      if (b1 - b0 === a1 - a0) {
        const c2 = cons.slice(); for (let i = 0; i <= a1 - a0 - 2; i++) c2[b0 + i] = [seq[a0 + i]];
        const again = chainCons(r, c2, T); if (again) seq = again;
      }
    }
    /* ♭VII → V(감성 카테고리, 장조): 반종지 바로 앞 버금딸림 자리를 ♭VII로(Journey's End의 C → A) */
    const out = [];
    plan.forEach(([d], i) => {
      let deg = seq[i], q = TRIQ[mode][deg];
      if (mode === 'minor' && deg === 4 && (seq[i + 1] === 9 || i === plan.length - 1 || plan[i + 1][1] !== plan[i][1])) q = '7';   /* 단조 V: i 앞·프레이즈 끝(반종지)은 화성단음계 V7 */
      if (allow && i >= plan.length - 3 && mode === 'major' && seq[i + 1] === 7 && [5, 2, 4].includes(deg) && r() < 0.5) { deg = 10; q = 'M'; }
      const h = Math.round(d * 2); for (let k = 0; k < h; k++) out.push({ deg, q, bass: null });
    });
    while (out.length < nBars * 2) out.push(out[out.length - 1]);
    return out.slice(0, nBars * 2);
  }
  /* 명곡 진행 틀(v1.20, 규칙 — GRAMMAR §21): 사용자가 꼭 참고하라고 준 발라드·팝·OST 11곡에서 2곡 이상에 함께 나온 진행 습관.
     특정 곡의 진행이 아니라 교과서에 이름이 붙은 틀(왕도 진행 IV–V–iii–vi, 5도권 iii–vi–ii–V, 4-3-6 IV–III7–vi, 4-3-2-5,
     버금딸림 단조 IV–iv–I, 내려가는 베이스 I–V/7–vi–I/5, 단조 5도권 i–iv–♭VII–♭III–♭VI–ii°–V–i, 라멘트 i–i/♭VII–♭VI–V)이다.
     [도수, 성질, 반마디 수, 베이스(근음 위 반음, 없으면 근음)]. 도수는 나란한조 장조 기준(단조 i = 9) */
  const IDIOMS = {
    major: [
      { id: 'royal', w: 3, ch: [[5, 'M', 2], [7, 'M', 2], [4, 'm', 2], [9, 'm', 2]] },
      { id: 'royalI', w: 2, ch: [[5, 'M', 2], [7, 'M', 2], [0, 'M', 4]] },
      { id: '436', w: 2, ch: [[5, 'M', 2], [4, '7', 2], [9, 'm', 4]] },
      { id: '43625', w: 2, ch: [[5, 'M7', 2], [4, '7', 2], [9, 'm7', 2], [9, '7', 2], [2, 'm7', 2], [7, '7', 2], [0, 'M', 4]] },
      { id: '4325', w: 3, ch: [[5, 'M', 2], [4, 'm', 2], [2, 'm', 1], [7, 'M', 1], [0, 'M', 2]] },
      { id: 'circle', w: 2, ch: [[4, 'm', 2], [9, 'm', 2], [2, 'm', 2], [7, 'M', 2]] },
      { id: 'circle7', w: 1, ch: [[4, 'm', 2], [9, '7', 2], [2, 'm', 2], [7, '7', 2]] },
      { id: '6251', w: 2, ch: [[9, 'm', 2], [2, 'm', 2], [7, 'M', 2], [0, 'M', 2]] },
      { id: 'descend', w: 2, ch: [[0, 'M', 2], [7, 'M', 2, 4], [9, 'm', 2], [0, 'M', 2, 7], [5, 'M', 2], [0, 'M', 2, 4], [2, 'm', 2], [7, 'M', 2]] },
      { id: 'descend4', w: 1, ch: [[0, 'M', 2], [7, 'M', 2, 4], [9, 'm', 2], [9, 'm', 2, 7]], next: [5] },
      { id: 'iv', w: 2, ch: [[5, 'M', 2], [5, 'm', 2], [0, 'M', 4]] },
      { id: 'pop', w: 1, ch: [[0, 'M', 2], [7, 'M', 2], [9, 'm', 2], [5, 'M', 2]] },
      { id: 'pop2', w: 1, ch: [[9, 'm', 2], [5, 'M', 2], [0, 'M', 2], [7, 'M', 2]] },
      { id: 'I37', w: 1, ch: [[0, 'M', 2], [4, '7', 2], [9, 'm', 2], [0, '7', 2]], next: [5] },
      /* 애절하면서 설레는 부속7 사슬(v1.32, 규칙 — GRAMMAR §27, 사용자 👍 피드백의 43625와 같은 갈래). warm: opts.ev ≥ 1에서만 */
      { id: 'w43625up', warm: 1, w: 2, ch: [[5, 'M7', 2], [4, '7', 2], [9, 'm7', 2], [9, '7', 2], [2, 'm7', 2], [4, 'm7', 2], [5, 'M7', 2], [7, '7', 2]] },
      { id: 'w4361', warm: 1, w: 2, ch: [[5, 'M7', 2], [4, '7', 2], [9, 'm7', 2], [0, '7', 2]], next: [5] },
      { id: 'w45362', warm: 1, w: 2, ch: [[5, 'M7', 2], [7, '7', 2], [4, 'm7', 2], [9, '7', 2], [2, 'm7', 2], [7, '7', 2], [0, 'M', 4]] },
      { id: 'w1625', warm: 1, w: 1, ch: [[0, 'M', 2], [9, '7', 2], [2, 'm7', 2], [7, '7', 2]] },
      { id: 'w2536', warm: 1, w: 2, ch: [[2, 'm7', 2], [7, '7', 2], [4, 'm7', 2], [9, '7', 2], [2, 'm7', 2], [5, 'm', 2], [0, 'M', 4]] },
      { id: 'w6drop', warm: 1, w: 2, ch: [[9, 'm7', 2], [4, '7', 2], [5, 'M7', 2], [0, 'M', 2], [2, 'm7', 2], [4, '7', 2], [5, 'M7', 2], [7, '7', 2]] }
    ],
    minor: [
      { id: 'mcircle', w: 3, ch: [[9, 'm', 2], [2, 'm', 2], [7, 'M', 2], [0, 'M', 2], [5, 'M', 2], [11, 'm7b5', 2], [4, '7', 2], [9, 'm', 2]] },
      { id: 'mcircle4', w: 2, ch: [[9, 'm', 2], [2, 'm', 2], [7, 'M', 2], [0, 'M', 2]] },
      { id: 'i6V', w: 2, ch: [[9, 'm', 2], [5, 'M', 2], [4, '7', 2], [9, 'm', 2]] },
      { id: 'lament', w: 2, ch: [[9, 'm', 2], [9, 'm', 2, 10], [5, 'M', 2], [4, '7', 2]] },
      { id: 'ivVi', w: 2, ch: [[2, 'm', 2], [4, '7', 2], [9, 'm', 4]] },
      { id: '67i', w: 2, ch: [[5, 'M', 2], [7, 'M', 2], [9, 'm', 4]] },
      { id: 'iivVi', w: 1, ch: [[9, 'm', 2], [2, 'm', 2], [4, '7', 2], [9, 'm', 2]] },
      { id: 'wm6531', warm: 1, w: 2, ch: [[5, 'M7', 2], [4, '7', 2], [9, 'm7', 2], [0, '7', 2]], next: [5, 2] },
      { id: 'wm6end', warm: 1, w: 2, ch: [[5, 'M7', 2], [4, '7', 2], [9, 'm', 4]] },
      { id: 'wm6half', warm: 1, w: 1, ch: [[2, 'm7', 2], [7, '7', 2], [5, 'M7', 2], [4, '7', 2]] }
    ],
    /* 어두운 화성(전투·보스·던전·시네마틱·공포·게임오버) 단조 전용 틀(v1.25, 규칙 — GRAMMAR §24): 게임·영화 음악 교과서의 이름 붙은 진행.
       에픽 i–♭VI–♭III–♭VII, 에올리안 i–♭VII–♭VI–♭VII, 안달루시아 i–♭VII–♭VI–V, 드라마 i–♭VI–iv–V, 영웅 i–♭III–♭VII–iv,
       프리지안 i–♭II(보스·공포·던전·시네마틱만), 상승 ♭VI–♭VII–i. g가 있으면 그 카테고리에서만 */
    dark: [
      { id: 'epic', w: 3, ch: [[9, 'm', 2], [5, 'M', 2], [0, 'M', 2], [7, 'M', 2]] },
      { id: 'aeolian', w: 2, ch: [[9, 'm', 2], [7, 'M', 2], [5, 'M', 2], [7, 'M', 2]] },
      { id: 'andalusian', w: 3, ch: [[9, 'm', 2], [7, 'M', 2], [5, 'M', 2], [4, '7', 2]] },
      { id: 'drama', w: 2, ch: [[9, 'm', 2], [5, 'M', 2], [2, 'm', 2], [4, '7', 2]] },
      { id: 'hero', w: 1, ch: [[9, 'm', 2], [0, 'M', 2], [7, 'M', 2], [2, 'm', 2]] },
      { id: 'phryg', w: 2, g: ['boss', 'horror', 'dungeon', 'cinematic'], ch: [[9, 'm', 2], [10, 'M', 2], [9, 'm', 2], [10, 'M', 2]] },
      { id: 'climb', w: 2, ch: [[5, 'M', 2], [7, 'M', 2], [9, 'm', 2], [9, 'm', 2]] }
    ],
    /* 사극 단조 틀(v1.34, 규칙 — GRAMMAR §29): 자연단조 중심 — i–v–♭VI–♭VII, ♭VI–♭VII–i, iv–Vsus4–V, i–iv–♭VII–♭III. penta 카테고리에서만 */
    saguk: [
      { id: 'sgLong', w: 3, ch: [[9, 'm', 4], [5, 'M', 4], [2, 'm', 4], [4, 'sus4', 2], [4, 'M', 2]] },
      { id: 'sgRise', w: 3, ch: [[5, 'M', 2], [7, 'M', 2], [9, 'm', 4]] },
      { id: 'sgV', w: 2, ch: [[9, 'm', 4], [4, 'm', 4], [5, 'M', 4], [7, 'M', 4]], next: [9, 5] },
      { id: 'sgV4', w: 3, ch: [[9, 'm', 2], [4, 'm', 2], [5, 'M', 2], [7, 'M', 2]], next: [9, 5] },
      { id: 'sgFate', w: 2, ch: [[5, 'M', 2], [2, 'm', 2], [4, 'sus4', 2], [9, 'm', 2]] },
      { id: 'sgFlow', w: 2, ch: [[9, 'm', 2], [2, 'm', 2], [7, 'M', 2], [0, 'M', 2]], next: [5, 9] },
      { id: 'sgFall', w: 2, ch: [[5, 'M', 2], [7, 'M', 2], [4, 'm', 2], [9, 'm', 2]] },
      { id: 'sgHalf', w: 2, ch: [[9, 'm', 2], [5, 'M', 2], [7, 'M', 2], [4, 'm', 2]] },
      { id: 'sgHome', w: 2, ch: [[9, 'm', 2], [7, 'M', 2], [5, 'M', 2], [9, 'm', 2]] }
    ]
  };
  /* 장르별 명곡 진행 틀 비중(섹션마다 이 확률로 틀로 채운다, 규칙) — 어두운·루프·드론·팡파르 화성은 쓰지 않는다 */
  function idiomP(G, genre) {
    if (G.penta) return 0.85;
    if (G.harm === 'dark') return { battle: 0.4, boss: 0.4, cinematic: 0.3, gameover: 0.35, dungeon: 0.2, horror: 0.15 }[genre] ?? 0.25;   /* v1.25: 어두운 화성도 단조 틀을 쓴다(장조면 틀 없음) */
    const P = { tender: 0.1, ballad: 0.5, emotional: 0.45, pop: 0.4, citypop: 0.4, rpg: 0.4, newage: 0.35, docu: 0.35, lofi: 0.35, menu: 0.3, hiphop: 0.3, corporate: 0.3, vlog: 0.25, anthem: 0.2, casual: 0.15, rock: 0.2, cinematic: 0.15 };
    if (P[genre] !== undefined) return P[genre];
    return ['dark', 'loop', 'drone', 'fanfare'].includes(G.harm) ? 0 : 0.25;   /* 그 밖의 샘플 카테고리(서정·추억·모험…): 샘플 색을 지키며 4곡에 1곡꼴 섹션 */
  }
  /* 부속7이 있는 마디를 남겼으면(🔒) 나머지 섹션도 그 갈래(warm)를 더 자주 쓴다 — 남긴 진행과 색이 이어지게(v1.32, 규칙) */
  function isWarmKeep(keep, mode) {
    return Array.isArray(keep) && keep.some(k => k && Array.isArray(k.ch) && k.ch.some(x => x.c && /^(7|9)$/.test(x.c.q) && (mode === 'minor' ? [0, 9, 2] : [0, 2, 4, 9]).includes(x.c.deg)));
  }
  const WARM = new Set(['rpg', 'ballad', 'emotional', 'pop', 'citypop', 'newage', 'lofi', 'menu', 'nostalgia', 'adventure', 'tender']);
  function idiomSection(r, nBars, role, mode, G, last, genre, ev, warm) {
    if (nBars % 4) return null;
    if (G.harm === 'dark' && mode !== 'minor') return null;
    if (G.penta && mode !== 'minor') return null;
    const all = G.penta ? IDIOMS.saguk : G.harm === 'dark' ? IDIOMS.minor.concat(IDIOMS.dark.filter(x => !x.g || x.g.includes(genre))) : IDIOMS[mode];
    const L = all.filter(x => !x.warm || (ev >= 1 && G.harm !== 'dark')), wm = x => (ev >= 1 && (x.warm || x.id === '43625' || x.id === 'circle7') ? (warm ? 5 : WARM.has(genre) ? 1.6 : 0.5) : 1), I = mode === 'minor' ? 9 : 0, V = mode === 'minor' ? 4 : 7, T = FUNC_NEXT[mode];
    const endKind = role === 'chorus' || last ? 'auth' : role === 'bridge' ? 'half' : (r() < 0.6 ? 'half' : 'auth');
    const starts = role === 'chorus' ? (mode === 'minor' ? [9, 5, 2] : [0, 5, 9]) : role === 'bridge' ? (mode === 'minor' ? [5, 2, 0] : [9, 5, 2, 4]) : (mode === 'minor' ? [9, 2] : [0, 5]);
    const bars = x => x.ch.reduce((a, c) => a + c[2], 0) / 2, end = x => x.ch[x.ch.length - 1];
    const tw = (a, b) => a === b ? 0.4 : ((T[a] || []).find(x => x[0] === b) || [0, 0.1])[1];
    const out = []; let b = 0, prev = null;
    while (b < nBars) {
      const left = nBars - b;
      const ok = L.filter(x => bars(x) <= left && bars(x) % 4 === 0).map(x => {
        const fin = b + bars(x) >= nBars, e = end(x), d0 = x.ch[0][0];
        if (fin && (x.next || (endKind === 'auth' ? e[0] !== I || e[1] !== TRIQ[mode][I] || e[3] !== undefined : e[0] !== V))) return [x, 0];
        if (!fin && x.next === undefined && bars(x) === left) return [x, 0];
        let w = x.w * wm(x) * (prev === null ? (starts.includes(d0) ? 3 : 0.1) : prev.next ? (prev.next.includes(d0) ? 3 : 0) : tw(end(prev)[0], d0));
        if (prev && prev.ch[0][0] === d0 && prev.ch[1][0] === x.ch[1][0]) w *= 3;   /* A A': 앞 틀과 같은 머리(왕도 → 왕도 I 끝) */
        return [x, w];
      }).filter(x => x[1] > 0);
      if (!ok.length) return null;
      const x = pickW(r, ok);
      for (const [deg, q, h, bs] of x.ch) for (let k = 0; k < h; k++) out.push({ deg, q, bass: bs === undefined ? null : bs, idm: 1 });
      prev = x; b += bars(x);
    }
    return out;
  }
  /* 샘플 코드 흐름(코드 순서 4~6개, 서로 다른 2곡 이상 공통)으로 섹션을 채운다.
     화성 리듬(규칙): 8마디 프레이즈는 4개 2·2·2·2 / 5개 2·2·2·1·1 / 6개 2·2·1·1·1·1(Journey's End 형태), 4마디는 4개 1·1·1·1 / 5개 1·1·1·½·½.
     이어 붙일 때 앞 흐름의 끝 코드 → 다음 흐름의 첫 코드가 기능 흐름(FUNC_NEXT)에 맞는 것을 고르고, 섹션 끝 흐름은 종지(끝 코드 I·V)가 맞는 것을 4배로 */
  /* 빌린 색(조 밖 화음 중 같은 으뜸음의 다른 선법에서 빌린 것): 장조 ♭VI·♭VII·♭III·♭II·iv·i, 단조 장3화음 I·IV(도리안)·♭II(나폴리).
     사용자 피드백(B♭장조 벌스 B♭maj7–Cm–G♭maj7–F, 후렴은 밝은 Gm–F–B♭): "밝았다가 울적했다가 섞여서 어색하다, 둘 중 하나만".
     → 곡마다 빌린 색을 쓸지 정하고(게임·무드 30%, 그 밖 12%), 쓰면 후렴·브리지 한 섹션의 마지막 2마디(종지 앞)에만. 나머지는 조 안 화음으로(규칙) */
  const isMaj = q => !q.startsWith('m') && !q.startsWith('dim');
  function borrowed(c, mode) {
    if (mode === 'minor') return ((c.deg === 2 || c.deg === 9 || c.deg === 10) && isMaj(c.q)) || c.deg === 3 || c.deg === 6;
    return ([1, 3, 6, 8, 10].includes(c.deg) && isMaj(c.q)) || ((c.deg === 5 || c.deg === 0) && c.q.startsWith('m'));
  }
  const BORROW_SUB = { major: { 8: [5, 'M'], 10: [7, 'M'], 3: [0, 'M'], 1: [2, 'm'], 6: [5, 'M'], 5: [5, 'M'], 0: [0, 'M'] }, minor: { 2: [2, 'm'], 9: [9, 'm'], 10: [2, 'm'], 3: [4, '7'], 6: [5, 'M'] } };
  function unborrow(halves, mode, keepFrom) {
    return halves.map((c, i) => {
      if (i >= keepFrom || c.idm || !borrowed(c, mode)) return c;
      const [deg, q] = BORROW_SUB[mode][c.deg] || [mode === 'minor' ? 9 : 0, mode === 'minor' ? 'm' : 'M'];
      return { deg, q, bass: null };
    });
  }
  /* 끼워 넣는 목표 화음의 앞 화음(v1.19, 사용자가 짚은 마디 7곳의 공통점 — GRAMMAR §19):
     전조 V7·♭VI–♭VII–I·끝 으뜸화음·브리지 끝처럼 정해진 자리에 넣는 화음이 앞 화음을 보지 않아 셋온음(C→G♭)·반음·3도 위(vi→I)로 들어갈 때 어색했다.
     앞 화음 근음이 목표보다 완전5도(7)·완전4도(5)·온음(2) 위이거나 같은 화음이면 그대로(으뜸 ← V·IV·ii, ♭VI ← ♭III·♭II·♭VII).
     으뜸화음·V는 온음 아래(10: ♭VII→I, IV→V)도, V는 장3화음 ♭VI(1)도, ♭VI는 I(4)·V(11)도 받는다.
     아니면 앞 한 마디를 목표로 가는 화음으로 바꾼다(으뜸 ← V, V ← IV·iv, ♭VI ← I, 전조 V7 ← 새 조 ii·iv) — 규칙 */
  const APPROACH = { tonic: [0, 7, 5, 2, 10], dom: [0, 7, 5, 2, 10], bVI: [0, 7, 5, 2, 4, 11], piv: [0, 7, 5, 2, 10] };
  function approachOK(p, t, kind) {
    const rel = mod12(p.deg - t.deg);
    return APPROACH[kind].includes(rel) || (kind === 'dom' && rel === 1 && isMaj(p.q));
  }
  function approachChord(t, kind, mode) {
    if (kind === 'tonic') return { deg: mod12(t.deg + 7), q: mode === 'minor' ? '7' : 'M', bass: null };
    if (kind === 'bVI') return { deg: mod12(t.deg + 4), q: 'M', bass: null };
    if (kind === 'piv') return mode === 'minor' ? { deg: mod12(t.deg + 10), q: 'm', bass: null } : { deg: mod12(t.deg + 7), q: 'm7', bass: null };
    return { deg: mod12(t.deg + 10), q: mode === 'minor' ? 'm' : 'M', bass: null };
  }
  /* halves[i]가 목표의 첫 반마디. 앞 화음이 어색하면 바로 앞 한 마디(같은 화음인 반마디 최대 2칸)를 바꾼다. 바꿨으면 true */
  function fixApproach(halves, i, kind, mode) {
    if (i <= 0) return false;
    const p = halves[i - 1], t = halves[i];
    if (approachOK(p, t, kind)) return false;
    const a = approachChord(t, kind, mode);
    for (let j = i - 1, k = 0; j >= 0 && k < 2 && halves[j].deg === p.deg && halves[j].q === p.q; j--, k++) halves[j] = a;
    return true;
  }
  const FLOW_RHY = { 8: { 4: [2, 2, 2, 2], 5: [2, 2, 2, 1, 1], 6: [2, 2, 1, 1, 1, 1] }, 4: { 4: [1, 1, 1, 1], 5: [1, 1, 1, 0.5, 0.5] } };
  function styleSection(r, nBars, role, mode, G, sty, last, allow) {
    let FL = ((sty.chord_flows || {})[mode] || []).map(([p, n]) => [p.split(' '), n]);
    /* 단조 곡인데 샘플 단조 흐름이 없으면(서정 판타지: 샘플 모두 장조) 장조 흐름 중 vi·IV·ii로 시작하는 것을 그대로 쓴다 —
       도수가 나란한조 장조 기준이라 장조의 vi–V–IV… 는 곧 단조의 i–VII–VI… (Journey's End 둘째 단락 Bm–A–F#m–G) */
    const borrowedMinor = mode === 'minor' && FL.length < 3;
    if (borrowedMinor) FL = (((sty.chord_flows || {}).major) || []).filter(([p]) => /^(9:m|5:M|2:m)/.test(p)).map(([p, n]) => [p.split(' '), n]);
    const bIdx = p => p.map((t, i) => borrowed(parseTok(t), mode) ? i : -1).filter(i => i >= 0);
    if (FL.length < 3) return null;
    const T = funcTable(mode, sty), I = mode === 'minor' ? 9 : 0, V = mode === 'minor' ? 4 : 7, IV = mode === 'minor' ? 2 : 5;
    const endKind = role === 'chorus' || last ? 'auth' : role === 'bridge' ? 'half' : (r() < 0.5 ? 'half' : 'auth');
    const starts = role === 'chorus' ? (mode === 'minor' ? [9, 5, 2] : [0, 5, 9]) : (mode === 'minor' ? [9, 5] : [0, 9]);
    const slow = G.harm === 'airy' || G.harm === 'drone' || G.tempo[1] < 100;
    const tw = (a, b) => a === b ? 0.3 : ((T[a] || []).find(x => x[0] === b) || [0, 0.08])[1];
    const out = []; let prev = null, first = null, b = 0;
    while (b < nBars) {
      const left = nBars - b, pl = left >= 8 && (slow || r() < 0.5) ? 8 : Math.min(4, left), fin = b + pl >= nBars;
      const ok = FL.filter(([p]) => FLOW_RHY[pl === 8 ? 8 : 4][p.length] && (!bIdx(p).length || (allow && fin && bIdx(p).every(i => i >= p.length - 3))));
      if (!ok.length) return null;
      let f;
      if (first && first[1] === pl && !fin && r() < 0.4) f = first[0];   /* 같은 흐름 되풀이(A A') */
      else {
        f = pickW(r, ok.map(([p, n]) => {
          const d0 = parseTok(p[0]).deg, dl = parseTok(p[p.length - 1]).deg;
          let w = n * (prev === null ? (starts.includes(d0) ? 3 : 0.5) : tw(prev, d0));
          if (fin) w *= (endKind === 'half' ? dl === V || (borrowedMinor && dl === 7) : dl === I) ? 8 : (dl === I || dl === V || (borrowedMinor && (dl === 7 || dl === 0)) ? 0.5 : 0.02);   /* 섹션 끝은 거의 늘 I·V로(장조 흐름을 빌린 단조는 VII도 반종지) */
          return [p, w];
        }));
        if (!first) first = [f, pl];
      }
      const rhy = (FLOW_RHY[pl === 8 ? 8 : 4][f.length]).map(x => x * pl / (pl === 8 ? 8 : 4));
      f.forEach((t, i) => { const c = parseTok(t), h = Math.max(1, Math.round(rhy[i] * 2)); for (let k = 0; k < h; k++) out.push(c); });
      prev = parseTok(f[f.length - 1]).deg; b += pl;
    }
    return out.slice(0, nBars * 2);
  }
  /* 3화음 → 카테고리 색: 샘플 카테고리는 샘플에서 그 도수가 실제로 울린 성질 비율(quality_by_deg), 아니면 COLOR 팔레트. 섹션 안 같은 화음은 같은 색 */
  function colorTriads(r, halves, harm, mode, sty) {
    const pal = harm === 'jazzy' || harm === 'airy' ? COLOR.jazzy : harm === 'dark' || harm === 'rock' || harm === 'loop' ? COLOR.dark : COLOR.plain;
    const QD = sty && sty.quality_by_deg, pick = {};
    return halves.map(c => {
      if (c.bass || !['M', 'm'].includes(c.q)) return c;
      const k = c.deg + c.q;
      if (!pick[k]) {
        let opts = null;
        /* v1.29: △7은 7음이 조 안에 있는 자리(I·IV, 빌린 ♭II·♭III·♭VI·♭VII)에만 — 샘플 통계(오디오 추정)를 따라 V·II·III·VI에 △7이 붙던 것(G△7→C)을 막는다 */
        if (QD && QD[c.deg]) opts = Object.entries(QD[c.deg]).filter(([q]) => (c.q === 'M' ? ['M', 'M7', 'add9', '6'] : ['m', 'm7']).includes(q) && !(q === 'M7' && !DIATONIC.has(mod12(c.deg + 11))));
        if (!opts || !opts.length) opts = SIMPLE[c.deg] === c.q && pal[c.deg] ? pal[c.deg] : [[c.q, 1]];
        pick[k] = pickW(r, opts);
      }
      return { deg: c.deg, q: pick[k], bass: null, idm: c.idm };
    }).map((c, i, a) => {
      /* sus4는 3음으로 풀어야 한다(4→3 해결): 같은 코드가 이어지는 마지막 반마디, 혼자인 반마디는 V7(또는 3화음)로 */
      if (!['sus4', '7sus4'].includes(c.q)) return c;
      const nx = a[i + 1], pv = a[i - 1], same = x => x && x.deg === c.deg && x.q === c.q;
      if (same(nx)) return c;
      if (!same(pv)) return { deg: c.deg, q: c.deg === 7 || c.deg === 4 ? '7' : 'M', bass: null };
      return { deg: c.deg, q: c.q === '7sus4' || c.deg === 7 ? '7' : 'M', bass: null };
    });
  }
  function transformProg(r, toks, harm) {
    let t = toks.map(parseTok);
    if (harm === 'jazzy') t = t.map(c => {
      const o = Object.assign({}, c);
      if (c.q === 'M' && (c.deg === 0 || c.deg === 5) && r() < 0.75) o.q = 'M7';
      else if (c.q === 'M' && c.deg === 7 && r() < 0.6) o.q = r() < 0.5 ? '7sus4' : '9';
      else if (c.q === 'm' && r() < 0.8) o.q = r() < 0.4 ? 'm9' : 'm7';
      return o;
    });
    if (harm === 'airy' || harm === 'drone') {
      t = t.map(c => { const o = Object.assign({}, c);
        if (c.q === 'M' && r() < 0.55) o.q = r() < 0.7 ? 'add9' : 'sus2';
        else if (c.q === 'm' && r() < 0.5) o.q = r() < 0.5 ? 'm7' : 'madd9';
        else if (c.q === '7' || c.q === '9') o.q = 'sus4';
        o.bass = (harm === 'drone') ? null : o.bass; return o; });
      const span = harm === 'drone' ? 4 : 2;   /* 반마디 토큰 → 1마디(뉴에이지)·2마디(앰비언트) 단위로 느리게 */
      t = t.map((c, i) => (harm === 'airy' && r() < 0.3) ? c : t[i - (i % span)]);
    }
    if (harm === 'dark') {
      /* 어두운 화성(규칙): 단조 곡에서 i로 가는 v(3도 위 단화음, 상대 장조 기준 deg 4)를 V7(화성단음계)로, 7화음은 3화음으로 */
      t = t.map((c, i) => { const o = Object.assign({}, c), nx = t[i + 1];
        if (['M7', 'add9', '6', 'M9'].includes(c.q)) o.q = 'M'; else if (['m9', 'madd9', 'm6'].includes(c.q)) o.q = 'm';
        if (c.deg === 4 && c.q.startsWith('m') && (!nx || nx.deg === 9 || nx.deg === 4) && r() < 0.8) { o.q = '7'; o.bass = null; }
        return o; });
    }
    if (harm === 'fanfare') {
      /* 팡파르 화성(규칙): 3화음만, 같은 V 두 칸이면 앞쪽을 sus4로(4→3 해결) */
      t = t.map((c, i) => { const o = Object.assign({}, c, { q: c.q.startsWith('m') ? 'm' : (c.q === '7' ? '7' : 'M'), bass: null });
        if (c.deg === 7 && t[i + 1] && t[i + 1].deg === 7 && i % 2 === 0) o.q = 'sus4'; return o; });
    }
    if (harm === 'rock') {
      /* 록 화성(규칙): 7·9화음을 3화음으로(파워코드 느낌), 2도·3도 단화음은 그대로, 같은 V 두 칸의 뒤쪽 25%는 ♭VII(믹솔리디안 색) */
      const strip = { M7: 'M', add9: 'M', '6': 'M', m7: 'm', m9: 'm', madd9: 'm', m6: 'm', M9: 'M', '9': '7', '11': '7', '13': '7' };
      t = t.map((c, i) => { const o = Object.assign({}, c, { q: strip[c.q] || c.q });
        if (c.deg === 7 && c.q === 'M' && t[i - 1] && t[i - 1].deg === 7 && i % 2 === 1 && r() < 0.25) { o.deg = 10; o.q = 'M'; o.bass = null; }
        return o; });
    }
    if (harm === 'emo') {
      /* 아련한 화성(규칙): I→add9, IV→M7·add9, vi→m7, 연속 V의 앞쪽→sus4(4→3 해결), iii 다음 vi면 iii→III7(부속 딸림),
         I·V로 가는 IV 두 칸의 뒤쪽→iv(빌려온 단조 IV) */
      t = t.map((c, i) => {
        const o = Object.assign({}, c), nx = t[i + 1];
        if (c.q === 'M' && c.deg === 0 && r() < 0.4) o.q = 'add9';
        else if (c.q === 'M' && c.deg === 5) { const x = r(); if (x < 0.35) o.q = 'M7'; else if (x < 0.5) o.q = 'add9'; }
        else if (c.q === 'm' && c.deg === 9 && r() < 0.3) o.q = 'm7';
        else if (c.q === 'M' && c.deg === 7 && nx && nx.deg === 7 && nx.q === 'M' && (i % 2 === 0) && r() < 0.4) o.q = 'sus4';
        else if (c.q === 'm' && c.deg === 4 && nx && nx.deg === 9 && r() < 0.4) { o.q = '7'; o.bass = null; }
        return o;
      });
      t = t.map((c, i) => { const pv = t[i - 1], nx = t[i + 1];
        if (c.deg === 5 && pv && pv.deg === 5 && (i % 2 === 1) && nx && (nx.deg === 0 || nx.deg === 7) && r() < 0.3) return Object.assign({}, c, { q: 'm', bass: null });
        return c; });
    }
    if (harm === 'loop') { const L = Math.min(8, t.length); t = t.map((c, i) => t[(i % L) - ((i % L) % 2)]); }
    return t;
  }
  /* ── 프레이즈 종지: 8마디 창의 끝(구간 끝 = 'end', 16마디 구간의 8마디째 = 'mid') 마지막 2마디(반마디 4개)를
     실측 종지 공식으로 바꾼다. 공식 출처도 참고 비중대로: 코드표 섹션 끝 2코드(한국·일본, 반마디 2개씩으로 펼침) 또는
     실측 8마디 창 끝 반마디 4개(일본 RWC·중국·퍼블릭 도메인). 장·단조별로 따로 모은 통계를 쓴다.
     이어짐 가중(규칙): 공식 첫 코드가 원래 그 자리 코드와 같으면 ×3, 구간에 이미 나온 코드면 ×1.5 */
  function applyCadences(r, toks, nBars, role, mode, simple) {
    const st = S(), out = toks.slice(), md = mode === 'minor' ? 'minor' : 'major';
    const ends = [];
    if (!simple) for (let b = 8; b < nBars; b += 8) ends.push([b, 'mid']);   /* 심플 코드: 섹션 끝에서만 종지(반복 진행을 끊지 않게) */
    if (nBars >= 4) ends.push([nBars, 'end']);
    const roles = (ROLE_FALLBACK[role] || ['verse']);
    const listFor = (table, keyOf) => { for (const ro of roles) { const v = (table || {})[keyOf(ro)]; if (v && v.length >= 3) return v; } return null; };
    for (const [e, kind] of ends) {
      const pos = e * 2 - 4, seen = new Set(out.slice(0, pos).map(t => t.split(':')[0]));
      let pool = null;
      if (kind === 'end' && r() < st.loopShare) {
        const L = listFor(st.section_endings, ro => ro + '_' + md);
        if (L) pool = L.map(([f, n]) => { const [a, b] = f.split(' '); return [[a, a, b, b], n]; });
      }
      if (!pool) {
        const L = listFor(st.cadence_formulas, ro => ro + '_' + kind + '_' + md) || (st.cadence_formulas || {})['any_' + md];
        if (L) pool = L.map(([f, n]) => [f.split(' '), n]);
      }
      if (simple && pool) pool = pool.filter(([f]) => f.every(t => isSimpleTok(t) || (md === 'minor' && t === '4:7')));
      if (!pool || !pool.length) continue;
      const w = pool.map(([f, n]) => [f, n * (f[0] === out[pos] ? 3 : seen.has(f[0].split(':')[0]) ? 1.5 : 1)]);
      const f = pickW(r, w);
      for (let k = 0; k < 4; k++) out[pos + k] = f[k];
    }
    return out;
  }
  /* 끝이 으뜸화음인 섹션을 반종지로(v1.29): 끝 으뜸화음이 2마디면 마지막 한 마디만, 한 마디 이하면 그 자리를 V(단조 V7)로.
     바로 앞이 반마디 V면 그 앞 화음을 늘리고(ii· V· | I → ii | V), 한 마디 V면 버금딸림으로 바꾼다(V | I → IV | V) */
  function openEnding(h0, mode) {
    const TON = mode === 'minor' ? 9 : 0, V = mode === 'minor' ? 4 : 7, n = h0.length;
    if (n < 4 || h0[n - 1].deg !== TON) return h0;
    const h = h0.slice();
    let st = n - 1; while (st > 0 && h[st - 1].deg === TON && n - st < 4) st--;
    const from = n - st > 2 ? n - 2 : st;
    for (let i = from; i < n; i++) h[i] = { deg: V, q: mode === 'minor' ? '7' : 'M', bass: null };
    let k = 0; while (from - 1 - k >= 0 && h[from - 1 - k].deg === V && k < 2) k++;
    if (k === 1 && from - 2 >= 0 && h[from - 2].deg !== V) h[from - 1] = h[from - 2];
    else if (k >= 1) for (let j = 1; j <= k; j++) h[from - j] = mode === 'minor' ? { deg: 2, q: 'm', bass: null } : { deg: 5, q: 'M', bass: null };
    else fixApproach(h, from, 'dom', mode);
    return h;
  }
  function planHarmony(r0, form, opt, G) {
    const st = S(), byL = {}, srcL = {};
    const need = {}, roleOf = {};
    for (const s of form.secs) { need[s.L] = Math.max(need[s.L] || 0, s.n); if (!roleOf[s.L]) roleOf[s.L] = s.role; }
    const melodic = Object.keys(need).filter(L => MELODIC.has(roleOf[L]));
    for (const L of melodic) {
      /* 섹션 종류마다 따로 뽑은 난수(v1.17): 한 섹션만 다시 만들어도 다른 섹션 코드는 그대로 */
      const r = opt.rngH ? opt.rngH(L) : r0;
      const nHalf = need[L] * 2, role = roleOf[L];
      const loops = progPool(st.section_loops, role, opt.mode), progs = progPool(st.section_progressions, role, opt.mode);
      let toks = null;
      /* 샘플이 적어(진행 목록 없음) 코드 이동 통계만 있는 샘플 카테고리: 샘플 비중만큼 그 샘플의 코드 이동으로 진행을 만든다 */
      const sty = opt.style && STY()[opt.style.id], simple = opt.harmony !== 'stats';
      if (opt.harmony === 'color') {
        if (opt.mixL === undefined && G.harm === 'anthem') opt.mixL = melodic.find(x => roleOf[x] === 'chorus') || null;   /* 웅장한 환희: 빌린 색은 후렴 끝(♭VI–♭VII–I)에 */
        if (opt.mixL === undefined) {
          const cand = melodic.filter(x => roleOf[x] === 'chorus' || roleOf[x] === 'bridge');
          opt.mixL = cand.length && r0() < (G.group === 'game' || G.group === 'mood' ? 0.3 : 0.12) ? cand[Math.floor(r0() * cand.length)] : null;
        }
        const allow = opt.mixL === L;
        /* v1.15 기본: 샘플 카테고리는 샘플 비중만큼 샘플 마디 프레이즈를 통째로, 나머지는 교회 화성 규칙(샘플 코드 이동으로 가중) */
        const isLast = L === form.secs.filter(s => MELODIC.has(s.role)).slice(-1)[0].L;
        /* 원곡 진행(v1.21): 레퍼런스 곡을 골랐으면 그 곡의 이 역할 구간을 그대로 — 빌린 색 정리·색 입히기·종지 고치기를 하지 않는다 */
        if (opt.refSong) { const hc = copySection(r, opt.refSong, need[L], role); if (hc) { srcL[L] = 'copy'; byL[L] = hc; continue; } }
        /* 명곡 진행 틀(v1.20): 장르 비중만큼 먼저 틀로, 아니면 샘플 프레이즈(샘플 비중), 아니면 교회 화성 규칙 */
        let h = r() < (opt.warm ? Math.max(0.75, idiomP(G, opt.genre)) : idiomP(G, opt.genre)) ? idiomSection(r, need[L], role, opt.mode, G, isLast, opt.genre, opt.ev, opt.warm) : null;
        srcL[L] = h ? 'idiom' : 'style';
        if (!h) h = sty && r() < opt.style.w ? styleSection(r, need[L], role, opt.mode, G, sty, isLast, allow) : null;
        if (!h) srcL[L] = 'church';
        if (!h) h = churchSection(r, need[L], role, opt.mode, G, sty, isLast, allow);
        h = unborrow(h, opt.mode, allow ? need[L] * 2 - (G.harm === 'anthem' ? 6 : 4) : Infinity);   /* 허용된 섹션도 마지막 2마디 밖의 빌린 색은 조 안 화음으로 */
        /* 웅장한 환희(규칙): 장조 후렴의 65%는 끝 세 마디를 ♭VI | ♭VII | I(C장조 A♭ | B♭ | C)로 — '이겨 낸' 느낌의 영화·행사음악 종지 */
        if (G.harm === 'anthem' && role === 'chorus' && opt.mode === 'major' && need[L] >= 4 && r() < 0.65) {
          const n = h.length; h[n - 6] = h[n - 5] = { deg: 8, q: 'M', bass: null }; h[n - 4] = h[n - 3] = { deg: 10, q: 'M', bass: null }; h[n - 2] = h[n - 1] = { deg: 0, q: 'M', bass: null };
        }
        /* 장조의 빌린 ♭VI(어느 경로든): 앞 화음이 ii·iii·vi면 I로(C장조 Dm→A♭ 셋온음, Am→A♭ 반음 대신 C→A♭) */
        if (opt.mode === 'major') for (let i = 1; i < h.length; i++) if (h[i].deg === 8 && isMaj(h[i].q) && h[i - 1].deg !== 8) fixApproach(h, i, 'bVI', opt.mode);

        /* ♭VII → V 색(style.json flat7, 규칙): Journey's End처럼 4마디 프레이즈의 셋째 마디 버금딸림(IV·ii·iii)을 ♭VII로 바꿔 V로 떨어지게
           (D장조 … F#m | C | A) — 빌린 색이지만 늘 V로 풀리고 프레이즈마다 같은 자리라 '섞인' 느낌이 아니라 곡의 색이 된다 */
        const f7 = sty && sty.meta && sty.meta.flat7;
        if (f7 && opt.mode === 'major') for (let b = 2; b + 1 < need[L]; b += 4) {
          const c = h[2 * b], nx = h[2 * b + 2];
          const pvc = h[2 * b - 1], led = pvc && /^(7|9|13)$/.test(pvc.q) && mod12(c.deg - pvc.deg) === 5;   /* v1.29: 부속7(VI7→ii)이 향하던 화음은 그대로 */
          if (c && nx && !led && [5, 2, 4].includes(c.deg) && nx.deg === 7 && h[2 * b + 1].deg === c.deg && r() < f7) h[2 * b] = h[2 * b + 1] = { deg: 10, q: 'M', bass: null };
        }
        h = colorTriads(r, h, G.harm, opt.mode, sty);
        if (opt.dreamy) h = h.map(c => (c.q === 'M' && (c.deg === 0 || c.deg === 5) && r() < 0.45) ? Object.assign({}, c, { q: c.deg === 5 ? 'M7' : 'add9' }) : c);
        byL[L] = fixChromatic(h, opt.mode, srcL[L] === 'style' || G.harm === 'anthem' || !!f7);   /* 웅장한 환희의 ♭VI는 끝 세 마디 — 빌린 색은 이미 unborrow가 정리 */
        continue;
      }
      /* 샘플 카테고리: 샘플 비중만큼 샘플에서 — 2곡 이상 공통 진행이 이 역할(조성)에 있으면 그 진행, 없으면 샘플 코드 이동(마르코프) */
      if (sty && r() < opt.style.w) {
        const okP = p => { const tk = p.split(' '); return opt.mode === 'minor' ? tk.includes('9:m') || tk.includes('9:m7') : tk.some(x => x.startsWith('0:')); };
        const SP = sty.section_progressions || {};
        const pool = ((SP[role] || []).concat(role === 'chorus' || role === 'verse' ? [] : (SP.verse || []))).filter(([p]) => okP(p));
        if (pool.length && r() < 0.5) { const p1 = pickW(r, pool).split(' '); toks = []; while (toks.length < nHalf) toks.push(...p1); toks = toks.slice(0, nHalf); srcL[L] = 'style'; }
        else if (sty.chord_bigram && sty.chord_bigram.length >= 4) { toks = markovProg(r, nHalf, opt.mode, sty, styleLens(sty)); srcL[L] = 'style'; }
      }
      /* 심플 코드: 샘플 카테고리가 아니면 머니코드 계열 루프만 */
      if (!toks && simple) { toks = simpleHalves(r, pickW(r, simpleLoops(st, role, opt.mode)), nHalf); srcL[L] = 'simple'; }
      if (!toks && r() < 0.9) {
        /* 출처 고르기: 참고 비중에 따라 코드표 루프(한국·일본) 또는 실측 진행(일본·중국) */
        const useLoop = loops.length && (!progs.length || r() < st.loopShare);
        if (useLoop) { toks = loopToHalves(r, pickW(r, loops).split(' '), nHalf); srcL[L] = 'loop'; }
        else if (progs.length) { const p1 = pickW(r, progs).split(' '); toks = []; while (toks.length < nHalf) toks.push(...p1); toks = toks.slice(0, nHalf); srcL[L] = 'prog'; }
      }
      if (!toks) { toks = markovProg(r, nHalf, opt.mode); srcL[L] = 'markov'; }
      toks = applyCadences(r, toks, need[L], role, opt.mode, simple);
      byL[L] = srcL[L] === 'style' ? toks.map(parseTok) : transformProg(r, toks, G.harm);   /* 샘플 코드 색(7화음 등)은 그대로 */
      if (opt.dreamy) byL[L] = byL[L].map(c => (c.q === 'M' && (c.deg === 0 || c.deg === 5) && r() < 0.45) ? Object.assign({}, c, { q: c.deg === 5 ? 'M7' : 'add9' }) : (c.q === 'm' && c.deg === 9 && r() < 0.35 ? Object.assign({}, c, { q: 'm7' }) : c));
      if (opt.harmony === 'simple' || opt.harmony === 'simple7') byL[L] = byL[L].map((c, i, a) => simplifyChord(c, a[i + 1], opt.mode, a[i - 1], opt.harmony === 'simple7'));
      else if (opt.harmony === 'color') byL[L] = fixChromatic(colorize(r, srcL[L] === 'style' ? byL[L] : toks.map(parseTok), G.harm, opt.mode), opt.mode);
      else byL[L] = fixChromatic(byL[L], opt.mode);   /* 다채롭게(실측 진행)도 흐름 없는 조 밖 코드는 정리 */
    }
    /* v1.29(규칙 — GRAMMAR §26): 섹션 끝을 열어 둔다. 실측에서 벌스가 으뜸화음으로 끝나는 비율은 한국 17%·일본 25%(장조)인데
       규칙 진행은 41~47%, 프리코러스는 53~64%였다 — 섹션마다 마침표가 찍혀 다음 섹션으로 끌려가지 않았다.
       프리코러스는 항상, 벌스는 55%를 반종지(…V)로 바꾼다. 원곡 진행(copy)·마지막 선율 섹션·어두운/드론/루프 화성의 벌스는 그대로 */
    if (opt.harmony === 'color') {
      const lastL = form.secs.filter(s => MELODIC.has(s.role)).slice(-1)[0].L;
      for (const L of melodic) {
        if (!byL[L] || srcL[L] === 'copy' || L === lastL || G.harm === 'drone') continue;
        if (roleOf[L] === 'pre') byL[L] = openEnding(byL[L], opt.mode);
        else if (roleOf[L] === 'verse' && !['dark', 'loop', 'fanfare'].includes(G.harm)) {
          const rv = mulberry32((Math.floor((opt.rngH ? opt.rngH(L) : r0)() * 4294967296) ^ 0x51ed270b) >>> 0);
          if (rv() < 0.55) byL[L] = openEnding(byL[L], opt.mode);
        }
      }
    }
    const simpleH = opt.harmony === 'simple' || opt.harmony === 'simple7', sev = opt.harmony === 'simple7' || (opt.harmony === 'color' && (G.harm === 'jazzy' || G.harm === 'airy'));
    const tonicTok = opt.mode === 'minor' ? { deg: 9, q: sev || (!simpleH && (G.harm === 'airy' || G.harm === 'drone')) ? 'm7' : 'm', bass: null } : { deg: 0, q: sev ? 'M7' : simpleH ? 'M' : G.harm === 'jazzy' ? 'M7' : (G.harm === 'airy' || G.harm === 'drone' ? 'add9' : 'M'), bass: null };
    const chorusL = melodic.find(L => roleOf[L] === 'chorus') || melodic[0];
    const verseL = melodic.find(L => roleOf[L] === 'verse') || melodic[0];
    for (const s of form.secs) {
      let t;
      if (byL[s.L]) t = byL[s.L].slice(0, s.n * 2);
      else if (s.role === 'intro' || s.role === 'inst') { const src = byL[s.L === 'x' ? verseL : chorusL] || byL[chorusL]; t = []; while (t.length < s.n * 2) t.push(...src); t = t.slice(src.length >= s.n * 2 && s.role === 'intro' ? src.length - s.n * 2 : 0).slice(0, s.n * 2); }
      else { const src = byL[chorusL]; t = []; while (t.length < s.n * 2) t.push(...src); t = t.slice(0, s.n * 2); t[t.length - 1] = t[t.length - 2] = tonicTok; }
      /* 브리지 끝은 V(반종지) — 다음 후렴 I로 끌려가게(v1.19). 프리코러스 코드를 빌려 쓰는 브리지(같은 글자)도 이 자리에서 고친다.
         빌린 색이 허용된 브리지의 ♭VII 끝(장조 10, 단조 VII 7)은 그대로. 전조 바로 앞이면 전조 V7이 맡는다 */
      const nx = form.secs[form.secs.indexOf(s) + 1];
      if (opt.harmony === 'color' && s.role === 'bridge' && t.length >= 4 && !(nx && nx.shift) && srcL[s.L] !== 'copy') {
        t = t.slice(); const V = opt.mode === 'minor' ? 4 : 7, n = t.length;
        const endOK = t[n - 1].deg === V || (opt.mixL === s.L && t[n - 1].deg === (opt.mode === 'minor' ? 7 : 10));
        if (!endOK) t[n - 2] = t[n - 1] = { deg: V, q: opt.mode === 'minor' ? '7' : 'M', bass: null };
        let st = n - 1; while (st > 0 && t[st - 1].deg === t[n - 1].deg && t[st - 1].q === t[n - 1].q) st--;
        if (t[st].deg === V) fixApproach(t, st, 'dom', opt.mode);
      }
      s.half = t;
    }
    /* 곡 끝 으뜸화음(아웃트로·마지막 섹션): 앞 화음은 V·IV·♭VII(단조 V7·iv·VII)만 — vi→I 같은 3도 위 끝은 V로 */
    const lastS = form.secs[form.secs.length - 1], lt = lastS.half.slice();
    let ls = lt.length - 1; while (ls > 0 && lt[ls - 1].deg === lt[lt.length - 1].deg && lt[ls - 1].q === lt[lt.length - 1].q) ls--;
    if (opt.harmony === 'color' && lt[ls].deg === (opt.mode === 'minor' ? 9 : 0) && ls > 0) {
      const bad = mod12(lt[ls - 1].deg - lt[ls].deg) === 2;   /* ii→I는 끝맺음으론 약하다 — 끝은 V·IV·♭VII만 */
      if (bad) { lt[ls - 1] = approachChord(lt[ls], 'tonic', opt.mode); if (ls > 1 && lt[ls - 2].deg === mod12(lt[ls].deg + 2)) lt[ls - 2] = lt[ls - 1]; }
      else fixApproach(lt, ls, 'tonic', opt.mode);
      lastS.half = lt;
    }
    /* 반마디 토큰 → 코드 구간(같은 코드 합치기) */
    const chords = [];
    for (const s of form.secs) s.half.forEach((c, i) => {
      const t = (s.b0 * 2 + i) * 8, L = chords[chords.length - 1];
      if (L && tokStr(L.c) === tokStr(c) && L.sec === s) L.d += 8; else chords.push({ t, d: 8, c, sec: s });
    });
    return { byL, chords, srcL, chorusL };
  }

  /* ── 멜로디 ── */
  /* 멜로디 보정 계수: 자료별로 생성 결과가 실측 비율(반음 진행·같은 음 반복·강박 코드톤)에 맞도록 찾은 값(tools/test.js로 측정)을
     멜로디 통계 비중(일본·중국)으로 섞는다. 한국 자료에는 멜로디가 없다 */
  const MEL_CAL = { cn: { semi: 4.0, rep: 0.5, ctOn: 2.0, ctOff: 0.6 }, jp: { semi: 2.0, rep: 0.6, ctOn: 1.4, ctOff: 0.8 }, pd: { semi: 1.75, rep: 0.55, ctOn: 2.2, ctOff: 0.55 } };
  function melCal(st, k) {
    const w = st.weights; let num = 0, den = 0;
    for (const c of ['jp', 'cn', 'pd']) if (w[c]) { num += MEL_CAL[c][k] * w[c]; den += w[c]; }
    return den > 0 ? num / den : MEL_CAL.cn[k];
  }
  function statW(obj) { const o = {}; let s = 0; for (const k in obj) s += obj[k]; for (const k in obj) o[k] = obj[k] / s; return o; }
  const DIATONIC = new Set([0, 2, 4, 5, 7, 9, 11]), PENTA = new Set([0, 2, 4, 7, 9]);   /* PENTA: 5음 음계(단조면 라·도·레·미·솔 — 국악 계면조·평조에 가까운 틀) */
  let SCALE = DIATONIC;   /* 나란한조 장조 기준 온음계(자연단음계와 같은 음들) */
  /* 몰아치는 리듬(v1.25, 규칙 — GRAMMAR §24): 전투·보스 멜로디. 샘플 통계(오디오에서 뽑은 선율)는 빽빽한 관현악에서 음을 많이 놓쳐
     전투 마디당 1.7~2.2음으로 나왔고, 그대로 쓰면 "멜로디가 나오다 말다"(사용자). 8분음표로 달리는 마디·3+3+2·갤럽·16분 달음질을
     어휘에 섞고(share), 목표 밀도의 바닥(npb)을 둔다. 강박 코드톤·박자 사이 짧은 경과음 규칙은 그대로 */
  const DRIVE_RHY = [
    [[[0, 2], [2, 2], [4, 2], [6, 2], [8, 2], [10, 2], [12, 2], [14, 2]], 3],
    [[[0, 3], [3, 3], [6, 2], [8, 2], [10, 2], [12, 2], [14, 2]], 3],
    [[[0, 4], [4, 2], [6, 2], [8, 4], [12, 2], [14, 2]], 3],
    [[[0, 2], [2, 1], [3, 1], [4, 2], [6, 1], [7, 1], [8, 2], [10, 2], [12, 4]], 2],
    [[[0, 6], [6, 2], [8, 2], [10, 2], [12, 2], [14, 2]], 2],
    [[[0, 2], [2, 4], [6, 2], [8, 2], [10, 4], [14, 2]], 2],
    [[[0, 1], [1, 1], [2, 1], [3, 1], [4, 4], [8, 8]], 1],
    [[[0, 2], [2, 2], [4, 2], [6, 2], [8, 8]], 2],
    [[[0, 3], [3, 3], [6, 4], [10, 2], [12, 4]], 2],
    [[[0, 4], [4, 4], [8, 2], [10, 2], [12, 2], [14, 2]], 2]
  ];
  function makeMelodyModel(G, strict) {
    const st = S(), cnR = st.cnRepeat, R = st.repeat;
    /* 반복 확률은 중국(POP909)에 맞춰 보정한 값을 섞인 실측의 비율만큼 조정한다 */
    const ratio = (a, b) => (a && b ? a / b : 1);
    return {
      p4: clamp(0.30 * ratio(R.lag4_rhythm, cnR.lag4_rhythm), 0.15, 0.55),
      p2: clamp(0.15 * ratio(R.lag2_rhythm, cnR.lag2_rhythm), 0.08, 0.3),
      varyBar: clamp(0.32 * ratio(1 - R.same_letter_bar_exact, 1 - cnR.same_letter_bar_exact), 0.15, 0.5),
      varyLast: clamp(R.same_letter_last_bar_changed || 0.59, 0.3, 0.8),
      /* 반음 진행·같은 음 반복: 실측 비율에 맞추는 보정 계수(중국 기준 보정값 × 섞인 실측/중국 실측) */
      strict,
      /* 코드톤 모드: 코드톤끼리는 3~5반음 간격이 많아 실측 음정 분포(2도 위주)를 그대로 쓰면 같은 음 반복이 40%를 넘는다.
         음정 가중 지수를 낮추고 같은 음 가중을 줄여 실측 같은 음 반복(약 23%)에 맞춘다(규칙, tools/test.js로 측정) */
      semiBoost: strict ? 1 : melCal(st, 'semi'), repW: strict ? 0.28 : melCal(st, 'rep'), ivExp: strict ? 0.6 : 0.85,
      ctOn: melCal(st, 'ctOn'), ctOff: melCal(st, 'ctOff'),
      ivW: statW(st.interval), degS: statW(st.degree_strong), degW: statW(st.degree_weak), fin: statW(st.phrase_final_degree),
      first: Object.entries(st.phrase_first_onset16).map(([k, v]) => [+k, v]),
      /* 마디 리듬 어휘: 상위 패턴만 담았으므로(꼬리의 촘촘한 패턴 누락) 가중치를 기울여 평균 음 수를 실측 마디당 음 수에 맞춘다.
         뉴에이지·앰비언트는 목표 밀도를 sparse만큼 낮춘다 */
      rhy: R => {
        const key = st.bar_rhythms[R + '_' + G.rhyT] ? R + '_' + G.rhyT : 'A_' + G.rhyT;
        let pool = st.bar_rhythms[key], target = (st.notes_per_bar[key] || 4.5) * (1 - G.sparse);
        if (G.drive) {   /* 몰아치는 리듬을 어휘의 share만큼 섞고 목표 밀도 바닥을 둔다 */
          const tot = pool.reduce((a, [, n]) => a + n, 0), dt = DRIVE_RHY.reduce((a, [, n]) => a + n, 0), k = tot * G.drive.share / (1 - G.drive.share) / dt;
          pool = pool.map(([p, n]) => [p, n]).concat(DRIVE_RHY.map(([p, n]) => [p, n * k])); target = Math.max(target, G.drive.npb);
        }
        const mean = b => { let sw = 0, sl = 0; for (const [p, n] of pool) { const w = n * Math.exp(b * p.length); sw += w; sl += w * p.length; } return sl / sw; };
        let lo = -3, hi = 3; for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (mean(mid) < target) lo = mid; else hi = mid; }
        const b = (lo + hi) / 2; return pool.map(([p, n]) => [p, n * Math.exp(b * p.length)]);
      }
    };
  }
  /* 한 문자(섹션 유형)의 멜로디를 작곡: 리듬 → 대구 반복 계획 → 음높이 */
  function composeSection(r, sec, chordsAt, M, G, regs, prevPitch, keyRef) {
    const n = sec.n, R = ROLE_R(sec.role), pool = M.rhy(R);
    const cadPool = pool.filter(([p]) => { const l = p[p.length - 1]; return p.length <= 5 && l[1] >= 6 && p[0][0] <= 4; });
    const hookPool = pool.filter(([p]) => p.length >= 3 && new Set(p.map(x => x[1])).size >= 2);
    const bars = [], copy = [];
    for (let k = 0; k < n; k++) {
      let pat = null, from = -1;
      const inPh = k % 8;
      if (k === n - 1 || (inPh === 7 && r() < 0.7)) pat = pickW(r, cadPool.length ? cadPool : pool);   /* 프레이즈 끝 마디: 긴 끝음 리듬 */
      else if (inPh >= 4 && r() < M.p4) { from = k - 4; pat = bars[from]; }          /* 실측: 4마디 뒤 리듬 반복 (중국 21% 기준 0.30, 섞인 실측 비율로 조정) */
      else if (inPh % 4 >= 2 && r() < M.p2) { from = k - 2; pat = bars[from]; }      /* 실측: 2마디 뒤 (중국 13.5% 기준 0.15) */
      else if (R === 'B' && k < 2 && hookPool.length) pat = pickW(r, hookPool);       /* 후렴 첫 2마디 = 훅: 리듬이 특징적인 마디 */
      else pat = pickW(r, pool);
      bars.push(pat); copy.push(from);
    }
    /* 시작 위치(픽업·늦은 진입): 실측 분포 */
    const off = pickW(r, M.first.filter(([k]) => k >= -4 && k <= 4));
    const notes = [];
    if (off < 0) {
      const pk = off === -4 ? pickW(r, [[[[-4, 2], [-2, 2]], 3], [[[-4, 4]], 1], [[[-4, 1], [-3, 1], [-2, 2]], 1]]) : off === -2 ? [[-2, 2]] : off === -3 ? [[-3, 1], [-2, 2]] : [[-1, 1]];
      pk.forEach(([t, d]) => notes.push({ t, d, bar: -1 }));
    }
    bars.forEach((pat, k) => pat.forEach(([t, d]) => { if (k === 0 && off > 0 && t < off) return; notes.push({ t: k * 16 + t, d, bar: k }); }));
    /* 겹침·길이 정리 */
    notes.sort((a, b) => a.t - b.t);
    for (let i = 0; i < notes.length - 1; i++) if (notes[i].t + notes[i].d > notes[i + 1].t) notes[i].d = Math.max(1, notes[i + 1].t - notes[i].t);
    const last = notes[notes.length - 1]; if (last) last.d = Math.min(last.d, n * 16 - last.t);
    /* 음높이 */
    const { lo, hi, center, top } = regs;
    const cap = sec.role === 'chorus' ? top : sec.role === 'bridge' ? top - 1 : top - 3;
    const goal = t => { const x = clamp(t / (n * 16), 0, 1); const arch = Math.sin(Math.PI * Math.min(1, x * 1.15)); return center - 1.5 + 3.5 * arch + (sec.role === 'chorus' && x > 0.4 && x < 0.8 ? 2 : 0); };
    let prev = prevPitch, prevNCT = false, run = 1;   /* run: 같은 음이 이어진 횟수 */
    const byBar = {};
    notes.forEach((nt, i) => {
      const c = chordsAt(Math.max(0, nt.t)), ct = melodyTones(c);
      const strong = nt.t >= 0 && (nt.t % 8 === 0 || nt.d >= 6);
      /* 프레이즈 끝음: 구간 마지막 음, 16마디 구간의 8마디째 마지막 음 → 종지 코드의 코드톤 + 실측 끝음 분포 */
      const isLast = i === notes.length - 1 || (nt.bar % 8 === 7 && notes[i + 1] && notes[i + 1].bar !== nt.bar);
      /* 리듬을 복사한 마디: 33%는 음정까지, 15%는 윤곽만 따라간다(실측: 4마디 뒤 리듬 같을 때 음정 같음 33%·윤곽 같음 43%) */
      const src = nt.bar >= 0 ? copy[nt.bar] : -1;
      let ref = null;
      if (src >= 0) {
        if (byBar[nt.bar] === undefined) byBar[nt.bar] = r() < 0.33 ? 'iv' : (r() < 0.22 ? 'ct' : 'free');
        const mode = byBar[nt.bar];
        const srcNotes = notes.filter(x => x.bar === src), j = notes.filter(x => x.bar === nt.bar).indexOf(nt);
        if (mode !== 'free' && j > 0 && srcNotes[j] && srcNotes[j - 1] && srcNotes[j].p !== undefined && prev !== null) ref = { mode, d: srcNotes[j].p - srcNotes[j - 1].p };
      }
      const cands = [];
      /* 코드톤 모드(규칙): 코드 밖 음은 박자 사이(16분 위치가 4의 배수 아님)의 8분음표 이하 + 온음계 + 앞 음(코드톤)에서 2반음 이내일 때만.
         코드 밖 음 다음 음은 2반음 이내의 코드톤으로 풀린다(경과음·이웃음).
         v1.29(규칙 — GRAMMAR §26): 약박(2·4박)의 4분음 이하 자리에도 경과음을 '길잡이'로 고를 수 있다. 이 자리의 코드 밖 음은
         마무리 검사(fitMelodyToChords)가 가장 가까운 코드톤으로 옮기므로 최종 멜로디의 코드 밖 음은 여전히 박자 사이 짧은 음뿐이고,
         다음 음이 길잡이에서 2반음 안 코드톤으로 이어져 분산화음처럼 뛰던 선율이 순차로 이어진다(도약 46% → 32%, 실측 26~32%) */
      const nctSlot = M.strict && !strong && !isLast && (nt.t % 4 !== 0 ? nt.d <= 2 : nt.d <= 4) && prev !== null && !prevNCT;
      for (let m = lo; m <= Math.min(hi, cap); m++) {
        const rel = mod12(m - keyRef), isCT = ct.includes(rel);
        if (M.strict) {
          if (prevNCT) { if (!isCT || Math.abs(m - prev) > 2) continue; }
          else if (!isCT && !(nctSlot && SCALE.has(rel) && Math.abs(m - prev) >= 1 && Math.abs(m - prev) <= 2)) continue;
        }
        let w = (strong ? M.degS : M.degW)[rel] || 0.0005;
        if (M.strict && !isCT) w *= 1.6;   /* v1.29: 벌점(×0.35) 대신 가산 — 경과음이 실측만큼 나오게(§26) */
        if (strong) w *= isCT ? M.ctOn : M.ctOff;   /* 실측 강박 코드톤: 중국 77% · 일본 64% */
        /* v1.29(규칙, §26): △7·△9 코드 위에서 근음을 1박 이상 끌면 반주의 7음과 단2도·단9도로 부딪힌다 — 3음·5음·7음 쪽으로 */
        if (M.strict && nt.d >= 4 && (c.q === 'M7' || c.q === 'M9') && rel === mod12(c.deg)) w *= 0.1;
        if (prev !== null) {
          const d = clamp(m - prev, -12, 12);
          if (Math.abs(m - prev) > 12) continue;
          w *= Math.pow((M.ivW[d] || 0.0003), M.ivExp) * (d === 0 ? M.repW * (M.strict && run >= 3 ? 0.2 : 1) : 1) * (d === 1 || d === -1 ? M.semiBoost : 1);   /* v1.29: 같은 음 4번째부터는 드물게 */
          if (ref) { const want = ref.d; if (ref.mode === 'iv') w *= (d === want ? 40 : 0.25); else w *= (Math.sign(d) === Math.sign(want) ? 4 : 0.4); }
        }
        const g = goal(Math.max(0, nt.t)); w *= Math.exp(-((m - g) * (m - g)) / (2 * 4.2 * 4.2));
        if (isLast) { if (!isCT) continue; w *= (M.fin[rel] || 0.01) * 6; }
        if (w > 0) cands.push([m, w]);
      }
      let m;
      if (cands.length) m = pickW(r, cands);
      else { /* 코드톤 모드에서 후보가 없으면 앞 음에 가장 가까운 코드톤 */
        const base = prev === null ? Math.round(goal(Math.max(0, nt.t))) : prev; m = base;
        for (let dd = 0; dd <= 7; dd++) { if (ct.includes(mod12(base - dd - keyRef))) { m = base - dd; break; } if (ct.includes(mod12(base + dd - keyRef))) { m = base + dd; break; } }
      }
      prevNCT = M.strict && !ct.includes(mod12(m - keyRef));
      run = m === prev ? run + 1 : 1;
      nt.p = m; prev = m;
    });
    return notes;
  }
  /* 같은 문자의 다음 등장: 실측(중국 59% · 일본 50%)만큼 마디가 그대로, 마지막 마디는 50~59% 바뀜 */
  function varyRepeat(r, base, sec, chordsAt, M, G, regs, keyRef) {
    const n = sec.n, out = [];
    const vary = new Set();
    if (r() < M.varyLast) vary.add(n - 1);
    for (let k = 0; k < n - 1; k++) if (r() < M.varyBar) vary.add(k);
    for (const nt of base) if (!vary.has(nt.bar)) out.push(Object.assign({}, nt));
    if (vary.size) {
      const fresh = composeSection(r, sec, chordsAt, M, G, regs, null, keyRef);
      for (const nt of fresh) if (vary.has(nt.bar)) out.push(nt);
    }
    out.sort((a, b) => a.t - b.t);
    for (let i = 0; i < out.length - 1; i++) if (out[i].t + out[i].d > out[i + 1].t) out[i].d = Math.max(1, out[i + 1].t - out[i].t);
    return out;
  }

  /* ── 편곡 ── */
  function voiceChord(c, keyRef, prevV, center) {
    const pcs = chordTones(c).map(x => mod12(x + keyRef));
    let best = null;
    for (let inv = 0; inv < pcs.length; inv++) for (let o = -1; o <= 1; o++) {
      const v = []; let base = center - 5 + o * 12;
      for (let k = 0; k < Math.min(4, pcs.length); k++) { const pc = pcs[(inv + k) % pcs.length]; let m = base + mod12(pc - base); if (v.length && m <= v[v.length - 1]) m += 12; v.push(m); }
      const cost = prevV ? v.reduce((a, m) => a + Math.min(...prevV.map(p => Math.abs(p - m))), 0) : Math.abs(v.reduce((a, b) => a + b, 0) / v.length - center) * 3;
      const span = v[v.length - 1] - v[0];
      const sc = cost + (span > 14 ? 10 : 0) + Math.abs(v[0] - (center - 4)) * 0.3;
      if (!best || sc < best.sc) best = { v, sc };
    }
    return best.v;
  }
  const bassOf = (c, keyRef) => { const pc = mod12((c.bass !== null && c.bass !== undefined ? c.deg + c.bass : c.deg) + keyRef); return 36 + mod12(pc - 36 + 0) + (mod12(pc) < 4 ? 12 : 0); };
  /* 반주·베이스 무늬 묶음(v1.19, 규칙): 전투·보스전 베이스가 늘 근음·옥타브 8분(1 8 1 8…), 웅장한 환희 현악이 늘 1 5 8 5로 시작해
     '새 곡' 느낌이 안 난다는 지적 → 곡마다 낮은 에너지(벌스·인트로)용과 높은 에너지(후렴)용 무늬를 따로 뽑는다.
     음은 근음 기준 반음 수(0 근음 · 7 5도 · 12 옥타브 · 'T' 3음). [시작 16분, 길이, 음, 세기] */
  const BASS_DRIVE = {
    low: [
      [[0, 2, 0, 1], [2, 2, 12, 0], [4, 2, 0, 1], [6, 2, 12, 0], [8, 2, 0, 1], [10, 2, 12, 0], [12, 2, 0, 1], [14, 2, 12, 0]],   /* 옥타브 8분 */
      [[0, 4, 0, 1], [4, 4, 0, 0], [8, 4, 0, 1], [12, 4, 7, 0]],                                                              /* 4분 근음, 끝 5도 */
      [[0, 6, 0, 1], [6, 2, 0, 0], [8, 6, 0, 1], [14, 2, 12, 0]],                                                             /* 점4분+8분 */
      [[0, 2, 0, 1], [2, 2, 0, 0], [4, 2, 0, 0], [6, 2, 0, 0], [8, 2, 0, 1], [10, 2, 0, 0], [12, 2, 0, 0], [14, 2, 7, 0]],      /* 근음 8분 몰기 */
      [[0, 3, 0, 1], [3, 3, 0, 0], [6, 2, 12, 0], [8, 3, 0, 1], [11, 3, 0, 0], [14, 2, 7, 0]]                                  /* 3+3+2 당김 */
    ],
    high: [
      [[0, 2, 0, 1], [2, 2, 12, 0], [4, 2, 0, 1], [6, 2, 12, 0], [8, 2, 0, 1], [10, 2, 12, 0], [12, 2, 0, 1], [14, 2, 12, 0]],
      [[0, 2, 0, 1], [2, 1, 0, 0], [3, 1, 0, 0], [4, 2, 12, 1], [6, 1, 0, 0], [7, 1, 0, 0], [8, 2, 0, 1], [10, 1, 0, 0], [11, 1, 0, 0], [12, 2, 7, 1], [14, 1, 0, 0], [15, 1, 0, 0]],   /* 갤럽 */
      [[0, 2, 0, 1], [2, 2, 7, 0], [4, 2, 12, 1], [6, 2, 7, 0], [8, 2, 0, 1], [10, 2, 7, 0], [12, 2, 12, 1], [14, 2, 7, 0]],    /* 1 5 8 5 */
      [[0, 3, 0, 1], [3, 3, 0, 1], [6, 2, 12, 0], [8, 3, 0, 1], [11, 3, 0, 1], [14, 2, 12, 0]],                                /* 3+3+2 */
      [[0, 1, 0, 1], [1, 1, 0, 0], [2, 1, 0, 0], [3, 1, 0, 0], [4, 1, 0, 1], [5, 1, 0, 0], [6, 1, 12, 0], [7, 1, 0, 0], [8, 1, 0, 1], [9, 1, 0, 0], [10, 1, 0, 0], [11, 1, 0, 0], [12, 1, 0, 1], [13, 1, 0, 0], [14, 1, 12, 0], [15, 1, 7, 0]],   /* 16분 펄스 */
      [[0, 2, 0, 1], [2, 2, 0, 0], [4, 2, 12, 0], [6, 2, 0, 1], [8, 2, 0, 0], [10, 2, 12, 0], [12, 2, 0, 1], [14, 2, 7, 0]]     /* 근음·근음·옥타브 셋잇 묶음 */
    ]
  };
  /* 현악 오스티나토 무늬(한 박 4칸 또는 8칸 순환): R 근음 · F 5도 · O 옥타브 · T 3음 */
  const OSTI = [['R', 'F', 'O', 'F'], ['R', 'O', 'F', 'O'], ['R', 'T', 'F', 'O'], ['O', 'F', 'T', 'F'], ['R', 'F', 'O', 'R', 'F', 'O', 'F', 'O'], ['R', 'F', 'R', 'O'], ['T', 'F', 'O', 'F', 'T', 'F', 'O', 'T']];
  /* 반주 무늬 묶음 2(v1.23, 규칙): 피아노 분산화음(arp)·왼손 분산(lhArp)·팝·발라드 베이스도 곡마다 낮은/높은 에너지 무늬를 따로 뽑는다.
     [시작 16분, 길이, 사다리 칸(아래부터 화음 구성음) | 'C' 화음 한꺼번에] — 서정 판타지가 늘 '도미솔솔솔미도미', 발라드가 늘 같은 분산으로 시작하던 것 */
  const ARP_FIG = [
    [[0, 3, 0], [2, 3, 1], [4, 3, 2], [6, 3, 3], [8, 3, 2], [10, 3, 1], [12, 3, 0], [14, 3, 1]],   /* 1 3 5 8 5 3 (지금까지) */
    [[0, 3, 0], [2, 3, 1], [4, 3, 2], [6, 3, 3], [8, 3, 0], [10, 3, 1], [12, 3, 2], [14, 3, 3]],   /* 올라가기만 */
    [[0, 3, 0], [2, 3, 2], [4, 3, 1], [6, 3, 2], [8, 3, 0], [10, 3, 2], [12, 3, 1], [14, 3, 2]],   /* 알베르티(아래·위·가운데·위) */
    [[0, 3, 0], [2, 3, 2], [4, 3, 4], [6, 3, 2], [8, 3, 0], [10, 3, 2], [12, 3, 4], [14, 3, 2]],   /* 넓게(1 5 10 5) */
    [[0, 5, 0], [4, 5, 1], [8, 5, 2], [12, 5, 3]],                                                 /* 4분 분산 */
    [[0, 8, 'C'], [8, 3, 1], [10, 3, 2], [12, 3, 3], [14, 3, 4]],                                  /* 첫 박 화음 + 올라가는 8분 */
    [[0, 4, 0], [3, 4, 1], [6, 3, 2], [8, 4, 0], [11, 4, 1], [14, 3, 3]],                         /* 3+3+2 */
    [[0, 6, 'C'], [6, 2, 'C'], [8, 8, 'C']]                                                        /* 블록 화음(점4분·8분·2분) */
  ];
  const LH_FIG = [
    [[0, 8, 0], [2, 4, 1], [4, 4, 2], [6, 4, 3], [8, 4, 4], [10, 4, 3], [12, 4, 2], [14, 4, 1]],   /* 1 5 10 8 12 8 10 5 (지금까지) */
    [[0, 8, 0], [2, 4, 1], [4, 4, 3], [6, 4, 2], [8, 4, 0], [10, 4, 1], [12, 4, 3], [14, 4, 2]],   /* 1 5 8 10 되풀이 */
    [[0, 12, 0], [4, 6, 1], [6, 6, 2], [8, 8, 3], [12, 4, 4]],                                     /* 느린 펼침 */
    [[0, 16, 0], [4, 4, 'U'], [8, 4, 'U'], [12, 4, 'U']],                                          /* 긴 근음 + 위 화음 4분 */
    [[0, 8, 0], [2, 6, 2], [4, 4, 4], [8, 8, 1], [10, 6, 3], [12, 4, 5]]                           /* 넓은 두 묶음 */
  ];
  const POPB = {
    low: [[[0, 4, 0], [4, 4, 0], [8, 4, 0], [12, 4, 7]], [[0, 8, 0], [8, 8, 7]], [[0, 6, 0], [6, 2, 0], [8, 6, 0], [14, 2, 7]], [[0, 2, 0], [2, 2, 0], [4, 2, 0], [6, 2, 12], [8, 2, 0], [10, 2, 0], [12, 2, 0], [14, 2, 0]]],
    high: [[[0, 2, 0], [2, 2, 0], [4, 2, 0], [6, 2, 12], [8, 2, 0], [10, 2, 0], [12, 2, 0], [14, 2, 12]], [[0, 3, 0], [3, 3, 0], [6, 2, 12], [8, 3, 0], [11, 3, 0], [14, 2, 7]], [[0, 4, 0], [4, 2, 0], [6, 2, 7], [8, 4, 0], [12, 2, 12], [14, 2, 7]], [[0, 2, 0], [2, 2, 12], [4, 2, 0], [6, 2, 12], [8, 2, 0], [10, 2, 12], [12, 2, 0], [14, 2, 7]]]
  };
  const BALB = {
    low: [[[0, 16, 0]], [[0, 8, 0], [8, 8, 0]], [[0, 8, 0], [8, 8, 7]], [[0, 12, 0], [12, 4, 7]]],
    high: [[[0, 6, 0], [6, 2, 0], [8, 8, 0]], [[0, 6, 0], [6, 2, 12], [8, 6, 0], [14, 2, 7]], [[0, 4, 0], [4, 4, 7], [8, 4, 12], [12, 4, 7]], [[0, 8, 0], [8, 6, 7], [14, 2, 12]]]
  };
  /* 곡 시작 편성(v1.23, 규칙): 첫 섹션 앞 2~4마디를 곡마다 다르게 — 그대로 / 길게 끄는 화음으로 / 베이스 늦게 / 박자 첫머리만 */
  const OPENINGS = [['full', 0.35], ['soft', 0.25], ['lateBass', 0.2], ['thin', 0.2]];
  /* ── 사물놀이(v1.36, 규칙 — GRAMMAR §30): 치는 사람 여섯. 무늬 글자 — 꽹과리 G 갱(울림) J 반막음 M 막음 / 장구 D 덩 t 덕 k 쿵 / 북 B, 소문자·q·h는 여리게.
     무늬는 널리 쓰이는 장단 기본형에서 새로 엮었다(특정 연주·채보를 옮기지 않음). 칸 수 = 글자 수, u = 한 칸의 16분 길이 ── */
  const SP = {
    gutgeori: { u: 4 / 3, bars: 2, v: [{ k1: 'G.....J..g..G.....J..g.j', j1: 'D...t.k..qqqk...t.k..qqq', j2: 'D.....h.....k.....h...q.', b: 'B.....b.....B.....b.....' }, { k1: 'G...g.J..g..G..g..J.gg.j', k2: 'g.....j.....g.....j.....', j1: 'D...t.k.qqqqk..qt.k.qqqq', j2: 'D..q..h...q.k..q..h..qq.', b: 'B.....b...b.B.....b.b...' }] },
    semachi: { u: 4 / 3, unit: 9, v: [{ k1: 'G..G.jG.j', k2: 'g..j..g..', j1: 'D..D.tk.t', j2: 'D..k.qh.q', b: 'B..B..b..' }, { k1: 'G.jGjgG.J', k2: 'G..G.jG.j', j1: 'D.qDqtk.t', j2: 'D..Dqtk.t', b: 'B..B..B.b' }] },
    dongsal: { u: 1, v: [{ k1: 'G..gG.J.G.J.G.j.', k2: 'g...j...g...j...', j1: 'D..tD.t.k.t.k.q.', j2: 'D...k.q.k...k.q.', b: 'B...B...b...B...' }, { k1: 'G..GG.J.G.JgG.J.', k2: 'G..gG.j.G.j.G.jg', j1: 'D..tD.tqk.tqk.tq', j2: 'D..tD.t.k.t.k.t.', b: 'B..bB...B...B.b.' }] },
    jajin: { u: 4 / 3, v: [{ k1: 'G..G..G.jG..', k2: 'g..j..g.jj..', j1: 'D..D..k.tk..', j2: 'D.qD.qk.tk.q', b: 'B..B..B..B..' }, { k1: 'G.jG.jG.jG.j', k2: 'G..j.gG..j.g', j1: 'D.tk.tk.tk.t', j2: 'D..k.qk.tk..', b: 'B..b.bB..b..' }, { k1: 'G.jGjgG.jG..', k2: 'J.gJ.gJ.gG..', j1: 'D.tktqk.tk..', j2: 'D.tk.tkqtk..', b: 'B..B..B.bB..' }, { k1: 'GjgGjgG.JG.J', k2: 'G..G..GjgG..', j1: 'DqtkqtkqtDqt', j2: 'D.tD.tk.tD..', b: 'B.bB.bB.bB..' }] },
    /* 칠채 = 3·2 3·2 3·3 3·2 3·2 2·3 3·2 (36소박, 징 일곱 점) */
    chilchae: { u: 4 / 3, unit: 36, z: [0, 5, 10, 16, 21, 26, 31], g: [3, 2, 3, 2, 3, 3, 3, 2, 3, 2, 2, 3, 3, 2], v: [{ k1: { 3: 'G.j', 2: 'G.' }, k2: { 3: 'g..', 2: 'j.' }, j1: { 3: 'D.t', 2: 'k.' }, j2: { 3: 'D.q', 2: 'kq' }, b: { 3: 'B..', 2: 'b.' } }, { k1: { 3: 'Gjg', 2: 'GJ' }, k2: { 3: 'G.j', 2: 'Gj' }, j1: { 3: 'Dqt', 2: 'kt' }, j2: { 3: 'D.t', 2: 'kq' }, b: { 3: 'B..', 2: 'B.' } }] },
    eotmori: { u: 4 / 3, unit: 10, v: [{ k1: 'G.jG.G.JG.', k2: 'g..j.g.jj.', j1: 'D.tk.k.tk.', j2: 'D.qh.k.tk.', b: 'B..b.B..b.' }, { k1: 'GjgGjG.JGj', k2: 'G.jG.G.JG.', j1: 'Dqtkqk.tkq', j2: 'D.tk.k.tk.', b: 'B..B.B.bB.' }] },
    hwimori: { u: 1, v: [{ k1: 'G..gJ.G.G.J.G.j.', k2: 'g...j.g.g...j...', j1: 'D.q.t.t.k.t.k.q.', j2: 'D...t.q.k.t.k...', b: 'B.....b.B...B...' }, { k1: 'G.jgG.jgG.jgG.j.', k2: 'J.g.J.g.J.g.G...', j1: 'D.tqk.tqD.tqk.tq', j2: 'D.t.k.tqk.t.k.t.', b: 'B..bB...B..bB...' }, { k1: 'GjgjG.J.GjgjG.J.', k2: 'G...GjgjG...Gjgj', j1: 'DqtqkqtqDqtqkqtq', j2: 'D.tqk.t.D.tqk.t.', b: 'B...B.b.B...B.b.' }, { k1: 'G.J.G.J.GjgjGjgj', k2: 'G.J.G.J.GjgjGjgj', j1: 'D.t.D.t.DqtqDqtq', j2: 'D.t.D.t.DqtqDqtq', b: 'B...B...B.b.B.b.' }] },
    call: { u: 1, v: [{ k1: '............j.g.', j1: 'D.q.t.q.k.q.t.q.', j2: 'D.......h.......', b: 'b.......b.......' }, { k1: '............GjGj', j1: 'D.q.t.q.k.q.tqtq', j2: 'D.......h...tqtq', b: 'b.......b...B.B.' }] },
    ans: { u: 1, v: [{ k1: 'G...J.G.J.G.....', k2: 'G...J.G.J.G.....', j1: 'D...t.D.t.D...q.', j2: 'D...t.D.t.D.....', b: 'B...B.B.B.B.....' }, { k1: 'G...J.G.J.G.GjGj', k2: 'G...J.G.J.G.....', j1: 'D...t.D.t.D.tqtq', j2: 'D...t.D.t.D.tqtq', b: 'B...B.B.B.B.B.B.' }] },
    jjaksoe: { u: 1, v: [{ k1: 'G.jgG.jgG.G.J...', j1: 'h.q.q.q.h.q.q.q.', b: 'b.......b.......' }, { k2: 'G.jgG.jgG.G.J...', j1: 'h.q.q.q.h.q.q.q.', j2: '............t.t.', b: 'b.......b.......' }, { k1: 'GjgjG.J.........', k2: '........GjgjG.J.', j1: 'D.q.q.q.D.q.q.q.', j2: 'D.......D.......', b: 'B.......B.......' }, { k1: 'Gj..Gj..Gj..Gj..', k2: '..Gj..Gj..Gj..Gj', j1: 'D.t.k.t.DqtqDqtq', j2: 'D.t.k.t.DqtqDqtq', b: 'B...B...B.B.B.B.' }] },
    dadeu: { u: 1, v: [{ k1: 'GjgjGjgjGjgjGjgj', k2: 'GjgjGjgjGjgjGjgj', j1: 'DqtqkqtqDqtqkqtq', j2: 'DqtqkqtqDqtqkqtq', b: 'B.b.B.b.B.b.B.b.' }] },
    dadeu2: { u: 2 / 3, v: [{ k1: 'GgjggjGgjggjGgjggjGgjggj', k2: 'GgjggjGgjggjGgjggjGgjggj', j1: 'DqtqtqkqtqtqDqtqtqkqtqtq', j2: 'DqtqtqkqtqtqDqtqtqkqtqtq', b: 'B..b..B..b..B..b..B..b..' }] },   /* 한 박 여섯: 빠르기를 바꾸지 않고 몰아붙인다 */
    maejeum: { u: 1, v: [{ k1: 'G..GJ.G.G.......', k2: 'G..GJ.G.G.......', j1: 'D..Dt.D.D.......', j2: 'D..Dt.D.D.......', b: 'B..BB.B.B.......' }] },
    fill3: { u: 4 / 3, v: [{ k1: 'G..G..GjgGjg', k2: 'G..G..GjgGjg', j1: 'D..D..DqtDqt', j2: 'D..D..DqtDqt', b: 'B..B..B.bB.b' }] }
  };
  const SOFT = { g: 'G', j: 'J', m: 'M', d: 'D', q: 't', h: 'k', b: 'B', w: 'W' };
  function samulDrums(song) {
    const out = [], r = mulberry32((song.seed ^ 0x51ed270b ^ Math.imul(song.melSeed ^ song.seed, 0x9e3779b1)) >>> 0), alt = {};   /* '멜로디만 다시'면 치는 순서도 새로 */
    /* 사람처럼(규칙): 세기 ±7%, 시각 ±0.03칸, 울리는 꽹과리·덕은 소리 둘을 번갈아(같은 소리가 기관총처럼 이어지지 않게) */
    const hit = (t, w, c, v) => { const c2 = SOFT[c] || c, soft = c !== c2, k = w + c2; let n = k; if (c2 === 'G' || c2 === 't') { alt[k] = !alt[k]; if (!alt[k]) n = k + '2'; }
      out.push({ t: Math.max(0, t + (r() - 0.5) * 0.06), d: 1, n, v: Math.min(1, v * (soft ? 0.7 : 1) * (0.93 + 0.14 * r())) }); };
    const lay = (P, v, t0, g, tEnd) => { for (const w in v) { let p = v[w]; if (typeof p !== 'string') p = P.g.map(x => p[x]).join('');
      for (let i = 0; i < p.length; i++) { const t = t0 + i * P.u; if (p[i] !== '.' && t < tEnd - 0.01) hit(t, w, p[i], g * (i === 0 ? 1 : 0.88)); } } };
    song.secs.forEach((s, si) => {
      const T0 = s.b0 * 16, E = (s.b0 + s.n) * 16, J = s.jang, g = 0.6 + 0.36 * s.energy, jing = (t, v) => out.push({ t, d: 1, n: 'zZ', v });
      const P = SP[J], big = s.energy > 0.7;
      if (J === 'maejeum') { lay(P, P.v[0], T0, 1, E); jing(T0, 0.8); for (const [w, c] of [['k1', 'G'], ['k2', 'G'], ['j1', 'D'], ['j2', 'D'], ['b', 'B'], ['b', 'X']]) hit(T0 + 16, w, c, 1); jing(T0 + 16, 1); return; }
      if (P && P.unit) { const len = P.unit * P.u, N = Math.round((E - T0) / len); for (let i = 0; i < N; i++) { const t = T0 + i * len; lay(P, P.v[i === N - 1 || i % 4 === 3 || (N <= 2 && i) ? 1 : 0], t, g, E); if (P.z) P.z.forEach((z, q) => jing(t + z * P.u, q ? 0.42 : 0.72)); else if (i % 2 === 0) jing(t, 0.6); } return; }
      const off = Math.floor(r() * 4), ORD = J === 'hwimori' ? [0, 1, 2, 1, 1, 2, 1, 3] : [0, 1, 2, 1, 1, 2, 3, 3];
      for (let k = 0; k < s.n; k++) { const t = T0 + k * 16, last = k === s.n - 1, tl = Math.min(E, t + 16);
        if (J === 'gutgeori') { if (k % 2 === 0) { jing(t, 0.5); if (k + 1 < s.n) lay(P, P.v[k % 8 >= 4 ? 1 : (k / 2) % 2], t, k < 2 && si === 0 ? g * 0.8 : g, last ? tl : t + (k + 2 === s.n ? 16 : 32)); } if (last) lay(SP.fill3, SP.fill3.v[0], t, g, tl); continue; }
        if (J === 'byeol') { const q = k % 4, a = s.n < 4 || q >= 2, X = a ? SP.ans : SP.call; if (a) jing(t, 0.85); lay(X, X.v[q % 2], t, a ? 1 : song.percOnly ? 0.95 : 0.74, tl); continue; }
        if (J === 'jjaksoe') { lay(P, P.v[s.n >= 4 ? Math.min(3, Math.floor(k * 4 / s.n)) : k % 4], t, 0.92, tl); if (k % 2 === 0) jing(t, 0.45); continue; }
        if (J === 'dadeu') { const X = s.n >= 2 && k >= s.n / 2 ? SP.dadeu2 : P; for (const w in X.v[0]) [...X.v[0][w]].forEach((c, i) => { if (c !== '.') hit(t + i * X.u, w, c, 0.62 + 0.38 * (k + i * X.u / 16) / s.n); }); if (k % 2 === 0) jing(t, 0.6); continue; }
        if (k % 2 === 0) jing(t, k ? 0.66 : 0.85);
        if (k === 0 && big) hit(t, 'b', 'X', 0.95);
        const m4 = !song.percOnly && s.n >= 8 && k % 4 === 3 && P.u === 1;   /* 선율이 쉬는 마디: 사물이 "챙 채쟁 채쟁"으로 받는다 */
        if (last) { const X = P.u === 1 ? SP.ans : SP.fill3; lay(X, X.v[X.v.length - 1], t, 1, tl); } else if (m4) lay(SP.ans, SP.ans.v[0], t, 1, tl);
        else lay(P, P.v[P.v.length > 2 ? ORD[(k + off) % 8] : Math.floor(k / 2) % 2], t, g, tl); }
    });
    return out;
  }

  function arrange(rf, song, G) {
    const T = { melody: [], keys: [], bass: [], pad: [], drums: [] };
    /* 곡마다 무늬 고르기: 벌스·인트로(낮은 에너지)와 후렴(높은 에너지)이 서로 다르게 */
    const rs = mulberry32((Math.imul(song.seed, 0x9e3779b1) ^ song.harmSeed ^ 0x6a09e667) >>> 0), pickI = (n, not) => { let i = Math.floor(rs() * n); if (i === not) i = (i + 1 + Math.floor(rs() * (n - 1))) % n; return i; };
    const bLo = pickI(BASS_DRIVE.low.length), bHi = pickI(BASS_DRIVE.high.length, bLo === 0 ? 0 : -1);
    const oHi = pickI(OSTI.length), oLo = pickI(OSTI.length, oHi), oLoMode = Math.floor(rs() * 3);   /* 낮은 에너지 현악: 0 8분 무늬 · 1 4분 무늬 · 2 길게 끄는 화음 */
    const aLo = pickI(ARP_FIG.length), aHi = pickI(ARP_FIG.length, aLo), lLo = pickI(LH_FIG.length), lHi = pickI(LH_FIG.length, lLo);
    const pbLo = pickI(POPB.low.length), pbHi = pickI(POPB.high.length), blLo = pickI(BALB.low.length), blHi = pickI(BALB.high.length);
    const opening = (() => { let x = rs() * OPENINGS.reduce((a, o) => a + o[1], 0); for (const [k, w] of OPENINGS) { if ((x -= w) < 0) return k; } return 'full'; })();
    const figPush = (fig, bt, bl, ladder, chordV, vel, velHead) => { for (const [t, d, i] of fig) if (t < bl) { const p = i === 'C' ? null : i === 'U' ? 'U' : ladder[Math.min(i, ladder.length - 1)];
      if (p === 'U') T.keys.push({ t: bt + t, d: Math.min(d, bl - t), p: null, chord: chordV, v: vel }); else if (p === null) T.keys.push({ t: bt + t, d: Math.min(d, bl - t), p: null, chord: chordV, v: vel + 0.04 }); else T.keys.push({ t: bt + t, d: Math.min(d, bl - t), p, v: t === 0 ? velHead : vel }); } };
    let r = null, curSec = null;   /* 섹션마다 따로 뽑은 난수(한 섹션을 바꿔도 다른 섹션 반주 무늬는 그대로) */
    const keyRefAt = t => song.keyRef + (song.secs.find(s => t >= s.b0 * 16 && t < (s.b0 + s.n) * 16) || {}).shift || 0;
    let prevV = null;
    for (const ch of song.chords) {
      if (ch.sec !== curSec) { curSec = ch.sec; r = rf(curSec); }
      const s = ch.sec, e = s.energy, kr = song.keyRef + (s.shift || 0), Jg = s.jang || song.jang, grid = s.jang ? JANG[s.jang][1] : song.trip ? 3 : 2;
      const v = voiceChord(ch.c, kr, prevV, G.comp === 'lhArp' ? 58 : 62); prevV = v;
      const bass = bassOf(ch.c, kr);
      const T0 = ch.t, D = ch.d;
      const bars = []; for (let t = T0; t < T0 + D; t += 16) bars.push([t, Math.min(16, T0 + D - t)]);
      const push = (arr, t, d, p, vel) => { if (d > 0 && t < T0 + D) arr.push(p === null ? { t, d: Math.min(d, T0 + D - t), p: null, chord: v, v: vel } : { t, d: Math.min(d, T0 + D - t), p, v: vel }); };
      /* 반주 */
      for (const [bt, bl] of bars) {
        if (G.comp === 'arp') { /* 곡마다 고른 분산 무늬(ARP_FIG) — 사다리: 근음(옥타브 위)·화음 구성음·맨 위 한 옥타브 위 */
          const up = v.filter(x => x > bass + 12), lad = [bass + 12, ...up, ...up.map(x => x + 12)].slice(0, 6);
          figPush(ARP_FIG[e >= 0.7 ? aHi : aLo], bt, bl, lad, v, 0.42 + 0.2 * e, 0.48 + 0.2 * e); }
        else if (G.comp === 'piano8') { const hits = e > 0.75 ? [0, 4, 6, 8, 12, 14] : [0, 6, 8, 14]; for (const h of hits) if (h < bl) push(T.keys, bt + h, h % 4 === 2 ? 2 : 3, null, 0.38 + 0.2 * e); }
        else if (G.comp === 'epStab') { for (const h of (e > 0.7 ? [0, 3, 6, 10, 13] : [2, 6, 10, 14])) if (h < bl) push(T.keys, bt + h, 2, null, 0.4 + 0.2 * e); }
        else if (G.comp === 'saw') { push(T.pad, bt, bl, null, 0.25 + 0.25 * e); if (e > 0.6) for (let k = 0; k < bl; k += 2) push(T.keys, bt + k, 1, [v[0] + 12, v[1] + 12, v[2] + 12, v[1] + 12][(k / 2) % 4], 0.3 + 0.2 * e); }
        else if (G.comp === 'lhArp') { /* 곡마다 고른 왼손 분산(LH_FIG) — 사다리: 근음·5도·10도·옥타브·12도·15도 */
          const th = bass + 16 - (Q[ch.c.q].includes(3) ? 1 : 0), lad = [bass, bass + 7, th, bass + 12, bass + 19, bass + 24];
          figPush(LH_FIG[e >= 0.7 ? lHi : lLo], bt, bl, lad, v, 0.34, 0.5); }
        else if (G.comp === 'pad') push(T.pad, bt, bl, null, 0.35);
        else if (G.comp === 'ostinato') {
          /* 현악 오스티나토(규칙): 곡마다 고른 무늬(OSTI) — 높은 에너지 16분, 낮은 에너지는 8분·4분 무늬 또는 길게 끄는 화음 */
          const q = Q[ch.c.q] || [0, 4, 7], sl = ch.c.bass !== null && ch.c.bass !== undefined;
          const tn = { R: 12, O: 24, F: sl ? 24 : 12 + (q.includes(7) ? 7 : q.includes(6) ? 6 : q.includes(8) ? 8 : 7), T: sl ? 19 : 12 + (q.includes(3) ? 3 : q.includes(4) ? 4 : q.includes(5) ? 5 : 2) };
          const hi = e >= 0.7, pat = OSTI[hi ? oHi : oLo], step = hi ? 1 : oLoMode === 1 ? 4 : 2;
          if (!hi && oLoMode === 2) T.pad.push({ t: bt, d: bl, p: null, chord: v.map(x => x + 12), v: 0.16 + 0.14 * e, inst: 'strings' });
          else for (let k = 0; k < bl; k += step) push(T.keys, bt + k, step, bass + tn[pat[(k / step) % pat.length]], (k % 4 === 0 ? 0.5 : 0.36) + 0.12 * e);
        }
        else if (G.comp === 'guk') {
          /* 사극 받침(규칙): 화음의 3음보다 근음·5도·옥타브를 짚는다. 3분박 장단(자진모리·굿거리)은 한 박을 셋으로, 2분박(휘모리·느린 북)은 8분·16분 오스티나토 */
          const q = Q[ch.c.q] || [0, 4, 7], sl = ch.c.bass !== null && ch.c.bass !== undefined;
          const tn = { R: 12, O: 24, F: sl ? 24 : 12 + (q.includes(7) ? 7 : 6), T: sl ? 24 : 24 + (q[1] || 0) }, hi = e >= 0.7;
          if (grid === 6) { for (let k = 0; k < 6; k++) { const c = 'R.OF.O'[k]; if (c !== '.' && k * 8 / 3 < bl - 0.01) T.keys.push({ t: bt + k * 8 / 3, d: Math.min(16 / 3, bl - k * 8 / 3), p: bass + tn[c], v: (k ? 0.4 : 0.52) + 0.1 * e }); } }
          else if (grid === 3) { const pat = (G.pad === 'slowPad' ? (hi ? ['RFOFTO', 'ROFTFO'] : ['R-FO-F', 'R-OF-O']) : (hi ? ['RFOFOF', 'ROFOFO'] : ['R-OF-O', 'R-FR-F']))[(oHi + oLo) % 2];
            for (let k = 0; k * 4 / 3 < bl - 0.01; k++) { const c = pat[k % 6]; if (c !== '-') T.keys.push({ t: bt + k * 4 / 3, d: Math.min(G.pad === 'slowPad' ? 4 : 4 / 3, bl - k * 4 / 3), p: bass + tn[c], v: (k % 3 === 0 ? 0.52 : 0.38) + 0.12 * e }); } }
          else { const pat = OSTI[hi ? oHi : oLo], step = Jg === 'jinyang' ? (hi ? 2 : 4) : hi ? 1 : 2;
            for (let k = 0; k < bl; k += step) push(T.keys, bt + k, step, bass + (tn[pat[(k / step) % pat.length]] ?? 12), (k % 4 === 0 ? 0.52 : 0.36) + 0.12 * e); }
        }
        else if (G.comp === 'pizz') {
          /* 피치카토(규칙): 4분음표마다 근음↔화음 교대, 높은 에너지는 8분 */
          const step = e >= 0.7 ? 2 : 4;
          for (let k = 0; k < bl; k += step) push(T.keys, bt + k, 1, (k / step) % 2 === 0 ? bass + 12 : v[1 + ((k / step) % (v.length - 1))], 0.48 + 0.1 * e);
        }
        else if (G.comp === 'mallet') {
          /* 마림바(규칙): 8분 뒷박 위주 화음 분산 + 1박 근음 */
          const seq = [v[0], v[1], v[2], v[1]];
          for (let k = 0; k < bl; k += 2) push(T.keys, bt + k, 1, k % 4 === 0 ? bass + 24 : seq[(k / 2) % 4] + 12, k % 4 === 0 ? 0.5 : 0.4);
        }
        else if (G.comp === 'chip') {
          /* 칩튠·일렉트로닉 아르페지오(규칙): 16분 화음 분산(오르내림) */
          const up = [v[0] + 12, v[1] + 12, v[2] + 12, v[0] + 24], seq = up.concat([v[2] + 12, v[1] + 12]);
          for (let k = 0; k < bl; k++) if (e >= 0.5 || k % 2 === 0) push(T.keys, bt + k, 1, seq[k % seq.length], k % 4 === 0 ? 0.42 : 0.3);
        }
        else if (G.comp === 'lofi') {
          /* 로파이·붐뱁 건반(규칙): 마디 첫 박 화음 길게 + 2박 반 뒤 짧은 되풀이(스윙은 재생 때) */
          push(T.keys, bt, Math.min(bl, 10), null, 0.36 + 0.1 * e); if (bl > 10) push(T.keys, bt + 10, Math.min(6, bl - 10), null, 0.28);
        }
        else if (G.comp === 'brassStab') {
          /* 팡파르 금관(규칙): 1박 길게, 3박 반·4박 당김 */
          for (const [h, d] of [[0, 6], [10, 2], [12, 4]]) if (h < bl) push(T.keys, bt + h, d, null, 0.55 + 0.15 * e);
        }
        else if (G.comp === 'strum') {
          /* 어쿠스틱 기타 스트럼(규칙): 다운 1·2박 반·3박, 업 2박·3박 반·4박 반 — 기타식 보이싱(근음 + 화음 옥타브 위) */
          const gv = [bass + 12].concat(v.map(x => x + 12));
          for (const [h, vel] of [[0, 0.5], [4, 0.36], [6, 0.42], [8, 0.46], [10, 0.34], [14, 0.32]]) if (h < bl && (e >= 0.5 || h % 4 === 0)) T.keys.push({ t: bt + h, d: 2, p: null, chord: h % 4 === 0 ? gv : gv.slice(1), v: vel + 0.1 * e });
        }
        else if (G.comp === 'offbeat') {
          /* 트로피컬 뒷박 화음(규칙): 8분 뒷박마다 짧은 화음 */
          for (let k = 2; k < bl; k += 4) push(T.keys, bt + k, 1, null, 0.42 + 0.12 * e);
        }
        else if (G.comp === 'gtr') {
          /* 록 기타(규칙): 낮은 에너지는 클린 기타 8분 분산화음, 높으면(후렴) 클린은 쉬고 오버드라이브 파워코드 8분 연타(패드 트랙) */
          const pc = [bass + 12, bass + 19, bass + 24];
          if (e < 0.7) { const seq = [bass + 12, v[1], v[2], v[v.length - 1], v[2], v[1], v[0] + 12, v[2]]; for (let k = 0; k < bl; k += 2) push(T.keys, bt + k, 3, seq[(k / 2) % seq.length], 0.4 + 0.12 * e); }
          if (e >= 0.55) for (let k = 0; k < bl; k += 2) T.pad.push({ t: bt + k, d: (k % 8 === 6 && e < 0.7) ? 2 : 2, p: null, chord: pc, v: (k % 4 === 0 ? 0.5 : 0.36) + 0.15 * e });
        }
      }
      /* 패드(현·신스) — 후렴·고에너지 */
      if (G.pad === 'slowPad' || G.pad === 'warm') T.pad.push({ t: T0, d: D, p: null, chord: v.map(x => x + (G.pad === 'slowPad' ? 0 : 12)), v: 0.12 + 0.16 * e, inst: G.pad === 'slowPad' ? 'strings' : 'pad' });
      else if (G.pad === 'choirPad') { if (e >= 0.55) T.pad.push({ t: T0, d: D, p: null, chord: v.map(x => x + 12), v: 0.12 + 0.2 * e }); }
      else if (G.pad === 'brassHit') { if (e >= 0.7) for (const [bt] of bars) { T.pad.push({ t: bt, d: 3, p: null, chord: v, v: 0.5 }); if (e > 0.85) T.pad.push({ t: bt + 10, d: 2, p: null, chord: v, v: 0.42 }); } }
      else if (G.pad && G.comp !== 'saw' && G.comp !== 'pad' && G.comp !== 'gtr' && e >= 0.7) T.pad.push({ t: T0, d: D, p: null, chord: v.map(x => x + (G.pad === 'strings' ? 12 : 0)), v: 0.18 + 0.2 * e, inst: G.pad });
      /* 베이스 */
      if (G.bass) for (const [bt, bl] of bars) {
        const P = (t, d, p, vel) => push(T.bass, bt + t, d, p, vel);
        if (G.bass === 'ballad' || G.bass === 'pop') { /* 곡마다 고른 무늬(BALB·POPB) — 발라드 경계 0.6, 팝 0.7 */
          const sl = ch.c.bass !== null && ch.c.bass !== undefined, B = G.bass === 'ballad' ? BALB : POPB, hi = e >= (G.bass === 'ballad' ? 0.6 : 0.7);
          for (const [t, d, iv] of B[hi ? 'high' : 'low'][G.bass === 'ballad' ? (hi ? blHi : blLo) : (hi ? pbHi : pbLo)]) if (t < bl) P(t, Math.min(d, bl - t), bass + (sl && iv === 7 ? 12 : iv), t % 8 === 0 ? 0.62 : 0.5); }
        else if (G.bass === 'funk') { for (const [t, d, iv] of [[0, 3, 0], [3, 2, 12], [6, 2, 0], [8, 3, 0], [11, 2, 7], [14, 2, 12]]) if (t < bl && (e > 0.5 || t % 8 === 0)) P(t, d, bass + iv, t % 8 === 0 ? 0.66 : 0.5); }
        else if (G.bass === 'offbeat') { for (const t of [2, 6, 10, 14]) if (t < bl) P(t, 2, bass + (t === 6 ? 12 : 0), 0.6); if (e > 0.8) P(0, 1, bass, 0.5); }
        else if (G.bass === 'jang') { /* 장단의 '쿵' 자리에 근음(규칙) */
          const at = grid === 6 ? [[0, 8], [8, 8]] : Jg === 'gutgeori' ? [[0, 4], [4, 4], [8, 4], [12, 4]] : Jg === 'jajin' ? [[0, 4], [4, 4], [8, 4], [12, 4]] : e >= 0.7 ? [[0, 4], [4, 2], [6, 2], [8, 4], [12, 4]] : [[0, 8], [8, 4], [12, 4]];
          for (const [i, [t, d]] of at.entries()) if (t < bl && (e >= 0.5 || i % 2 === 0)) P(t, Math.min(e >= 0.5 ? d : 8, bl - t), bass + (i === at.length - 1 && e >= 0.6 && (Q[ch.c.q] || []).includes(7) && (ch.c.bass === null || ch.c.bass === undefined) ? 7 : 0), t === 0 ? 0.66 : 0.54); }
        else if (G.bass === 'drone') P(0, bl, bass - 12, 0.45);
        else if (G.bass === 'octave') { /* 몰아치는 베이스(규칙, v1.19): 곡마다 고른 무늬(BASS_DRIVE) — 낮은 에너지·높은 에너지 따로 */
          const sl = ch.c.bass !== null && ch.c.bass !== undefined;
          for (const [t, d, iv, acc] of BASS_DRIVE[e >= 0.7 ? 'high' : 'low'][e >= 0.7 ? bHi : bLo]) if (t < bl) P(t, d, bass + (sl && iv === 7 ? 12 : iv), acc ? 0.64 : 0.5); }
        else if (G.bass === 'staccato') { /* 스타카토 4분(규칙): 근음·5도 교대 짧게 */ for (let k = 0; k < bl; k += 4) P(k, 1, bass + ((k / 4) % 2 ? 7 : 0), 0.58); }
        else if (G.bass === 'sub') { /* 길게 끄는 근음(규칙): 마디 첫 박, 높으면 3박 반 당김 */ P(0, Math.min(bl, e > 0.6 ? 10 : 16), bass, 0.6); if (e > 0.6 && bl > 10) P(10, Math.min(6, bl - 10), bass, 0.5); }
        else if (G.bass === 'rock') { /* 록 베이스(규칙): 낮은 에너지는 4분, 높으면 8분 근음, 마디 끝 8분은 다음 코드로 가는 5도·옥타브 */
          const step = e < 0.55 ? 4 : 2; for (let k = 0; k < bl; k += step) P(k, step, bass + (k === 14 && r() < 0.35 ? 7 : k === 6 && r() < 0.25 ? 12 : 0), k % 4 === 0 ? 0.66 : 0.52); }
      }
    }
    /* 드럼 */
    if (G.drums) for (const s of song.secs) for (let k = 0; k < s.n; k++) {
      /* 인트로가 없으면(v1.10 기본) 첫 섹션이 인트로 드럼 역할: 첫 마디부터 부드럽게 */
      const introD = (s.role === 'intro' || (s === song.secs[0] && k < 8)) && song.introDrums && G.drums !== 'dance';
      const bt = (s.b0 + k) * 16, e = introD ? Math.max(0.5, s.energy) : s.energy, lastBar = k === s.n - 1;
      const D = (t, n, vel) => T.drums.push({ t: bt + t, d: 1, n, v: introD ? vel * 0.75 : vel });
      /* 인트로 드럼: 장르 기본값(감성 게임 OST·댄스) 또는 introDrums 옵션이면 인트로에서도 부드럽게(에너지 0.5, 세기 ×0.75) 친다 */
      if (s.role === 'intro' && G.drums !== 'dance' && !song.introDrums) { if (e > 0.25 && k === s.n - 1) for (const t of [12, 13, 14, 15]) D(t, G.drums === 'anthem' ? 'timpL' : 'snare', 0.25 + (t - 12) * 0.08); continue; }
      if (s.role === 'outro' && k > 0) continue;
      if (k === 0 && (s.role === 'chorus' || s.role === 'bridge')) D(0, 'crash', 0.5);
      if (G.drums === 'ballad') {
        if (e < 0.5) continue;
        if (e < 0.75) { D(0, 'kick', 0.5); D(4, 'rim', 0.35); D(12, 'rim', 0.35); for (let t = 0; t < 16; t += 4) D(t + 2, 'hat', 0.18); }
        else { D(0, 'kick', 0.65); D(10, 'kick', 0.45); D(4, 'snare', 0.55); D(12, 'snare', 0.6); for (let t = 0; t < 16; t += 2) D(t, 'hat', t % 4 ? 0.16 : 0.24); }
      } else if (G.drums === 'pop') {
        D(0, 'kick', 0.7); D(8, 'kick', 0.6); if (e > 0.6) D(6, 'kick', 0.45);
        D(4, 'snare', 0.6); D(12, 'snare', 0.62);
        const step = e > 0.85 ? 1 : 2; for (let t = 0; t < 16; t += step) D(t, 'hat', t % 4 === 0 ? 0.3 : 0.18);
      } else if (G.drums === 'ost') {
        /* 감성 게임 OST(규칙): 낮은 에너지는 킥 1·3박 + 림 2·4박 + 8분 하이햇, 높으면 스네어·8분 뒤 킥, 후렴은 16분 하이햇 */
        if (e < 0.55) { D(0, 'kick', 0.55); D(8, 'kick', 0.48); D(4, 'rim', 0.32); D(12, 'rim', 0.34); for (let t = 0; t < 16; t += 2) D(t, 'hat', t % 4 === 0 ? 0.22 : 0.14); }
        else { D(0, 'kick', 0.66); D(6, 'kick', 0.4); D(8, 'kick', 0.58); if (e > 0.8) D(14, 'kick', 0.38); D(4, 'snare', 0.56); D(12, 'snare', 0.6);
          const step = e > 0.8 ? 1 : 2; for (let t = 0; t < 16; t += step) D(t, 'hat', t % 4 === 0 ? 0.26 : (t % 2 ? 0.1 : 0.17)); }
      } else if (G.drums === 'battle') {
        /* 전투(규칙): 킥 1·2박 반·3박·4박 반, 스네어 2·4박, 16분 하이햇(높으면), 마디 끝 탐 */
        for (const t of e > 0.7 ? [0, 3, 6, 8, 11, 14] : [0, 6, 8]) D(t, 'kick', 0.72); D(4, 'snare', 0.7); D(12, 'snare', 0.74);
        const step = e > 0.7 ? 1 : 2; for (let t = 0; t < 16; t += step) D(t, 'hat', t % 4 === 0 ? 0.3 : 0.16);
        if (k % 4 === 3) for (const [t, n] of [[12, 'tomH'], [13, 'tomH'], [14, 'tomM'], [15, 'tomL']]) D(t, n, 0.5);
      } else if (G.drums === 'anthem') {
        /* 웅장한 환희(규칙): 벌스는 큰북 2마디에 한 번, 프리는 큰북 1·3박 + 팀파니 당김, 후렴은 큰북 4분 행진 + 마디 끝 팀파니.
           다음 섹션이 후렴이면 마지막 마디에 심벌 스웰(2초 크레셴도)이 다음 첫 박에 닿게 */
        if (e < 0.6) { if (k % 2 === 0) D(0, 'bdrum', 0.5); }
        else if (e < 0.8) { D(0, 'bdrum', 0.68); D(8, 'bdrum', 0.55); D(10, 'timpL', 0.48); if (lastBar) for (const t of [12, 13, 14, 15]) D(t, t < 14 ? 'timpH' : 'timpL', 0.42 + (t - 12) * 0.07); }
        else { for (const t of [0, 4, 8, 12]) D(t, 'bdrum', t === 0 ? 0.85 : 0.6); D(14, 'timpH', 0.5); D(15, 'timpL', 0.58); if (k % 4 === 3) D(12, 'susc', 0.4); }
        const nx = song.secs[song.secs.indexOf(s) + 1];
        if (lastBar && nx && nx.role === 'chorus') D(Math.max(0, 16 - Math.round(2.0 / (60 / song.tempo / 4))), 'swell', 0.8);
      } else if (song.pan) { /* 사물놀이는 구간 단위로 따로 친다(samulDrums) */
        break;
      } else if (G.drums === 'jangdan') {
        /* 장단(v1.34, 규칙 — GRAMMAR §29). 국악 킷(49): tomL 덩 · snare 덕 · tomM 쿵 · rim 채 굴림 · kick 용고 · timpL 좌고 · bdrum 진고 · ohat 꽹과리 · hat 막은 꽹과리 · crash 징.
           u = 3분박 한 칸(12칸이 한 마디) */
        const u = 4 / 3, J = song.jang, loud = G.pad !== 'slowPad';
        if (J === 'hwimori') {   /* 휘모리: 덩 덕덕 쿵덕 쿵 */
          D(0, 'tomL', 0.74); D(4, 'snare', 0.56); D(6, 'snare', 0.46); D(8, 'tomM', 0.7); D(10, 'snare', 0.56); D(12, 'tomM', 0.62);
          D(0, 'kick', 0.8); D(8, 'kick', 0.66); if (e > 0.6) { D(3, 'kick', 0.4); D(6, 'kick', 0.5); D(12, 'kick', 0.55); D(14, 'snare', 0.34); }
          if (e >= 0.6) for (const [t, n, v] of [[0, 'ohat', 0.42], [4, 'ohat', 0.34], [6, 'hat', 0.3], [8, 'ohat', 0.38], [10, 'hat', 0.3], [12, 'ohat', 0.34]]) D(t, n, v * (0.6 + 0.5 * e));
        } else if (J === 'byeol') {
          /* 별달거리(규칙): 2소박 4박 휘모리 바탕. 벌스는 2마디 외침(장구 가볍게) → 2마디 사물 대답 "챙 채쟁 채쟁", 후렴은 사물이 몰아친다 */
          const call = s.role === 'verse' && k % 4 < 2;
          if (call) { D(0, 'tomL', 0.5); D(4, 'snare', 0.3); D(8, 'tomM', 0.42); D(12, 'snare', 0.32); D(0, 'kick', 0.4); D(8, 'kick', 0.34); if (k % 4 === 1) { D(14, 'snare', 0.4); D(15, 'snare', 0.46); } }
          else if (s.role === 'chorus' || s.role === 'post') {
            for (let t = 0; t < 16; t++) { const a = t % 4 === 0; D(t, a || t % 4 === 2 ? 'ohat' : 'hat', a ? 0.44 : t % 4 === 2 ? 0.3 : 0.22); }
            for (const [t, n, v] of [[0, 'tomL', 0.76], [2, 'snare', 0.44], [4, 'tomL', 0.62], [6, 'snare', 0.5], [7, 'snare', 0.36], [8, 'tomM', 0.7], [10, 'snare', 0.54], [12, 'tomL', 0.62], [14, 'snare', 0.5], [15, 'snare', 0.4]]) D(t, n, v);
            for (const t of [0, 4, 8, 12]) D(t, 'kick', t % 8 ? 0.6 : 0.8); D(0, 'bdrum', 0.6); }
          else { for (const [t, v] of [[0, 0.56], [4, 0.44], [6, 0.52], [8, 0.44], [10, 0.54]]) { D(t, 'ohat', v); D(t, t % 4 ? 'snare' : 'tomL', v * 1.35); D(t, 'kick', v * 1.4); }
            D(0, 'crash', 0.4); D(12, 'tomM', 0.56); if (k % 4 === 3) for (const t of [13, 14, 15]) D(t, 'snare', 0.36 + (t - 12) * 0.06); }
        } else if (J === 'jajin') {   /* 자진모리: 덩 · · 쿵 · · 쿵 · 덕 쿵 · · */
          D(0, 'tomL', 0.74); D(3 * u, 'tomM', 0.62); D(6 * u, 'tomM', 0.66); D(8 * u, 'snare', 0.58); D(9 * u, 'tomM', 0.62);
          D(0, 'kick', 0.8); D(6 * u, 'kick', 0.64); if (e > 0.6) { D(3 * u, 'kick', 0.44); D(9 * u, 'kick', 0.5); D(5 * u, 'snare', 0.32); D(11 * u, 'snare', 0.36); }
          if (e >= 0.6) for (const [i, n, v] of [[0, 'ohat', 0.42], [2, 'hat', 0.28], [3, 'ohat', 0.34], [6, 'ohat', 0.38], [8, 'hat', 0.32], [9, 'ohat', 0.34], [11, 'hat', 0.26]]) D(i * u, n, v * (0.6 + 0.5 * e));
        } else if (J === 'gutgeori') {   /* 굿거리: 덩 기덕 쿵 더러러러 쿵 기덕 쿵 더러러러 */
          D(0, 'tomL', 0.56); D(2 * u, 'snare', 0.34); D(3 * u, 'tomM', 0.44); D(6 * u, 'tomM', 0.5); D(8 * u, 'snare', 0.36); D(9 * u, 'tomM', 0.44);
          if (e > 0.5) { D(2 * u - 0.4, 'rim', 0.2); D(8 * u - 0.4, 'rim', 0.2); for (const b of [4, 10]) for (let i = 0; i < 4; i++) D(b * u + i * u / 2, 'rim', 0.3 - i * 0.045); }
          if (e >= 0.7) { D(0, 'timpL', 0.5); D(6 * u, 'timpL', 0.4); }
        } else {   /* 느린 북(대하사극): 진고 한 박 · 좌고 받침 · 징 */
          D(0, 'bdrum', 0.86); if (e > 0.45) { D(8, 'timpL', 0.6); D(10, 'timpL', 0.42); }
          if (e >= 0.65) { D(0, 'kick', 0.6); D(6, 'kick', 0.4); D(12, 'tomM', 0.5); D(14, 'snare', 0.3); D(4, 'snare', 0.26); }
        }
        if (k === 0 && s.role !== 'chorus' && s.role !== 'bridge' && loud) D(0, 'crash', 0.34);
        if (lastBar && s.role !== 'outro' && e > 0.4) { const n = song.trip ? 6 : 8, st = song.trip ? u : 1; for (let i = 0; i < n; i++) D(8 + i * st, i % 2 ? 'snare' : 'tomM', (0.3 + 0.05 * i) * (loud ? 1 : 0.6)); if (loud && e > 0.6) for (let i = 2; i < n; i++) D(8 + i * st, 'hat', 0.16 + 0.04 * i); }
      } else if (G.drums === 'epic') {
        /* 에픽(규칙): 낮은 탐 1박·3박 반, 큰 스네어 3박(하프타임), 높은 에너지는 탐 16분 몰아치기 */
        D(0, 'tomL', 0.8); D(0, 'kick', 0.7); D(10, 'tomL', 0.6); D(8, 'snare', 0.75);
        if (e > 0.75) { for (const t of [12, 13, 14, 15]) D(t, t < 14 ? 'tomM' : 'tomL', 0.5 + (t - 12) * 0.06); for (let t = 0; t < 16; t += 4) D(t + 2, 'hat', 0.18); }
      } else if (G.drums === 'light') {
        /* 가벼운(규칙): 킥 1·3박, 박수 2·4박, 16분 셰이커 — 브이로그·캐주얼·광고 */
        D(0, 'kick', 0.55); D(8, 'kick', 0.5); if (e > 0.6) D(10, 'kick', 0.35); D(4, 'clap', 0.45); D(12, 'clap', 0.48);
        for (let t = 0; t < 16; t++) D(t, 'shaker', t % 2 ? 0.12 : 0.2);
        if (e > 0.8) D(14, 'tamb', 0.3);
      } else if (G.drums === 'lofi' || G.drums === 'boombap') {
        /* 로파이·붐뱁(규칙): 킥 1박·2박 반·3박 반, 스네어 2·4박, 8분 하이햇(스윙은 재생 때) */
        const hard = G.drums === 'boombap' ? 1 : 0.7;
        D(0, 'kick', 0.72 * hard); D(7, 'kick', 0.5 * hard); D(10, 'kick', 0.6 * hard); D(4, 'snare', 0.62 * hard); D(12, 'snare', 0.66 * hard);
        for (let t = 0; t < 16; t += 2) D(t, 'hat', t % 4 === 0 ? 0.24 : 0.15);
      } else if (G.drums === 'tropical') {
        /* 트로피컬(규칙): 킥 1·3박, 박수 2·4박, 뒷박 오픈 하이햇, 16분 셰이커 */
        D(0, 'kick', 0.7); D(8, 'kick', 0.65); D(4, 'clap', 0.5); D(12, 'clap', 0.55); for (const t of [2, 6, 10, 14]) D(t, 'ohat', 0.2);
        for (let t = 0; t < 16; t++) if (t % 2) D(t, 'shaker', 0.12);
      } else if (G.drums === 'march') {
        /* 팡파르 행진(규칙): 스네어 롤(16분) + 1박 킥·심벌 */
        D(0, 'kick', 0.7); for (let t = 0; t < 16; t++) D(t, 'snare', (t % 4 === 0 ? 0.5 : 0.22) * (e > 0.6 ? 1 : 0.7));
      } else if (G.drums === 'heartbeat') {
        /* 심장 박동(규칙): 킥 두 번(1박·1박 반 앞), 낮은 에너지는 마디마다 */
        D(0, 'kick', 0.55); D(3, 'kick', 0.4); if (e > 0.6) { D(8, 'kick', 0.5); D(11, 'kick', 0.36); }
      } else if (G.drums === 'pulse') {
        /* 던전 맥박(규칙): 낮은 탐 1·3박, 림 4박 */
        D(0, 'tomL', 0.42); D(8, 'tomL', 0.34); if (e > 0.5) D(12, 'rim', 0.22);
      } else if (G.drums === 'rock') {
        /* 록 드럼(규칙): 킥 1·3박(+ 높으면 8분 뒤 킥), 스네어 2·4박, 8분 하이햇 — 후렴은 4분 오픈 하이햇 */
        D(0, 'kick', 0.78); D(8, 'kick', 0.7); if (e > 0.6) { D(6, 'kick', 0.5); D(10, 'kick', 0.45); }
        D(4, 'snare', 0.7); D(12, 'snare', 0.72);
        if (e > 0.8) for (const t of [0, 4, 8, 12]) D(t + 2, 'ohat', 0.26); else for (let t = 0; t < 16; t += 2) D(t, 'hat', t % 4 === 0 ? 0.32 : 0.2);
      } else if (G.drums === 'citypop') {
        D(0, 'kick', 0.68); D(7, 'kick', 0.45); D(10, 'kick', 0.55); D(4, 'snare', 0.6); D(12, 'snare', 0.62); D(15, 'snare', 0.15);
        for (let t = 0; t < 16; t++) D(t, 'hat', t % 4 === 0 ? 0.28 : (t % 2 ? 0.1 : 0.18));
      } else if (G.drums === 'dance') {
        for (const t of [0, 4, 8, 12]) D(t, 'kick', 0.8);
        if (s.role === 'intro' || s.role === 'outro') continue;
        D(4, 'clap', 0.55); D(12, 'clap', 0.6); for (const t of [2, 6, 10, 14]) D(t, 'ohat', 0.28);
        if (e > 0.8) for (let t = 0; t < 16; t++) if (t % 2) D(t, 'hat', 0.14);
      }
      if (lastBar && s.role !== 'outro' && e > 0.4 && !['heartbeat', 'pulse', 'march', 'anthem', 'jangdan'].includes(G.drums)) for (const t of (G.drums === 'dance' ? [8, 10, 12, 13, 14, 15] : [12, 13, 14, 15])) D(t, 'snare', 0.3 + (t - 8) * 0.05);
    }
    if (song.pan) T.drums = samulDrums(song);
    T.drums.sort((a, b) => a.t - b.t);
    if (G.bassOct) for (const n of T.bass) n.p += G.bassOct;
    /* 곡 시작 편성(OPENINGS): 첫 섹션 앞 2마디(8마디 이상이면 4마디) */
    { const s0 = song.secs[0], a = s0.b0 * 16, z = a + Math.min(s0.n >= 8 ? 4 : 2, s0.n) * 16, inR = n => n.t >= a && n.t < z;
      if (opening === 'soft' && T.keys.length) {   /* 반주를 마디마다 길게 끄는 화음 하나로 */
        const byBar = {}; for (const n of T.keys) if (inR(n)) (byBar[Math.floor(n.t / 16)] = byBar[Math.floor(n.t / 16)] || new Set()).add(...(n.p === null ? n.chord : [n.p]));
        T.keys = T.keys.filter(n => !inR(n));
        for (const [b, ps] of Object.entries(byBar)) { const c = [...ps].sort((x, y) => x - y).filter((x, i, arr) => i === 0 || x - arr[i - 1] >= 2).slice(0, 5); T.keys.push({ t: b * 16, d: 16, p: null, chord: c, v: 0.36 }); }
        T.keys.sort((x, y) => x.t - y.t); }
      else if (opening === 'lateBass') T.bass = T.bass.filter(n => !inR(n));
      else if (opening === 'thin') T.keys = T.keys.filter(n => !inR(n) || n.t % 8 === 0);
      song.opening = opening;
      /* 마디 평가에 같이 남길 반주 규칙 표식(v1.23) — 어떤 무늬가 좋아요를 받는지 셀 수 있게 */
      song.arrTags = { opening, comp: G.comp, bass: G.bass, arp: [aLo, aHi], lh: [lLo, lHi], pop: [pbLo, pbHi], bal: [blLo, blHi], drive: [bLo, bHi], osti: [oLo, oHi, oLoMode] }; }   /* 베이스 트랙만 옥타브 옮기기(반주 오스티나토는 그대로) */
    return T;
  }

  /* ── 곡 생성 ── */
  /* ── 코드톤 마무리 검사(규칙): 조립된 멜로디를 실제 코드(전조 반영)에 대고 다시 본다.
     ① 코드 밖 음은 박자 사이 · 8분음표 이하 · 온음계 · 앞뒤 음이 2반음 이내 코드톤일 때만 남기고(경과음·이웃음), 나머지는 가까운 코드톤으로 옮긴다.
     ② 코드가 바뀌는 지점을 2칸 이상 넘어가는 음이 새 코드의 코드톤이 아니면 바뀌는 지점에서 자른다. */
  /* 남긴 마디 멜로디 + 모티브(v1.27, 규칙 — GRAMMAR §25):
     ① 남긴 마디에는 그 멜로디를 그대로(섹션 전조만큼 옮겨서).
     ② 남긴 마디 바로 다음 마디(같은 섹션, 남기지 않은 마디)는 남긴 마지막 마디의 리듬을 받아 코드 근음이 움직인 만큼 옮긴 반복진행(시퀀스)으로 잇는다.
     ③ 다른 섹션에서는 프레이즈 안 같은 자리(마디 % 4)에 0.35 확률로 그 리듬·윤곽을 코드에 맞춰 옮겨 심는다(전체가 한 모티브에서 자란 느낌).
     강박 코드톤은 뒤의 fitMelodyToChords가 맞춘다 */
  function keepMelody(r, melody, form, keptAt, chords, regs, keyRef) {
    const rootAt = t => { let c = chords[0]; for (const x of chords) { if (x.t <= t) c = x; else break; } return c.c.deg; };
    const fold = (p, lo, hi) => { while (p < lo) p += 12; while (p > hi) p -= 12; return p; };
    const put = (si, k, notes, dp) => {
      const sc = form.secs[si], b0 = (sc.b0 + k) * 16;
      for (let i = melody.length - 1; i >= 0; i--) if (melody[i].t >= b0 && melody[i].t < b0 + 16) melody.splice(i, 1);
      for (const n of notes) melody.push({ t: b0 + n.t, d: Math.min(n.d, 16 - n.t), p: fold(n.p + dp + (sc.shift || 0), regs.lo + (sc.shift || 0) - 2, regs.hi + (sc.shift || 0) + 2), v: n.v || (0.6 + 0.25 * sc.energy), sec: si, bar: sc.b0 + k });
    };
    const motifs = [];
    for (const [key, kb] of keptAt) { const [si, k] = key.split(':').map(Number); put(si, k, kb.mel.map(n => Object.assign({}, n, { p: n.p - (kb.shift || 0) })), 0); motifs.push({ si, k, kb }); }
    const isKept = (si, k) => keptAt.has(si + ':' + k);
    const done = new Set();
    /* ② 시퀀스 */
    for (const { si, k, kb } of motifs) {
      const sc = form.secs[si], nk = k + 1;
      if (nk >= sc.n || isKept(si, nk) || done.has(si + ':' + nk) || !kb.mel.length) continue;
      const from = rootAt((sc.b0 + k) * 16), to = rootAt((sc.b0 + nk) * 16);
      let dp = mod12(to - from); if (dp > 6) dp -= 12;
      put(si, nk, kb.mel.map(n => Object.assign({}, n, { p: n.p - (kb.shift || 0) })), dp); done.add(si + ':' + nk);
    }
    /* ③ 다른 섹션 같은 자리 */
    const byPos = {};
    for (const m of motifs) (byPos[m.k % 4] = byPos[m.k % 4] || []).push(m);
    form.secs.forEach((sc, si) => {
      if (sc.role === 'intro' || sc.role === 'outro') return;
      if (motifs.some(m => form.secs[m.si].L === sc.L)) return;   /* 남긴 마디가 있는 섹션은 ①②로 충분 */
      for (let k = 0; k < sc.n; k++) {
        const c = byPos[k % 4]; if (!c || done.has(si + ':' + k) || r() >= 0.35) continue;
        const m = c[Math.floor(r() * c.length)], ms0 = form.secs[m.si];
        if (!m.kb.mel.length || !melody.some(n => n.t >= (sc.b0 + k) * 16 && n.t < (sc.b0 + k + 1) * 16)) continue;   /* 원래 쉬던 마디는 그대로 쉰다 */
        let dp = mod12(rootAt((sc.b0 + k) * 16) - rootAt((ms0.b0 + m.k) * 16)); if (dp > 6) dp -= 12;
        put(si, k, m.kb.mel.map(n => Object.assign({}, n, { p: n.p - (m.kb.shift || 0) })), dp); done.add(si + ':' + k);
      }
    });
  }
  function fitMelodyToChords(song, melody) {
    const chords = song.chords;
    const at = t => { let lo = 0, hi = chords.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (chords[mid].t <= t) lo = mid; else hi = mid - 1; } return chords[lo]; };
    const kr = ch => song.keyRef + (ch.sec.shift || 0);
    const pcs = ch => melodyTones(ch.c).map(x => mod12(x + kr(ch)));
    const isCT = nt => pcs(at(nt.t)).includes(mod12(nt.p));
    let moved = 0, cut = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < melody.length; i++) {
        const nt = melody[i], ch = at(nt.t);
        if (!isCT(nt)) {
          const pv = melody[i - 1], nx = melody[i + 1];
          const near = (a, b) => a && b && Math.abs(a.p - b.p) >= 1 && Math.abs(a.p - b.p) <= 2 && b.t - (a.t + a.d) < 4;
          const passing = nt.t % 4 !== 0 && nt.d <= 2 && SCALE.has(mod12(nt.p - kr(ch))) && pv && nx && near(pv, nt) && near(nt, nx) && isCT(pv) && isCT(nx);
          if (!passing) {
            const ct = pcs(ch); let best = nt.p, bs = Infinity;
            for (let m = nt.p - 6; m <= nt.p + 6; m++) if (ct.includes(mod12(m))) { const pp = melody[i - 2], sc = Math.abs(m - nt.p) + (pv ? 0.3 * Math.abs(m - pv.p) : 0) + (m === (pv && pv.p) ? (pp && pp.p === pv.p ? 2.2 : 0.4) : 0);   /* v1.29: 같은 음이 세 번 이어지게 옮기지는 않는다 */ if (sc < bs) { bs = sc; best = m; } }
            if (best !== nt.p) { nt.p = best; moved++; }
          }
        }
        /* 코드 경계 넘김 */
        const nxt = chords.find(c => c.t > nt.t && c.t < nt.t + nt.d);
        if (nxt && nt.t + nt.d - nxt.t >= 2 && !pcs(nxt).includes(mod12(nt.p)) && nxt.t - nt.t >= 1) { nt.d = nxt.t - nt.t; cut++; }
      }
    }
    return { moved, cut };
  }
  /* ── 드럼 없는 장르의 받침 성부(규칙): 멜로디를 더 풍성하게.
     ① 화음 성부: 4칸(4분음표) 이상인 멜로디 음 아래에 3~9반음 아래의 코드톤(3도·6도 우선)을 함께 낸다.
     ② 응답 악구: 선율 구간에서 멜로디가 6칸 이상 쉬는 자리에 코드톤 3~4음 8분음표 분산화음(오르거나 내리거나)을 넣는다. */
  function makeCounter(rf, song, melody) {
    const out = [], chords = song.chords;
    const RS = {}, rs = si => (RS[si] = RS[si] || rf(si));   /* 섹션마다 따로 뽑은 난수 */
    const at = t => { let lo = 0, hi = chords.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (chords[mid].t <= t) lo = mid; else hi = mid - 1; } return chords[lo]; };
    const pcsAt = t => { const ch = at(t); return melodyTones(ch.c).map(x => mod12(x + song.keyRef + (ch.sec.shift || 0))); };
    const melodicAt = t => { const s = song.secs.find(x => t >= x.b0 * 16 && t < (x.b0 + x.n) * 16); return s && MELODIC.has(s.role) ? s : null; };
    for (const m of melody) {
      if (m.d < 4 || !melodicAt(m.t)) continue;
      const ct = pcsAt(m.t); let best = null;
      for (const iv of [3, 4, 8, 9, 5, 7]) if (ct.includes(mod12(m.p - iv))) { best = m.p - iv; break; }
      if (best !== null && rs(m.sec)() < 0.85) {
        const nx = chords.find(c => c.t > m.t && c.t < m.t + m.d);   /* 다음 코드와 부딪히면 코드가 바뀌는 지점에서 자른다 */
        const d = nx && !melodyTones(nx.c).map(x => mod12(x + song.keyRef + (nx.sec.shift || 0))).includes(mod12(best)) ? nx.t - m.t : m.d;
        out.push({ t: m.t, d, p: best, v: (m.v || 0.7) * 0.7 });
      }
    }
    for (let i = 0; i < melody.length - 1; i++) {
      const a = melody[i], b = melody[i + 1], g0 = a.t + a.d, gap = b.t - g0;
      const r = rs(a.sec);
      if (gap < 6 || !melodicAt(g0) || r() < 0.25) continue;
      const n = gap >= 10 ? 4 : 3, up = r() < 0.6;
      let p = a.p + (up ? -5 : 5);
      for (let k = 0; k < n; k++) {
        const t = g0 + 1 + k * 2; if (t + 2 > b.t) break;
        const ct = pcsAt(t);   /* 음마다 그 순간의 코드톤 */
        for (let j = 0; j < 12; j++) { p += up ? 1 : -1; if (ct.includes(mod12(p))) break; }
        out.push({ t, d: 2, p, v: 0.42 + 0.06 * k });
      }
    }
    return out.sort((x, y) => x.t - y.t);
  }
  /* ── 샘플 카테고리 ── */
  function styleInfo(id) {
    const St = STY()[id];
    if (!St || !St.n_songs) return null;
    const meta = St.meta || {}, q = St.tempo && St.tempo.q;
    const w = typeof meta.weight === 'number' ? Math.max(0, Math.min(1, meta.weight)) : (St.n_songs >= 5 ? 0.7 : 0.5);
    let tempo = null;
    /* style.json "tempo": "category" — 템포는 카테고리 범위 그대로(오케스트라·합창처럼 템포를 반·두 배로 잡기 쉬운 오디오 샘플) */
    if (q && q[0] && q[2] && meta.tempo !== 'category') { tempo = [Math.round(q[0]), Math.round(q[2])]; if (tempo[1] - tempo[0] < 8) { const m = (tempo[0] + tempo[1]) / 2; tempo = [Math.round(m - 4), Math.round(m + 4)]; } }
    /* 단조 확률: style.json minor(규칙)가 있으면 그것 — 서정 판타지는 샘플이 모두 장조지만 단3화음이 울린 시간이 37~44%로 단조 성격이 강하다 */
    return { n: St.n_songs, weight: w, tempo, minor: meta.minor !== undefined ? meta.minor : St.tempo ? St.tempo.minor_share : undefined, meta };
  }
  /* 기존 카테고리가 아닌 샘플 폴더는 base 카테고리의 편곡을 빌려 새 카테고리로 등록 */
  const STYLE_NAMES = [];
  function registerStyles() {
    STYLE_NAMES.length = 0; blendCache.clear();
    for (const id of Object.keys(GENRES)) if (GENRES[id].fromStyle && !STY()[id]) delete GENRES[id];
    for (const [id, St] of Object.entries(STY())) {
      const meta = St.meta || {};
      if (!GENRES[id] || GENRES[id].fromStyle) {
        const base = GENRES[meta.base] && !GENRES[meta.base].fromStyle ? meta.base : 'pop';
        /* style.json "arr": 바탕 카테고리 편곡 중 바꿀 것(드럼·반주·악기 등)만 */
        const ARR = ['drums', 'bass', 'comp', 'pad', 'lead', 'inst', 'counter', 'center', 'reverb', 'sparse', 'rhyT', 'harm', 'swing', 'keyChange', 'form', 'harmony', 'tempo'];
        const arr = Object.fromEntries(Object.entries(meta.arr || {}).filter(([k]) => ARR.includes(k)));
        GENRES[id] = Object.assign({}, GENRES[base], arr, { name: meta.name || id, group: meta.group && GROUPS[meta.group] ? meta.group : GENRES[base].group, ex: meta.ex || meta.name || id, fromStyle: true, base });
      }
      const nm = String(meta.name || ''), body = nm.includes(' · ') ? nm.split(' · ').slice(1).join('·') : nm;   /* "게임 · 추억·회상" → 추억, 회상 (앞 묶음 이름은 빼고) */
      const words = [...(meta.keywords || []), ...body.split('·').map(x => x.trim()).filter(x => x.length >= 2)];
      if (GENRES[id].fromStyle && words.length) STYLE_NAMES.push([id, words.map(x => x.toLowerCase())]);
    }
  }
  registerStyles();

  /* 원곡 진행은 기본 코드 방식(color)에서만 — 다채롭게·심플을 고르면 쓰지 않는다 */
  const hm_ok = (opts, G) => !['stats', 'simple', 'simple7'].includes(opts.harmony || G.harmony);
  /* 원곡 진행으로 한 섹션 채우기: 역할에 맞는 원곡 구간(없으면 비슷한 역할)을 그대로, 길면 앞부분(프리코러스는 끝부분), 짧으면 되풀이 */
  function copySection(r, ref, nBars, role) {
    const P = ref.phrases, alt = { chorus: ['chorus', 'verse'], post: ['chorus'], verse: ['verse', 'chorus'], pre: ['pre', 'verse', 'chorus'], bridge: ['bridge', 'verse', 'chorus'] }[role] || ['verse', 'chorus'];
    const k = alt.find(x => P[x] && P[x].length); if (!k) return null;
    const L = P[k], src = L.length > 1 && r() >= 0.75 ? L[1 + Math.floor(r() * (L.length - 1))] : L[0], n = nBars * 2;
    let t = [];
    if (k === 'pre' || (role === 'pre' && n < src.length)) t = src.slice(Math.max(0, src.length - n));
    while (t.length < n) t.push(...src);
    return t.slice(0, n).map(x => Object.assign(parseTok(x), { idm: 1 }));
  }
  /* 곡 끝음(v1.29, 규칙 — GRAMMAR §26): 마지막 멜로디 음이 으뜸음인 곡이 33%뿐이고 15%는 V 위의 레·파·시에서 멈췄다.
     ① 끝음이 으뜸화음 위의 3음·5음이면 절반은 가장 가까운 으뜸음으로, ② 으뜸화음이 아닌 화음 위에서 멈췄고 뒤에 으뜸화음이 오면
     그 첫 박에 으뜸음을 하나 더 놓는다(△7·△9로 끝나면 근음 대신 5음 — 7음과 부딪히지 않게). 루프 카테고리는 처음으로 돌아가므로 그대로 */
  function resolveEnding(r, song, melody, G, keptAt) {
    if (!melody.length || G.form === 'loop') return 0;
    const TON = song.mode === 'minor' ? 9 : 0, last = melody[melody.length - 1];
    /* 사용자가 남긴 마디(v1.27)의 음은 건드리지 않는다 */
    if (keptAt && song.secs[last.sec] && keptAt.has(last.sec + ':' + (Math.floor(last.t / 16) - song.secs[last.sec].b0))) return 0;
    const ci = (() => { for (let i = song.chords.length - 1; i >= 0; i--) if (song.chords[i].t <= last.t) return i; return 0; })();
    const ch = song.chords[ci], kr = song.keyRef + (ch.sec.shift || 0), pc = mod12(last.p - kr);
    let pLo = Infinity, pHi = -Infinity; for (const m of melody) { if (m.p < pLo) pLo = m.p; if (m.p > pHi) pHi = m.p; }   /* 곡이 이미 쓴 음역 안에서만 */
    const nearPc = (p, want) => { let best = null, bs = Infinity; for (let m = Math.max(pLo, p - 7); m <= Math.min(pHi, p + 7); m++) if (mod12(m - kr) === want) { const sc = Math.abs(m - p) + (m > p ? 0.5 : 0); if (sc < bs) { bs = sc; best = m; } } return best; };
    const m7 = c => c.q === 'M7' || c.q === 'M9';
    if (ch.c.deg === TON) {
      if (pc === TON || m7(ch.c)) return 0;
      const third = pc === mod12(TON + (song.mode === 'minor' ? 3 : 4)), fifth = pc === mod12(TON + 7);
      if ((third || fifth) && r() >= 0.5) return 0;
      const np = nearPc(last.p, TON); if (np === null) return 0;
      last.p = np; return 1;
    }
    const nx = song.chords.slice(ci + 1).find(c => c.c.deg === TON && (c.sec.shift || 0) === (ch.sec.shift || 0));
    if (!nx || nx.t >= song.bars * 16 || nx.t - (last.t + last.d) > 16) return 0;   /* 한 마디 넘게 떨어진 으뜸화음에는 붙이지 않는다 */
    if (last.t + last.d > nx.t) last.d = Math.max(1, nx.t - last.t);
    const si = song.secs.indexOf(nx.sec), np = nearPc(last.p, m7(nx.c) ? mod12(TON + 7) : TON);
    if (np === null) return 0;
    melody.push({ t: nx.t, d: Math.max(1, Math.min(nx.d, 8, song.bars * 16 - nx.t)), p: np, v: last.v, sec: si < 0 ? last.sec : si, bar: Math.floor(nx.t / 16) - (nx.sec.b0 || 0) });
    return 2;
  }
  /* 멜로디가 반주에 묻히지 않게(v1.29, 규칙 — GRAMMAR §26): 건반 트랙의 최고음이 같은 때의 멜로디 음 이상인 경우가
     테크 58%·칩튠 48%·브이로그 48%·발라드 36%·댄스 34%였다(댄스·칩튠은 음색도 같다).
     섹션에서 멜로디 음의 20% 넘게 덮이면 그 섹션 건반을 한 옥타브 내리고(최저음이 G2 아래로 가면 내리지 않음),
     그래도 멜로디 음 이상인 건반 음은 그 음만 한 옥타브 내린다 */
  /* 칸 맞추기(v1.36): 구간의 장단이 3분박이면 8분 자리(2칸), 굿거리는 4분 자리(4칸)로 당겨 놓고, 재생 때 뒷자리를 셋째 칸으로 민다(swingAt) */
  function snapPan(song, ns) {
    ns.sort((a, b) => a.t - b.t);
    for (let i = 0; i < ns.length; i++) { const x = ns[i], g = gridAt(song, x.t), q = g === 6 ? 4 : g === 3 ? 2 : 1, o = x.t % q; if (!o) continue; const pv = ns[i - 1], to = x.t - o;
      if (!pv || pv.t < to) { if (pv && pv.t + pv.d > to) pv.d = to - pv.t; x.t = to; x.d += o; } else { pv.d = Math.max(pv.d, x.t + x.d - pv.t); ns.splice(i--, 1); } }
  }
  const secAt = (song, t) => song.secs.find(s => t >= s.b0 * 16 && t < (s.b0 + s.n) * 16) || song.secs[song.secs.length - 1];
  const gridAt = (song, t) => { const s = secAt(song, t); return s && s.jang ? JANG[s.jang][1] : 2; };
  /* 그 자리의 재생 시각(16분). 재생기와 MIDI가 같이 쓴다 */
  function swingAt(song, t, drums) {
    if (song.pan) { if (drums) return t; const g = gridAt(song, t - 0.001 < 0 ? 0 : t); return g === 3 && t % 4 === 2 ? t + 2 / 3 : g === 6 && t % 8 === 4 ? t + 4 / 3 : t; }
    return t;
  }
  /* 3분박 장단(v1.34, 규칙): 16분 홀수 자리에서 시작하는 음은 앞 8분 자리로 당기고(비어 있을 때) 아니면 앞 음에 합친다 → 재생 때 8분 뒷박이 셋째 칸으로 간다 */
  function snapTriple(ns) {
    ns.sort((a, b) => a.t - b.t);
    for (let i = 0; i < ns.length; i++) { const x = ns[i], pv = ns[i - 1]; if (x.t % 2 === 0) continue;
      if (!pv || pv.t < x.t - 1) { if (pv && pv.t + pv.d > x.t - 1) pv.d = x.t - 1 - pv.t; x.t--; x.d++; }
      else { pv.d = x.t + x.d - pv.t; ns.splice(i--, 1); } }
  }
  /* 간주 멜로디와 듀엣(v1.33, 규칙 — GRAMMAR §28). opts.ev ≥ 2에서만 */
  const INST_OF = k => ({ guitar: 'nylon', egtr: 'odgtr', pluck: 'harp', pad: 'warmpad' }[k] || k);
  const SOLO_BY = { piano: ['violin', 'flute'], epiano: ['flute', 'sax'], flute: ['clarinet', 'violin', 'nylon'], celesta: ['flute', 'vibes'], vibes: ['flute', 'sax'], bell: ['flute', 'vibes'], glock: ['clarinet', 'vibes'],
    nylon: ['flute', 'violin'], steel: ['flute', 'violin'], sax: ['vibes', 'cleangtr'], violin: ['flute', 'cello'], odgtr: ['epiano', 'cleangtr'], square: ['saw'], saw: ['square'], harp: ['flute', 'epiano'], horn: ['violin', 'trumpet'],
    taepyeongso: ['ajaeng', 'gayageum'], piri: ['ajaeng', 'gayageum'], gayageum: ['ajaeng', 'saenghwang'], ajaeng: ['gayageum', 'horn'], saenghwang: ['gayageum'], yanggeum: ['gayageum', 'flute'],
    whistle: ['nylon', 'clarinet'], clarinet: ['bassoon', 'vibes'], trumpet: ['horn', 'violin'], brass: ['violin', 'horn'], choir: ['violin', 'flute'], strings: ['horn', 'flute'] };
  const RANGE = { flute: [60, 96], violin: [55, 96], clarinet: [52, 88], sax: [52, 82], nylon: [45, 79], steel: [45, 79], vibes: [53, 89], glock: [79, 104], celesta: [65, 100], epiano: [45, 88], piano: [40, 96], cello: [40, 72], bassoon: [36, 66],
    trumpet: [55, 80], horn: [44, 74], cleangtr: [45, 82], odgtr: [45, 84], square: [48, 92], saw: [48, 92], taepyeongso: [66, 90], gayageum: [43, 79], ajaeng: [43, 76], saenghwang: [67, 94], yanggeum: [52, 86] };
  const leadKeyOf = song => INST_OF(song.leadOverrideKey || (song.inst && song.inst.melody) || song.lead);
  /* 간주: 전에는 절반이 반주만 남아 '고장난' 것처럼 들렸다. 다른 악기가 후렴 훅을 그 자리 코드에 맞춰 연주하거나(55%) 새 선율을 연주한다.
     12마디 이상이면 뒤 절반은 메인 악기가 이어받고, 듀엣 곡은 처음부터 메인이 연주한다(서브가 화음) */
  function makeInterlude(song, form, composed, melody, chordsAt, M, G, regs, keyRef, opts) {
    const lead = INST_OF(opts.lead && LEADS[opts.lead] ? opts.lead : (song.inst && song.inst.melody) || G.lead), rk = mulberry32(song.seed ^ 0x1f83d9ab);
    const own = G.counter ? INST_OF((song.inst && song.inst.counter) || G.counter) : null, cand = SOLO_BY[lead] || ['flute', 'violin'];
    song.duet = !!opts.duet;
    song.counterKey = opts.duet ? INST_OF(opts.duetWith && LEADS[opts.duetWith] ? opts.duetWith : lead) : own && own !== lead && RANGE[own] ? own : cand[Math.floor(rk() * cand.length)];
    if (!INST[song.counterKey]) song.counterKey = 'flute';
    const solo = [], hook = composed[(form.secs.find(s => s.role === 'chorus') || {}).L];
    form.secs.forEach((s, si) => {
      const t0 = s.b0 * 16, t1 = t0 + s.n * 16;
      if (s.role !== 'inst' || s.n < 2 || melody.some(m => m.sec === si)) return;
      const pk = melody.filter(m => m.t >= t0 && m.t < t1).reduce((a, m) => Math.min(a, m.t), t1);   /* 다음 섹션의 픽업이 시작되면 자리를 비켜 준다 */
      const r = mulberry32(song.secSeeds[s.L].m ^ Math.imul(si + 1, 0x5be0cd19)), as = Object.assign({}, s, { role: 'verse' });
      const rg = hook ? hook.rg : regs, base = hook && r() < 0.55 && s.n <= 16 ? hook.notes.filter(x => x.t >= 0) : null;
      let ns = [];
      if (base && base.length) { const L = Math.max(...base.map(x => x.bar)) + 1; for (let b = 0; b < s.n; b += L) for (const x of base) if (x.t + b * 16 < s.n * 16) ns.push(Object.assign({}, x, { t: x.t + b * 16, bar: x.bar + b })); }
      if (ns.length < s.n) ns = composeSection(r, as, chordsAt(s), M, G, rg, null, keyRef).filter(x => x.t >= 0);
      ns = ns.map(x => ({ t: t0 + x.t, d: Math.min(x.d, s.n * 16 - x.t), p: x.p + (s.shift || 0), v: 0.62 + 0.2 * s.energy, sec: si, bar: x.bar })).filter(x => x.d > 0).sort((a, b) => a.t - b.t);
      for (let i = 0; i < ns.length - 1; i++) if (ns[i].t + ns[i].d > ns[i + 1].t) ns[i].d = Math.max(1, ns[i + 1].t - ns[i].t);
      ns = ns.filter(x => x.t < pk); for (const x of ns) x.d = Math.min(x.d, pk - x.t);
      if (song.trip) snapTriple(ns);
      fitMelodyToChords(song, ns);
      const back = song.duet ? 0 : s.n >= 12 ? s.n >> 1 : s.n;
      for (const x of ns) (x.t < t0 + back * 16 ? solo : melody).push(x);
    });
    melody.sort((a, b) => a.t - b.t);
    for (let i = 0; i < melody.length - 1; i++) if (melody[i].t + melody[i].d > melody[i + 1].t) melody[i].d = Math.max(1, melody[i + 1].t - melody[i].t);
    /* 악기 음역에 들게 옥타브 이동 */
    if (solo.length && RANGE[song.counterKey]) { const [lo, hi] = RANGE[song.counterKey]; let bs = Infinity, bo = 0; for (const o of [0, -12, 12, -24, 24]) { const c = solo.filter(x => x.p + o < lo || x.p + o > hi).length + Math.abs(o) / 100; if (c < bs) { bs = c; bo = o; } } for (const x of solo) x.p += bo; }
    return solo;
  }
  /* 서브 트랙(counter)을 멜로디만큼 키우고, 원래의 작은 대선율은 세기를 낮춰 전처럼 뒤에 둔다. 듀엣이면 대선율 대신 듀엣 화음 */
  function mixCounter(song, melody, solo, G, opts) {
    let C = song.tracks.counter;
    if (song.duet) C = makeDuet(song, melody);
    else for (const n of C) n.v *= 0.64;
    song.solo = solo; song.tracks.counter = C.concat(solo).sort((a, b) => a.t - b.t);
    song.counterFront = true;
  }
  /* 듀엣 화음(규칙): 가수 둘처럼 — 후렴·포스트·간주는 줄곧 같은 리듬으로, 벌스·프리·브리지는 4마디 혼자 → 4마디 함께.
     코드음 위에서는 3도·6도 아래의 코드음, 짧은 경과음 위에서는 온음계 3도·6도 아래. 혼자 부르는 자리의 긴 쉼에는 서브가 짧게 대답한다.
     음을 끄는 동안 코드가 바뀌어 부딪히면 그 자리에서 새 코드음으로 옮긴다 */
  function makeDuet(song, melody) {
    const out = [], chords = song.chords, [lo] = RANGE[song.counterKey] || [48, 96];
    const at = t => { for (let i = chords.length - 1; i >= 0; i--) if (chords[i].t <= t) return chords[i]; return chords[0]; };
    const kr = ch => song.keyRef + (ch.sec.shift || 0), pcs = ch => melodyTones(ch.c).map(x => mod12(x + kr(ch)));
    let ph = null;
    const pick = (m, ch, short) => {
      const ct = pcs(ch), inCT = ct.includes(mod12(m)); let best = null, bs = Infinity;
      for (const iv of [3, 4, 8, 9, 5, 7, 12, -3, -4, -8, -9]) {
        const p = m - iv, ok = short && !inCT ? SCALE.has(mod12(p - kr(ch))) && [3, 4, 8, 9].includes(Math.abs(iv)) : ct.includes(mod12(p));
        if (!ok || p < lo) continue;
        const sc = ({ 3: 0, 4: 0, 8: 1, 9: 1, 5: 2.2, 7: 3.5, 12: 5 }[Math.abs(iv)]) + (iv < 0 ? 4 : 0) + (ph === null ? 0 : 0.22 * Math.abs(p - ph));
        if (sc < bs) { bs = sc; best = p; }
      }
      return best;
    };
    song.secs.forEach((s, si) => {
      const all = ['chorus', 'post', 'inst'].includes(s.role), t0 = s.b0 * 16, ms = melody.filter(m => m.sec === si);
      const together = t => all || s.n < 8 || Math.floor((t - t0) / 64) % 2 === 1;
      ms.forEach((m, i) => {
        if (together(m.t)) {
          const ch = at(m.t), end = m.t + m.d, nx = chords.find(c => c.t > m.t && c.t < end), p = pick(m.p, ch, m.d <= 2 && m.t % 4 !== 0), v = (m.v || 0.7) * 1.0;
          if (p === null) return;
          if (nx && !pcs(nx).includes(mod12(p))) { out.push({ t: m.t, d: nx.t - m.t, p, v, sec: si }); ph = p; const q = pick(m.p, nx, false); if (q !== null && end - nx.t >= 2) { out.push({ t: nx.t, d: end - nx.t, p: q, v: v * 0.92, sec: si }); ph = q; } }
          else { out.push({ t: m.t, d: m.d, p, v, sec: si }); ph = p; }
        } else {
          const g0 = m.t + m.d, nxm = melody[melody.indexOf(m) + 1], gap = (nxm ? nxm.t : t0 + s.n * 16) - g0;
          if (gap < 6 || i < 1) return;
          /* 대답: 방금 메인이 부른 마지막 두 음을 코드음으로 옮겨 따라 한다 */
          const src = ms.slice(Math.max(0, i - 1), i + 1); let t = g0 + (g0 % 2);
          for (const x of src) { const d = Math.min(4, Math.max(2, x.d)); if (t + d > g0 + gap) break; const p = pick(x.p, at(t), false); if (p !== null) { out.push({ t, d, p, v: 0.6, sec: si }); ph = p; } t += d; }
        }
      });
    });
    return out.sort((a, b) => a.t - b.t);
  }
  function clearMelody(song, melody) {
    const K = song.tracks.keys; if (!K || !K.length || !melody.length) return { secs: 0, notes: 0 };
    const ps = e => e.chord ? e.chord : [e.p];
    let nSec = 0, nNote = 0;
    song.secs.forEach((sc, si) => {
      const t0 = sc.b0 * 16, t1 = t0 + sc.n * 16;
      const ms = melody.filter(m => m.sec === si && m.d >= 2), ks = K.filter(e => e.t < t1 && e.t + e.d > t0 && e.t >= t0);
      if (ms.length < 3 || !ks.length) return;
      const over = () => { let u = 0; for (const m of ms) { let top = -1; for (const e of ks) if (e.t <= m.t && e.t + e.d > m.t) for (const p of ps(e)) if (p !== null && p !== undefined && p > top) top = p; if (top >= m.p) u++; } return u / ms.length; };
      if (over() <= 0.2) return;
      let lo = Infinity; for (const e of ks) for (const p of ps(e)) if (p !== null && p !== undefined && p < lo) lo = p;
      if (lo - 12 >= 43) { for (const e of ks) { if (e.chord) e.chord = e.chord.map(p => p - 12); else if (e.p !== null && e.p !== undefined) e.p -= 12; } nSec++; }
      for (const e of ks) {
        let mp = Infinity; for (const m of ms) if (m.t < e.t + e.d && m.t + m.d > e.t && m.p < mp) mp = m.p;
        if (mp === Infinity) continue;
        if (e.chord) { if (e.chord.some(p => p >= mp && p - 12 >= 36)) { e.chord = e.chord.map(p => (p >= mp && p - 12 >= 36 ? p - 12 : p)); nNote++; } }
        else if (e.p !== null && e.p !== undefined && e.p >= mp && e.p - 12 >= 36) { e.p -= 12; nNote++; }
      }
    });
    return { secs: nSec, notes: nNote };
  }
  function generate(opts) {
    if (!RAW()) throw new Error('POP_STATS가 없습니다');
    const refKey = typeof opts.ref === 'object' && opts.ref ? 'custom' : (REFS[opts.ref] ? opts.ref : 'kr');
    const genre = GENRES[opts.genre] ? opts.genre : 'ballad', G = GENRES[genre];
    /* 이 카테고리에 샘플 분석 통계가 있으면 그것을 높은 비중(기본 70%)으로, 나머지는 참고 자료 비중대로 */
    const SI = opts.style === false ? null : styleInfo(genre);
    let wts = refWeights(refKey === 'custom' ? opts.ref : refKey);
    if (SI) { wts = Object.fromEntries(Object.entries(wts).map(([k, v]) => [k, v * (1 - SI.weight)])); wts['style:' + genre] = SI.weight; }
    CUR = stats(wts); SCALE = G.penta ? PENTA : DIATONIC;
    const seed = (opts.seed === undefined ? (Date.now() & 0xffffff) : opts.seed) >>> 0;
    /* 단계별 시드: 같은 곡에서 코드만·멜로디만 다시 만들 수 있게 (harmSeed·melSeed를 주면 그 단계만 바뀐다) */
    const hs = (opts.harmSeed === undefined ? seed : opts.harmSeed) >>> 0, ms = (opts.melSeed === undefined ? seed : opts.melSeed) >>> 0;
    const r = mulberry32(seed), rh = mulberry32(hs ^ 0x9e3779b9), rm = mulberry32(ms ^ 0x85ebca6b), ra = mulberry32((seed ^ hs) ^ 0xc2b2ae35), rc = mulberry32(ms ^ 0x27d4eb2f);
    const minorP = SI && SI.minor !== undefined ? SI.minor : G.minor, tRange = SI && SI.tempo ? SI.tempo : G.tempo;
    /* 원곡 코드 진행(v1.21, style.json copy): 레퍼런스 카테고리는 코드 시드로 원곡 하나를 골라 섹션마다 그 곡의 진행을 그대로 쓴다.
       조성·템포도 그 곡을 따른다(문장으로 장·단조를 정했으면 맞는 곡만) */
    const STc = SI ? STY()[genre] : null, refsC = STc && STc.ref_songs, rmode = r();
    let refSong = null;
    if (refsC && refsC.length && opts.copy !== false && hm_ok(opts, G)) {
      const rr = mulberry32(hs ^ 0x7f4a7c15), pool = refsC.filter(x => !(opts.mode === 'minor' || opts.mode === 'major') || x.mode === opts.mode);
      if (pool.length && rr() < ((STc.meta || {}).copy || 0)) { const u = rr(), any = refsC[Math.floor(u * refsC.length)]; refSong = pool.includes(any) ? any : pool[Math.floor(u * pool.length)]; }   /* 장·단조가 정해진 레시피도 처음과 같은 곡을 고르게(v1.32) */
    }
    const mode = opts.mode === 'minor' || opts.mode === 'major' ? opts.mode : refSong ? refSong.mode : (rmode < minorP ? 'minor' : 'major');
    /* v1.32: 조·템포를 정해 줘도 난수는 똑같이 뽑는다 — 레시피(정해진 조·템포)로 다시 만들 때 뒤의 형식이 밀리지 않게(저장한 곡 720개 중 81개만 같던 버그) */
    const rTonic = Math.floor(r() * 12), rTempo = r();
    const tonic = opts.tonic !== undefined ? mod12(opts.tonic) : G.keys ? mod12(G.keys[rTonic % G.keys.length] + (mode === 'minor' ? 9 : 0)) : rTonic;
    const keyRef = mode === 'minor' ? mod12(tonic + 3) : tonic;   /* 통계는 나란한조 장조 기준 */
    let tempo = opts.tempo || Math.round(tRange[0] + (tRange[1] - tRange[0]) * rTempo);
    if (refSong && !opts.tempo) tempo = Math.round(refSong.tempo - 3 + (tempo - tRange[0]) / Math.max(1, tRange[1] - tRange[0]) * 6);
    if (!opts.tempo && opts.tempoBias) tempo = Math.round(tempo + opts.tempoBias * 10);
    const pan = G.pan && (!G.panEv || (opts.ev || 0) >= G.panEv);   /* 사물놀이 판(v1.36). 별달거리의 옛 레시피(ev < 3)는 옛 형식 그대로 */
    const form = pan ? planPan(seed, G, opts) : planForm(r, { length: opts.length || 'full', form: G.form, intro: !!opts.intro });   /* 길이 기본은 모두 전체(2절 이상), 짧게는 직접 고를 때만 */
    /* 코드 방식: 옵션·문장 > 카테고리 기본(G.harmony) > 심플 */
    const HM = ['color', 'stats', 'simple', 'simple7'];
    const hm = HM.includes(opts.harmony) ? opts.harmony : (HM.includes(G.harmony) ? G.harmony : 'color');
    /* 섹션 시드(v1.17): 섹션 종류(A·B·C…)마다 코드 시드 h·멜로디 시드 m. opts.secSeeds로 일부만 주면 그 섹션만 바뀐다
       (앱: 섹션 하나만 다시 · 멜로디만 다시 · 이 섹션만 남기고 다시 · 고정). 안 주면 harmSeed·melSeed와 섹션 글자에서 정해진다 */
    const hashL = L => { let h = 2166136261; for (const c of String(L)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
    const given = opts.secSeeds || {}, secSeeds = {};
    for (const L of [...new Set(form.secs.map(x => x.L))]) {
      const g = given[L] || {};
      secSeeds[L] = { h: (g.h === undefined ? (hs ^ hashL(L)) : g.h) >>> 0, m: (g.m === undefined ? (ms ^ hashL(L) ^ 0x5bd1e995) : g.m) >>> 0 };
    }
    const opt = { mode, genre, refSong, dreamy: !!opts.dreamy, ev: opts.ev || 0, warm: (opts.ev || 0) >= 1 && isWarmKeep(opts.keep, mode), style: SI ? { id: genre, w: SI.weight } : null, harmony: hm, rngH: L => mulberry32(secSeeds[L].h ^ 0x9e3779b9) };
    const H = planHarmony(rh, form, opt, G);
    if (G.penta && mode === 'minor') for (const c of H.chords) if (c.c.deg === 7 && c.c.q === '7') c.c = Object.assign({}, c.c, { q: 'M' });   /* 사극 단조의 ♭VII는 3화음으로(♭VII7은 블루스 색) */
    /* 전조: 마지막 후렴 묶음 +2(또는 +1) */
    const chorusIdx = form.secs.map((s, i) => s.role === 'chorus' ? i : -1).filter(i => i >= 0);
    let kc = opts.keyChange === true || (opts.keyChange !== false && r() < G.keyChange);
    if (chorusIdx.length < 2 || opts.length === 'short') kc = false;
    let shiftUp = 0;
    if (kc) { shiftUp = r() < 0.6 ? 2 : 1; let i = chorusIdx[chorusIdx.length - 1]; while (i > 0 && form.secs[i - 1].role === 'chorus') i--; for (let j = i; j < form.secs.length; j++) form.secs[j].shift = shiftUp;
      /* 전조 직전 반마디에 새 조의 V7(규칙) — 갑자기 올라가는 느낌 대신 끌려 올라가게 */
      const t0 = form.secs[i].b0 * 16 - 8, k = H.chords.findIndex(c => c.t <= t0 && c.t + c.d > t0);
      /* v1.19: 새 후렴 첫 코드가 아니라 새 조 으뜸화음의 V7(후렴이 vi로 시작하면 V7→vi 거짓 종지). 옛 조 기준 근음 = 으뜸 + 전조 폭 + 7 */
      const tgt = H.chords.find(c => c.t >= t0 + 8);
      if (k >= 0 && tgt) { const c = H.chords[k], piv = { deg: mod12((mode === 'minor' ? 9 : 0) + shiftUp + 7), q: '7', bass: null };
        if (c.t < t0) { H.chords.splice(k + 1, 0, { t: t0, d: c.t + c.d - t0, c: piv, sec: c.sec }); c.d = t0 - c.t; } else c.c = piv;
        /* V7 앞 코드가 원래 다음 코드로 가던 장식(부속7 등)이었으면 조 안 코드로 */
        const pi = H.chords.findIndex(c2 => c2.c === piv), pv = H.chords[pi - 1];
        if (pv && !chordOK(pv.c, piv, mode)) pv.c = simplifyChord(pv.c, piv, mode, null, false);
        /* V7 앞 화음이 새 조의 ii·IV·I가 아니면(셋온음·반음으로 들어가면) V7 앞 반마디를 새 조 ii(단조 iv)로 */
        if (pv && !approachOK(pv.c, piv, 'piv')) { const a = approachChord(piv, 'piv', mode);
          if (pv.t + pv.d - 8 > pv.t && pv.sec === H.chords[pi].sec) { H.chords.splice(pi, 0, { t: pv.t + pv.d - 8, d: 8, c: a, sec: pv.sec }); pv.d -= 8; } else pv.c = a; } } }
    /* 남긴 마디(v1.27): opts.keep = [{ L, k, ch: [{t, d, c}], mel: [{t, d, p, v}], shift }] — 섹션 글자 L의 k번째 마디 코드·멜로디를
       그 섹션이 나오는 모든 자리에 그대로 둔다(코드는 조 기준 도수라 전조해도 맞다). 나머지는 새로 만들고, 멜로디는 아래에서 모티브로 잇는다 */
    const keep = Array.isArray(opts.keep) ? opts.keep.filter(x => x && form.secs.some(s => s.L === x.L && x.k >= 0 && x.k < s.n)) : [];
    const keptAt = new Map();   /* '섹션 번호:마디' → 남긴 마디 */
    for (const kb of keep) form.secs.forEach((sc, si) => { if (sc.L === kb.L && kb.k < sc.n) keptAt.set(si + ':' + kb.k, kb); });
    if (keptAt.size) {
      for (const [key, kb] of keptAt) {
        const si = +key.split(':')[0], sc = form.secs[si], b0 = (sc.b0 + kb.k) * 16, b1 = b0 + 16;
        /* 그 마디에 걸친 코드를 잘라 내고 남긴 코드를 넣는다 */
        const out = [];
        for (const c of H.chords) {
          if (c.t + c.d <= b0 || c.t >= b1) { out.push(c); continue; }
          if (c.t < b0) out.push(Object.assign({}, c, { d: b0 - c.t }));
          if (c.t + c.d > b1) out.push(Object.assign({}, c, { t: b1, d: c.t + c.d - b1 }));
        }
        for (const kc of kb.ch) out.push({ t: b0 + kc.t, d: Math.min(kc.d, 16 - kc.t), c: Object.assign({}, kc.c, { idm: 1 }), sec: sc, kept: 1 });
        out.sort((a, b) => a.t - b.t); H.chords = out;
      }
      /* 남긴 마디 바로 앞 코드가 남긴 첫 코드로 자연스럽게 가지 않으면 다듬는다(앞쪽만, 남긴 코드는 건드리지 않는다) */
      for (let i = 1; i < H.chords.length; i++) { const a = H.chords[i - 1], b = H.chords[i];
        if (b.kept && !a.kept && !chordOK(a.c, b.c, mode)) a.c = simplifyChord(a.c, b.c, mode, H.chords[i - 2] ? H.chords[i - 2].c : null, false); }
    }
    /* 음역: 실측 곡 음역 중앙값 17반음, 후렴은 벌스보다 +3 */
    const C0 = G.center + mod12(keyRef - G.center + 12) - (mod12(keyRef - G.center + 12) > 6 ? 12 : 0);
    const regs = { lo: C0 - 7, hi: C0 + 11, center: C0, top: C0 + 10 };
    const strict = opts.melody !== 'stats';   /* 기본: 코드 구성음 멜로디(규칙). 'stats'면 실측 분포 그대로(경과음·반음 많음) */
    const M = makeMelodyModel(G, strict);
    const song = { seed, harmSeed: hs, melSeed: ms, genre, genreName: G.name, mode, tonic, keyRef, tempo, bars: form.bars, secs: form.secs, chords: H.chords, template: form.template, keyChange: shiftUp, ref: refKey, refName: refKey === 'custom' ? '사용자 비중' : REFS[refKey].name, refWeights: CUR.weights, harmSource: H.srcL, style: SI ? { n: SI.n, weight: SI.weight } : null, harmony: opt.harmony, intro: !!opts.intro, copyRef: refSong ? refsC.indexOf(refSong) + 1 : 0 };
    song.inst = G.inst ? Object.assign({}, G.inst) : null; song.swing = G.swing || 0;
    if (G.jang && !pan) { song.jang = ['hwimori', 'jajin', 'gutgeori', 'jinyang', 'byeol'].includes(opts.jang) ? opts.jang : G.jang[Math.floor(mulberry32(seed ^ 0x2545f491)() * G.jang.length)]; song.trip = song.jang === 'jajin' || song.jang === 'gutgeori'; if (song.trip) song.swing = 1; } song.reverb = G.reverb; song.group = G.group;
    song.dreamy = !!opts.dreamy;   /* 몽환: 리버브를 늘리고 I·IV에 add9·M7 색을 더 얹는다(규칙) */
    song.introDrums = opts.introDrums !== undefined ? !!opts.introDrums : !!G.drums;   /* 인트로 드럼: 옵션 > 드럼 있는 장르는 기본 켬 */
    const chordsAt = (sec) => (tl) => { const t = sec.b0 * 16 + tl; for (let i = H.chords.length - 1; i >= 0; i--) if (H.chords[i].t <= t) return H.chords[i].c; return H.chords[0].c; };
    /* 후렴(B)부터 작곡 → 훅을 먼저 정한다 */
    const order = [...new Set(form.secs.filter(s => s.role !== 'intro' && s.role !== 'outro' && s.role !== 'inst').map(s => s.L))].sort((a, b) => (a === H.chorusL ? -1 : b === H.chorusL ? 1 : 0));
    const firstOf = {}, composed = {};
    for (const L of order) firstOf[L] = form.secs.find(s => s.L === L);
    for (const L of order) {
      const s = firstOf[L], rg = Object.assign({}, regs, { center: regs.center + (s.role === 'chorus' ? 3 : s.role === 'post' ? 2 : s.role === 'pre' ? 1.5 : 0) });
      composed[L] = { notes: composeSection(mulberry32(secSeeds[L].m ^ 0x85ebca6b), s, chordsAt(s), M, G, rg, null, keyRef), rg };
    }
    const melody = [];
    song.pan = !!pan; song.percOnly = !!(pan && G.percOnly);
    for (const s of form.secs) {
      let notes = null;
      if (composed[s.L]) notes = s === firstOf[s.L] ? composed[s.L].notes : varyRepeat(mulberry32(secSeeds[s.L].m ^ Math.imul(form.secs.indexOf(s) + 1, 0x27d4eb2f)), composed[s.L].notes, s, chordsAt(s), M, G, composed[s.L].rg, keyRef);
      else if (((s.role === 'inst' && (opts.ev || 0) < 2) || (s.role === 'intro' && s.n >= 4)) && composed[H.chorusL] && rm() < 0.5) {
        /* 간주·인트로에서 훅을 악기로 미리 들려준다 */
        notes = composed[H.chorusL].notes.filter(x => x.t >= 0 && x.t < s.n * 16).map(x => Object.assign({}, x, { v: 0.55 }));
      }
      if (!notes) continue;
      for (const nt of notes) {
        const t = s.b0 * 16 + nt.t; if (t < 0) continue;
        melody.push({ t, d: nt.d, p: nt.p + (s.shift || 0), v: nt.v || (0.6 + 0.25 * s.energy), sec: form.secs.indexOf(s), bar: nt.bar });
      }
    }
    if (keptAt.size) keepMelody(mulberry32(ms ^ 0x3c6ef372), melody, form, keptAt, H.chords, regs, keyRef);
    /* 픽업이 앞 구간 음과 겹치면 앞 음을 줄인다 */
    melody.sort((a, b) => a.t - b.t);
    for (let i = 0; i < melody.length - 1; i++) if (melody[i].t + melody[i].d > melody[i + 1].t) melody[i].d = Math.max(1, melody[i + 1].t - melody[i].t);
    for (let i = melody.length - 1; i > 0; i--) if (melody[i].t === melody[i - 1].t) melody.splice(i, 1);
    song.secSeeds = secSeeds;
    song.tracks = arrange(sec => mulberry32(secSeeds[sec.L].h ^ seed ^ Math.imul(form.secs.indexOf(sec) + 1, 0x9e3779b1) ^ 0xc2b2ae35), song, G);
    song.melodyMode = strict ? 'chord' : 'stats';
    if (song.trip) snapTriple(melody);
    if (pan) {
      if (G.percOnly) melody.length = 0;
      snapPan(song, melody);
      /* 사물이 주인공(규칙): 선율이 있는 구간도 4마디마다 끝 마디는 비워 사물이 받는다 */
      for (let i = melody.length - 1; i >= 0; i--) { const m = melody[i], s = secAt(song, m.t), k = Math.floor(m.t / 16) - s.b0; if (s.role === 'inst' || s.role === 'outro' || (s.n >= 8 && k % 4 === 3)) melody.splice(i, 1); }
      for (const m of melody) { const s = secAt(song, m.t), k = Math.floor(m.t / 16) - s.b0; m.sec = form.secs.indexOf(s); const lim = (s.b0 + (s.n >= 8 ? Math.min(s.n, Math.floor(k / 4) * 4 + 3) : s.n)) * 16; m.d = Math.min(m.d, lim - m.t); }
    }
    /* 별달거리(v1.34, 규칙): 벌스는 4마디마다 앞 2마디만 8분음표로 외치듯 부르고(높이는 만들어 둔 선율을 따라), 뒤 2마디는 사물에게 비운다 */
    if (!song.percOnly) form.secs.forEach((s, si) => {
      if ((s.jang || song.jang) !== 'byeol' || s.role !== 'verse') return; const t0 = s.b0 * 16, src = melody.filter(m => m.sec === si && m.t >= t0); if (!src.length) return;
      const out = []; for (let k = 0; k < s.n; k += 4) for (let j = 0; j < 2 && k + j < s.n; j++) for (const [t, d] of (j ? [[0, 2], [2, 2], [4, 2], [6, 2], [8, 2], [10, 2], [12, 4]] : [0, 2, 4, 6, 8, 10, 12, 14].map(t => [t, 2]))) {
        const at = t0 + (k + j) * 16 + t, ref = src.filter(m => m.t <= at).pop() || src[0]; out.push({ t: at, d, p: ref.p, v: t % 4 === 0 ? 0.86 : 0.72, sec: si, bar: k + j }); }
      for (let i = melody.length - 1; i >= 0; i--) if (melody[i].t >= t0 && melody[i].t < t0 + s.n * 16) { if (melody[i].sec === si) melody.splice(i, 1); }
      const nxt = Math.min(...melody.filter(m => m.t >= t0).map(m => m.t), Infinity); melody.push(...out.filter(x => x.t + x.d <= nxt)); melody.sort((a, b) => a.t - b.t); });
    song.fit = strict ? fitMelodyToChords(song, melody) : null;
    if (strict && melody.length) song.ending = resolveEnding(mulberry32(ms ^ 0x6a09e667), song, melody, G, keptAt);
    song.lead = (opts.lead && LEADS[opts.lead]) ? opts.lead : G.lead;
    const solo = (opts.ev || 0) >= 2 && !pan ? makeInterlude(song, form, composed, melody, chordsAt, M, G, regs, keyRef, opts) : [];
    song.tracks.melody = melody;
    song.clear = clearMelody(song, solo.length ? melody.concat(solo) : melody);
    if (pan) {
      if (G.percOnly || G.bare) { song.tracks.keys = []; song.tracks.bass = []; song.tracks.pad = []; }
      else for (const k of ['keys', 'bass', 'pad']) song.tracks[k] = song.tracks[k].filter(n => { const s = secAt(song, n.t); return s.role === 'verse' || s.role === 'chorus' || (k !== 'keys' && s.jang === 'maejeum'); });   /* 사물만 치는 구간은 비운다 */
      if (G.percOnly) for (const c of H.chords) c.c = Object.assign({}, c.c, { nm: c.sec.label });   /* 코드 자리에 장단 이름을 보여 준다 */
    }
    song.tracks.counter = G.counter && !(pan && G.bare) ? makeCounter(si => mulberry32(secSeeds[form.secs[si] ? form.secs[si].L : form.secs[0].L].m ^ Math.imul(si + 1, 0x632be5ab) ^ 0x27d4eb2f), song, melody) : [];
    song.counterInst = G.counter || null;
    if (pan && song.tracks.counter.length) song.tracks.counter = song.tracks.counter.filter(n => ['verse', 'chorus'].includes(secAt(song, n.t).role));
    if ((opts.ev || 0) >= 2 && !song.percOnly) mixCounter(song, melody, solo, G, opts);
    song.lead = (opts.lead && LEADS[opts.lead]) ? opts.lead : G.lead; song.leadOverride = !!(opts.lead && LEADS[opts.lead]); song.leadName = song.leadOverride ? LEADS[opts.lead].name : null;
    if (song.leadOverride && song.inst) song.inst.melody = { guitar: 'nylon', egtr: 'odgtr', sax: 'sax' }[song.lead] || song.lead;
    song.padInst = G.pad; song.compInst = G.comp;
    song.title = G.name + ' · ' + keyName(song) + ' · ' + tempo + 'BPM';
    song.diag = diagnose(song);
    return song;
  }
  function keyName(song) { const flat = [5, 10, 3, 8, 1, 6].includes(song.keyRef); const nm = (flat ? NOTE_NAMES_FLAT : NOTE_NAMES)[song.tonic]; return nm + (song.mode === 'minor' ? ' 단조' : ' 장조'); }
  /* 음이름 철자(v1.25): 조의 으뜸음 글자에서 도수만큼 글자를 세어 붙인다 — E♭단조(G♭장조 기준)의 ♭VI는 B가 아니라 C♭, E장조의 iii는 A♭m이 아니라 G♯m.
     겹올림·겹내림이 되면 흔한 이름으로(규칙) */
  const STEP_L = ['C', 'D', 'E', 'F', 'G', 'A', 'B'], STEP_PC = [0, 2, 4, 5, 7, 9, 11];
  const DEG_STEP = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6], IV_STEP = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
  const KEY_STEP_FLAT = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6], KEY_STEP_SHARP = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
  function spellPc(pc, step, fallbackFlat) {
    let alt = mod12(pc - STEP_PC[step] + 6) - 6;
    if (Math.abs(alt) >= 2) { const N = fallbackFlat ? NOTE_NAMES_FLAT : NOTE_NAMES, nm = N[pc]; return { step: STEP_L.indexOf(nm[0]), alt: nm.length > 1 ? (nm[1] === '♭' ? -1 : 1) : 0 }; }
    return { step, alt };
  }
  function spellChord(c, keyRef, sharpKey6) {
    const kr = mod12(keyRef), flat = [5, 10, 3, 8, 1].includes(kr) || (kr === 6 && !sharpKey6);
    const ks = (flat ? KEY_STEP_FLAT : KEY_STEP_SHARP)[kr], root = mod12(c.deg + kr), rs = spellPc(root, (ks + DEG_STEP[mod12(c.deg)]) % 7, flat);
    const bass = c.bass !== null && c.bass !== undefined ? spellPc(mod12(root + c.bass), (rs.step + IV_STEP[mod12(c.bass)]) % 7, flat) : null;
    return { root: rs, bass };
  }
  const accTxt = a => a < 0 ? '♭' : a > 0 ? '♯' : '';
  function chordName(c, keyRef) {
    if (c.nm) return c.nm;   /* 타악만 있는 곡: 장단 이름 */
    const sp = spellChord(c, keyRef);
    return STEP_L[sp.root.step] + accTxt(sp.root.alt) + QSYM[c.q] + (sp.bass ? '/' + STEP_L[sp.bass.step] + accTxt(sp.bass.alt) : '');
  }

  /* ── 자가 진단: 참고 실측(섞인 통계)과 같은 정의 ── */
  function diagnose(song) {
    const st = S(), mel = song.tracks.melody, out = {};
    const inSec = s => mel.filter(m => m.t >= s.b0 * 16 && m.t < (s.b0 + s.n) * 16);
    const melSecs = song.secs.filter(s => s.role !== 'intro' && s.role !== 'outro' && s.role !== 'inst');
    const bars = melSecs.reduce((a, s) => a + s.n, 0);
    out.notesPerBar = bars ? melSecs.reduce((a, s) => a + inSec(s).length, 0) / bars : 0;
    let ctS = 0, nS = 0;
    for (const m of mel) { if (m.t % 8 && m.d < 6) continue; const ch = [...song.chords].reverse().find(c => c.t <= m.t); if (!ch) continue; nS++; if (chordTones(ch.c).includes(mod12(m.p - song.keyRef - (ch.sec.shift || 0)))) ctS++; }
    out.chordtoneStrong = nS ? ctS / nS : 0;
    /* 모든 음 중 코드톤, 코드톤도 온음계도 아닌 음(반음계 음) */
    let ctA = 0, nonS = 0;
    for (const m of mel) { const ch = [...song.chords].reverse().find(c => c.t <= m.t); if (!ch) continue; const rel = mod12(m.p - song.keyRef - (ch.sec.shift || 0)); const isC = chordTones(ch.c).includes(rel); if (isC) ctA++; else if (!SCALE.has(rel)) nonS++; }
    out.chordtoneAll = mel.length ? ctA / mel.length : 0; out.chromatic = mel.length ? nonS / mel.length : 0; out.melodyMode = song.melodyMode;
    const avg = role => { const v = melSecs.filter(s => s.role === role).flatMap(s => inSec(s).map(m => m.p - (s.shift || 0))); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const a = avg('verse'), b = avg('chorus'); out.chorusMinusVerse = a !== null && b !== null ? b - a : null;
    const sig = (s, k) => inSec(s).filter(m => Math.floor((m.t - s.b0 * 16) / 16) === k).map(m => [(m.t - s.b0 * 16) % 16, m.d, m.p - (s.shift || 0)].join(',')).join('|');
    const first = {}; let same = 0, tot = 0;
    for (const s of melSecs) { if (first[s.L] && first[s.L].n === s.n) { for (let k = 0; k < s.n; k++) { tot++; if (sig(first[s.L], k) === sig(s, k)) same++; } } else if (!first[s.L]) first[s.L] = s; }
    out.repeatExact = tot ? same / tot : null;
    const top = mel.length ? Math.max(...mel.map(m => m.p)) : 0; const fTop = mel.find(m => m.p === top);
    out.topFirstPos = fTop ? fTop.t / (song.bars * 16) : null;
    out.topSections = song.secs.filter(s => inSec(s).some(m => m.p >= top - 1)).length;
    let ivN = 0, ivSemi = 0, ivRep = 0;
    for (let i = 1; i < mel.length; i++) if (mel[i].t - (mel[i - 1].t + mel[i - 1].d) < 4) { const d = Math.abs(mel[i].p - mel[i - 1].p); ivN++; if (d === 1) ivSemi++; if (d === 0) ivRep++; }
    out.semitone = ivN ? ivSemi / ivN : null; out.repeatNote = ivN ? ivRep / ivN : null;
    /* 프레이즈 끝(8마디 창 끝) 코드가 으뜸·딸림(장조 I·V / 단조 i·v)인 비율 */
    let peN = 0, peOk = 0;
    for (const s of melSecs) for (let w0 = 0; w0 < s.n; w0 += 8) { const wn = Math.min(8, s.n - w0); if (wn < 4) continue; const t = (s.b0 + w0 + wn) * 16 - 8; const ch = [...song.chords].reverse().find(c => c.t <= t); if (!ch) continue; peN++; if ((song.mode === 'minor' ? [9, 4] : [0, 7]).includes(ch.c.deg)) peOk++; }
    out.phraseEnd = peN ? peOk / peN : null;
    out.ref = { notesPerBar: st.notes_per_bar, chordtoneStrong: st.chordtone_strong, chorusMinusVerse: st.register_chorus_minus_verse.median, repeatExact: st.repeat.same_letter_bar_exact, topFirstPos: st.peak.first_pos_q[1], topSections: Math.round(st.peak.sections_touching_top_median), semitone: st.interval_shares.semitone, repeatNote: st.interval_shares.repeat, phraseEnd: st.phrase_end_tonic_dominant };
    return out;
  }

  /* ── 내보내기: MIDI (SMF 1) ── */
  const GM = { odgtr: 29, egtr: 29, vibes: 11, violin: 40, flute: 73, piano: 0, pluck: 46, square: 80, saw: 81, bell: 14, strings: 48, pad: 89, epiano: 4 };
  const drumKitOf = song => { const d = GENRES[song.genre] && GENRES[song.genre].drums; return d === 'anthem' ? 48 : song.pan ? 50 : d === 'jangdan' ? 49 : null; };   /* 49 = 국악 킷, 50 = 사물놀이 킷(둘 다 gugak.sf3) */
  /* 곡이 쓰는 GM 프로그램(재생기가 필요한 사운드폰트만 받게) — toMidi와 같은 규칙 */
  function programsOf(song) {
    const IG = k => song.inst && song.inst[k] && INST[song.inst[k]] ? INST[song.inst[k]][0] : null, T = song.tracks || {};
    const out = [(LEADS[song.lead] && song.leadOverride ? LEADS[song.lead].gm : (IG('melody') ?? GM[song.lead])) ?? 0, IG('keys') ?? (song.compInst === 'epStab' ? 4 : song.compInst === 'gtr' ? 27 : 0)];
    if (T.pad && T.pad.length) out.push(IG('pad') ?? (GM[song.padInst] || 89));
    if (T.counter && T.counter.length) out.push((song.counterKey ? INST[song.counterKey][0] : IG('counter') ?? (GM[song.counterInst] || 0)));
    if (T.bass && T.bass.length) out.push(IG('bass') ?? (song.genre === 'rock' ? 34 : 33));
    return { programs: out, drumKit: T.drums && T.drums.length ? drumKitOf(song) : null };
  }
  function toMidi(song) {
    const PPQ = 480, T16 = PPQ / 4;
    /* 스윙(로파이·붐뱁·메뉴): 8분 뒷박(16분 위치 2)을 swing × 2/3 칸 늦춘다 */
    const sw = song.pan ? t => swingAt(song, t) : t => t + (song.swing && Math.round(t) % 4 === 2 ? song.swing * (song.trip ? 2 / 3 : 0.67) : 0);
    const vlq = n => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
    const str = s => [...new TextEncoder().encode(s)];
    const track = (name, ch, prog, evs) => {
      if (song.pan && name === 'Drums') evs = evs.map(e => Object.assign({}, e, { v: Math.pow(e.v, 0.8) }));
      const raw = [], piano = prog === 0 || prog === 1;
      /* 세기 배율(v1.9 믹스): 피아노 반주는 조금 세게(밝은 층), 드럼·베이스도 또렷하게 */
      const dk = { ballad: 1.9, ost: 1.6, light: 1.3, pulse: 1.3, heartbeat: 1.25, march: 1.2, pop: 1.25, citypop: 1.2 }[GENRES[song.genre] && GENRES[song.genre].drums] || 1.05;   /* 원래 약한 드럼 패턴일수록 더 */
      const vk = name === 'Drums' ? dk : name === 'Bass' ? 1.25 : name === 'Keys' && piano ? 1.1 : name === 'Melody' ? 1.12 : name === 'Counter' && song.counterFront ? 1.08 : 1, soft = song.jang === 'gutgeori', sg = song.jang ? { Melody: soft ? 1.35 : 1.12, Counter: 1.5, Keys: soft ? 0.8 : 1.3, Pad: 1.6, Bass: 0.85, Drums: soft ? 1.35 : 1.1 }[name] || 1 : song.pan ? { Melody: 1.2, Counter: 1.1, Keys: 0.85, Pad: 1, Bass: 0.6, Drums: 1.05 }[name] || 1 : 1;   /* 사극 곡은 받침 현악·대선율을 더 앞으로 */
      for (const e of evs) { const ps = e.chord || [e.p]; for (const p of ps) { if (p === null || p === undefined) continue; raw.push([Math.round((name === 'Drums' && song.pan ? e.t : sw(e.t)) * T16), 1, p, Math.round(clamp((e.v || 0.6) * vk * sg, 0.05, 1.15) * 110)]); raw.push([Math.round((name === 'Drums' && song.pan ? e.t + 0.6 : sw(e.t + e.d)) * T16) - 1, 0, p, 0]); } }
      /* 시김새(v1.34, 규칙): 국악기 선율은 긴 음에 농현(흔들기), 가까운 음에서 올라올 때 밀어 올리기(추성), 악구 끝에 흘러내리기(퇴성) — 피치벤드(±2반음) */
      const OR = { 107: [0.32, 5.0], 110: [0.3, 5.4], 111: [0, 0], 20: [0, 0] }[prog];
      if (OR && (name === 'Melody' || name === 'Counter')) { const bend = (t, st) => { const x = clamp(Math.round(8192 + st * 4096), 0, 16383); raw.push([Math.round(t), 0.5, x & 127, x >> 7]); }, tps = PPQ * song.tempo / 60;
        evs.forEach((e, i) => { const a = sw(e.t) * T16, z = sw(e.t + e.d) * T16 - 2, len = z - a, pv = evs[i - 1], nx = evs[i + 1]; if (e.chord || len < 20) return;
          const up = pv && e.p > pv.p && e.p - pv.p <= 5 && e.t - (pv.t + pv.d) <= 2 && e.d >= 4, slide = up ? 0.09 * tps : 0;
          if (up) for (let k = 0; k <= 6; k++) bend(a + slide * k / 6, -Math.min(2, e.p - pv.p) * 0.75 * Math.pow(1 - k / 6, 1.5)); else bend(a, 0);
          const v0 = a + Math.max(slide, 0.28 * tps), fall = e.d >= 6 && (!nx || nx.t - (e.t + e.d) >= 2 || nx.p < e.p - 1) && prog !== 20, v1 = fall ? z - 0.16 * tps : z;
          if (OR[0] && e.d >= 4) for (let t = v0; t < v1; t += tps / 40) bend(t, OR[0] * Math.min(1, (t - v0) / (0.35 * tps)) * Math.sin(2 * Math.PI * OR[1] * (t - v0) / tps));
          if (fall && z - v0 > 0.2 * tps) for (let k = 0; k <= 6; k++) bend(v1 + (z - v1) * k / 6, -0.7 * (k / 6) ** 2); }); }
      raw.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const out = [0, 0xff, 0x03, ...vlq(str(name).length), ...str(name)];
      if (prog !== null) out.push(0, 0xc0 | ch, prog);
      /* 트랙 볼륨(CC7)·리버브 센드(CC91): 곡 스케치 재생기 믹스와 비슷하게(DAW로 가져가도 균형이 맞게) */
      /* 믹스(v1.9): 피아노를 앞으로(피아노 트랙 +), 베이스·드럼 또렷하게, 패드는 뒤로 */
      const VOL = { Melody: 120, Counter: 74, Keys: 96, Pad: 56, Bass: 126, Drums: 122 }, REV = { Melody: 46, Counter: 50, Keys: 36, Pad: 60, Bass: 8, Drums: 20 };
      if (song.counterFront) VOL.Counter = 112;
      if (song.pan) { VOL.Pad = 80; VOL.Melody = 126; VOL.Drums = 106; REV.Drums = 26; }
      if (song.jang) { VOL.Pad = 92; VOL.Keys = 114; if (!song.duet && song.counterFront) VOL.Counter = 118; }
      const vol = VOL[name] + (piano && (name === 'Keys' || name === 'Melody') ? 12 : 0);
      if (VOL[name] !== undefined) out.push(0, 0xb0 | ch, 7, Math.min(127, vol), 0, 0xb0 | ch, 91, Math.min(127, REV[name] + (song.dreamy ? 40 : 0)));
      if (song.duet && (name === 'Melody' || name === 'Counter')) out.push(0, 0xb0 | ch, 10, name === 'Melody' ? 48 : 82);   /* 듀엣: 둘을 좌우로 조금 벌린다 */
      let last = 0;
      for (const [t, on, p, v] of raw) { out.push(...vlq(Math.max(0, t - last)), (on === 0.5 ? 0xe0 : on ? 0x90 : 0x80) | ch, clamp(p, 0, 127), v); last = Math.max(last, t); }
      out.push(0, 0xff, 0x2f, 0);
      return [0x4d, 0x54, 0x72, 0x6b, (out.length >>> 24) & 255, (out.length >>> 16) & 255, (out.length >>> 8) & 255, out.length & 255, ...out];
    };
    const us = Math.round(60000000 / song.tempo);
    const t0 = [0, 0xff, 0x51, 0x03, (us >> 16) & 255, (us >> 8) & 255, us & 255, 0, 0xff, 0x58, 0x04, 4, 2, 24, 8, 0, 0xff, 0x2f, 0];
    const tracks = [[0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, t0.length, ...t0]];
    const T = song.tracks, DR = { kick: 36, snare: 38, rim: 37, hat: 42, ohat: 46, clap: 39, crash: 49, tomL: 45, tomM: 47, tomH: 50, shaker: 70, tamb: 54, bdrum: 35, timpL: 41, timpH: 43, susc: 51, swell: 52,
      /* 사물놀이 킷(50): 꽹과리 k1·k2, 장구 j1·j2, 북 b, 징 z */
      k1G: 46, k1G2: 52, k1J: 44, k1M: 42, k2G: 51, k2G2: 53, k2J: 59, k2M: 80, j1D: 45, j1t: 38, j1t2: 37, j1k: 47, j2D: 48, j2t: 40, j2t2: 39, j2k: 50, bB: 36, bW: 41, bX: 35, zZ: 49 };
    const IG = k => song.inst && song.inst[k] && INST[song.inst[k]] ? INST[song.inst[k]][0] : null;
    tracks.push(track('Melody', 0, (LEADS[song.lead] && song.leadOverride ? LEADS[song.lead].gm : (IG('melody') ?? GM[song.lead])) ?? 0, T.melody));
    tracks.push(track('Keys', 1, IG('keys') ?? (song.compInst === 'epStab' ? 4 : song.compInst === 'gtr' ? 27 : 0), T.keys));
    if (T.pad.length) tracks.push(track('Pad', 2, IG('pad') ?? (GM[song.padInst] || 89), T.pad));
    if (T.counter && T.counter.length) tracks.push(track('Counter', 4, (song.counterKey ? INST[song.counterKey][0] : IG('counter') ?? (GM[song.counterInst] || 0)), T.counter));
    if (T.bass.length) tracks.push(track('Bass', 3, IG('bass') ?? (song.genre === 'rock' ? 34 : 33), T.bass));
    /* 웅장한 환희는 드럼 채널에 48번(오케스트라 킷: 콘서트 큰북·팀파니·심벌즈 — orchestra.sf3) */
    if (T.drums.length) tracks.push(track('Drums', 9, drumKitOf(song), T.drums.map(d => ({ t: d.t, d: 1, p: DR[d.n], v: d.v }))));
    const hd = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255];
    return new Uint8Array([...hd, ...tracks.flat()]);
  }

  /* ── 내보내기: MusicXML 리드시트 (멜로디 + 코드 기호) ── */
  function toMusicXml(song) {
    const DIV = 4, fifths = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5][song.keyRef];
    const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'], NAT = [0, 2, 4, 5, 7, 9, 11];
    const useFlat = fifths < 0;
    const spell = m => { const pc = mod12(m); let i = NAT.indexOf(pc), alt = 0; if (i < 0) { if (useFlat) { i = NAT.indexOf(pc + 1); alt = -1; } else { i = NAT.indexOf(pc - 1); alt = 1; } } return { step: STEPS[i], alt, oct: Math.floor((m - alt) / 12) - 1 }; };
    const TYPES = [[16, 'whole', 0], [12, 'half', 1], [8, 'half', 0], [6, 'quarter', 1], [4, 'quarter', 0], [3, 'eighth', 1], [2, 'eighth', 0], [1, '16th', 0]];
    const split = d => { const out = []; while (d > 0) { const tt = TYPES.find(x => x[0] <= d); out.push(tt); d -= tt[0]; } return out; };
    const harmonyXml = (c, kr) => { const sc = spellChord(c, kr, mod12(kr) === 6 && fifths > 0), sp = { step: STEP_L[sc.root.step], alt: sc.root.alt };
      const kind = { M: 'major', m: 'minor', '7': 'dominant', M7: 'major-seventh', m7: 'minor-seventh', sus2: 'suspended-second', sus4: 'suspended-fourth', '7sus4': 'dominant', '6': 'major-sixth', add9: 'major', madd9: 'minor', m9: 'minor-ninth', M9: 'major-ninth', dim: 'diminished', aug: 'augmented', m7b5: 'half-diminished', m6: 'minor-sixth', '9': 'dominant-ninth', dim7: 'diminished-seventh', mM7: 'major-minor', m11: 'minor-11th', '11': 'dominant-11th', '13': 'dominant-13th' }[c.q] || 'major';
      let x = `<harmony><root><root-step>${sp.step}</root-step>${sp.alt ? `<root-alter>${sp.alt}</root-alter>` : ''}</root><kind text="${QSYM[c.q]}">${kind}</kind>`;
 if (sc.bass) { const b = { step: STEP_L[sc.bass.step], alt: sc.bass.alt }; x += `<bass><bass-step>${b.step}</bass-step>${b.alt ? `<bass-alter>${b.alt}</bass-alter>` : ''}</bass>`; }
      return x + '</harmony>'; };
    let body = '';
    const mel = song.solo && song.solo.length ? song.tracks.melody.concat(song.solo).sort((a, b) => a.t - b.t) : song.tracks.melody;   /* 간주 솔로도 악보에 */
    for (let b = 0; b < song.bars; b++) {
      const sec = song.secs.find(s => b >= s.b0 && b < s.b0 + s.n), kr = song.keyRef + (sec.shift || 0);
      body += `<measure number="${b + 1}">`;
      if (b === 0) body += `<attributes><divisions>${DIV}</divisions><key><fifths>${fifths}</fifths><mode>${song.mode}</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${song.tempo}</per-minute></metronome></direction-type><sound tempo="${song.tempo}"/></direction>`;
      if (sec.b0 === b) body += `<direction placement="above"><direction-type><rehearsal>${sec.label}</rehearsal></direction-type></direction>`;
      const bt = b * 16, chs = song.chords.filter(c => c.t < bt + 16 && c.t + c.d > bt);
      const evs = []; let cur = bt;
      const ns = mel.filter(m => m.t + m.d > bt && m.t < bt + 16);
      for (const m of ns) { const s0 = Math.max(bt, m.t), e0 = Math.min(bt + 16, m.t + m.d); if (s0 > cur) evs.push({ t: cur, d: s0 - cur, p: null }); evs.push({ t: s0, d: e0 - s0, p: m.p, tieIn: m.t < bt, tieOut: m.t + m.d > bt + 16 }); cur = e0; }
      if (cur < bt + 16) evs.push({ t: cur, d: bt + 16 - cur, p: null });
      let ci = 0;
      for (const ev of evs) {
        while (ci < chs.length && Math.max(chs[ci].t, bt) <= ev.t) { body += harmonyXml(chs[ci].c, kr); ci++; }
        const parts = split(ev.d);
        parts.forEach(([d, type, dot], k) => {
          if (ev.p === null) { body += `<note><rest/><duration>${d}</duration><type>${type}</type>${dot ? '<dot/>' : ''}</note>`; return; }
          const sp = spell(ev.p), tStart = ev.tieIn || k > 0, tStop = ev.tieOut || k < parts.length - 1;
          body += `<note><pitch><step>${sp.step}</step>${sp.alt ? `<alter>${sp.alt}</alter>` : ''}<octave>${sp.oct}</octave></pitch><duration>${d}</duration>${tStart ? '<tie type="stop"/>' : ''}${tStop ? '<tie type="start"/>' : ''}<type>${type}</type>${dot ? '<dot/>' : ''}${tStart || tStop ? `<notations>${tStart ? '<tied type="stop"/>' : ''}${tStop ? '<tied type="start"/>' : ''}</notations>` : ''}</note>`;
        });
      }
      body += '</measure>';
    }
    return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><work><work-title>${song.title}</work-title></work><identification><encoding><software>SongSketch</software></encoding></identification><part-list><score-part id="P1"><part-name>Melody</part-name></score-part></part-list><part id="P1">${body}</part></score-partwise>`;
  }

  /* ── ZIP(무압축) — 내려받기 형식 제한 때문에 MIDI·MusicXML을 묶는다 ── */
  function zip(files) {
    const crcT = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
    const crc = u8 => { let c = 0xffffffff; for (const b of u8) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    const u16 = n => [n & 255, (n >> 8) & 255], u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, c = crc(data);
      const lh = [0x50, 0x4b, 3, 4, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
      parts.push(new Uint8Array(lh), name, data);
      central.push(new Uint8Array([0x50, 0x4b, 1, 2, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), name);
      off += lh.length + name.length + data.length;
    }
    const cs = central.reduce((a, b) => a + b.length, 0);
    const end = new Uint8Array([0x50, 0x4b, 5, 6, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cs), ...u32(off), ...u16(0)]);
    const all = [...parts, ...central, end], out = new Uint8Array(all.reduce((a, b) => a + b.length, 0)); let p = 0; for (const a of all) { out.set(a, p); p += a.length; } return out;
  }

  return { GENRES, GROUPS, INST, ROLE_LABEL, REFS, LEADS, stats, styleInfo, registerStyles, parsePrompt, generate, chordName, keyName, toMidi, toMusicXml, zip, programsOf, swingAt, mulberry32, chordTones, Q };
})();
if (typeof module !== 'undefined') module.exports = SongSketch;
