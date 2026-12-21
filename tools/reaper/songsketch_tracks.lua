-- 곡 스케치 트랙 만들기 (REAPER ReaScript, v1.28)
-- 역할(채널)마다 폴더를 만들고, 그 안에 악기 묶음별 트랙을 만든다.
-- 트랙마다 SongSketch Router(곡 스케치가 보낸 악기 번호로 이 트랙 켜기)와 악기 하나를 넣는다.
-- 악기는 Splice INSTRUMENT(옛 Spitfire LABS)가 있으면 그것, 없으면 ReaSynth. 프리셋은 처음 한 번 직접 고른다.
-- 다 고른 뒤 File → Project templates → Save project as template 으로 저장해 두면, 다음부터는 곡마다 알아서 고른다.

local GROUPS = {
  { ch = 1,  name = '멜로디',  fam = {
      { '피아노·벨',            { 0, 15 } },
      { '현악·합창',            { 40, 55 } },
      { '관악(금관·목관)',      { 56, 79 } },
      { '기타·신스·그 밖',      { 16, 39 }, { 80, 127 } } } },
  { ch = 2,  name = '건반',    fam = {
      { '피아노·EP·벨',         { 0, 15 } },
      { '현악·오케스트라',      { 40, 55 } },
      { '기타·신스·그 밖',      { 16, 39 }, { 56, 127 } } } },
  { ch = 3,  name = '패드',    fam = {
      { '현악 합주·합창',       { 40, 55 } },
      { '신스 패드·그 밖',      { 0, 39 }, { 56, 127 } } } },
  { ch = 4,  name = '베이스',  fam = {
      { '베이스(일렉·어쿠스틱)', { 32, 39 } },
      { '첼로·콘트라베이스·튜바', { 40, 79 } },
      { '신스 베이스·그 밖',    { 0, 31 }, { 80, 127 } } } },
  { ch = 5,  name = '대선율',  fam = {
      { '피아노·벨·기타',       { 0, 31 } },
      { '현악',                 { 40, 55 } },
      { '관악·그 밖',           { 32, 39 }, { 56, 127 } } } },
  { ch = 10, name = '드럼',    fam = { { '드럼 키트', drums = true } } },
}

local JS_NAMES = { 'JS:SongSketch/songsketch_router.jsfx', 'JS:SongSketch/songsketch_router', 'JS:SongSketch Router - 곡 스케치 악기 번호로 이 트랙 켜기' }
local INST_NAMES = { 'VST3i:INSTRUMENT (Splice)', 'VST3i:Instrument (Splice)', 'INSTRUMENT (Splice)', 'Instrument (Splice)', 'Splice INSTRUMENT', 'VST3i:LABS (Spitfire Audio)', 'LABS (Spitfire Audio)', 'LABS', 'ReaSynth' }

local function addFX(tr, names)
  for _, n in ipairs(names) do
    local i = reaper.TrackFX_AddByName(tr, n, false, -1)
    if i >= 0 then return i, n end
  end
  return -1, nil
end

reaper.Undo_BeginBlock()
reaper.PreventUIRefresh(1)
local idx = reaper.CountTracks(0)
local function addTrack(name, depth)
  reaper.InsertTrackAtIndex(idx, true)
  local tr = reaper.GetTrack(0, idx); idx = idx + 1
  reaper.GetSetMediaTrackInfo_String(tr, 'P_NAME', name, true)
  reaper.SetMediaTrackInfo_Value(tr, 'I_FOLDERDEPTH', depth)
  return tr
end

local jsMissing, instUsed, n = false, nil, 0
for _, g in ipairs(GROUPS) do
  addTrack(g.name .. ' (채널 ' .. g.ch .. ')', 1)
  for i, f in ipairs(g.fam) do
    local tr = addTrack(g.name .. ' · ' .. f[1], i == #g.fam and -1 or 0)
    -- 입력: 모든 MIDI 장치의 이 채널(4096 + 장치 63 × 32 + 채널), 녹음 대기 + 모니터 켬
    reaper.SetMediaTrackInfo_Value(tr, 'I_RECINPUT', 4096 + 63 * 32 + g.ch)
    reaper.SetMediaTrackInfo_Value(tr, 'I_RECARM', 1)
    reaper.SetMediaTrackInfo_Value(tr, 'I_RECMON', 1)
    local r = addFX(tr, JS_NAMES)
    if r < 0 then jsMissing = true else
      reaper.TrackFX_SetParam(tr, r, 0, g.ch)
      if f.drums then
        reaper.TrackFX_SetParam(tr, r, 7, 1)
      else
        local a, b = f[2], f[3]
        reaper.TrackFX_SetParam(tr, r, 1, a[1]); reaper.TrackFX_SetParam(tr, r, 2, a[2])
        reaper.TrackFX_SetParam(tr, r, 3, b and b[1] or -1); reaper.TrackFX_SetParam(tr, r, 4, b and b[2] or -1)
        reaper.TrackFX_SetParam(tr, r, 5, -1); reaper.TrackFX_SetParam(tr, r, 6, -1)
        reaper.TrackFX_SetParam(tr, r, 7, 0)
      end
    end
    local _, used = addFX(tr, INST_NAMES); instUsed = instUsed or used
    n = n + 1
  end
end
reaper.PreventUIRefresh(-1)
reaper.TrackList_AdjustWindows(false)
reaper.Undo_EndBlock('곡 스케치 트랙 만들기', -1)

local msg = '곡 스케치 트랙 ' .. n .. '개를 만들었어요.\n\n'
if jsMissing then
  msg = msg .. '⚠ SongSketch Router를 찾지 못했어요. songsketch_router.jsfx를 REAPER 리소스 폴더의 Effects\\SongSketch 폴더에 넣고 REAPER를 다시 켠 뒤, 이 트랙들을 지우고 스크립트를 다시 실행해 주세요.\n\n'
end
msg = msg .. '악기: ' .. (instUsed or '없음') .. '\n'
msg = msg .. '트랙마다 FX를 열어 그 묶음에 맞는 악기(프리셋)를 한 번 골라 주세요.\n'
msg = msg .. '다 고르면 File → Project templates → Save project as template 으로 저장하세요.'
reaper.ShowMessageBox(msg, '곡 스케치', 0)
