# 데이터·음원 출처와 라이선스

## POP909 (중국 — 멜로디·코드·박자)
- **무엇**: 중국 대중가요 909곡의 멜로디·보조 멜로디·피아노 반주 MIDI와 박자·코드·조성 주석.
- **제공**: Music X Lab, NYU Shanghai — https://github.com/music-x-lab/POP909-Dataset
- **라이선스**: MIT (저장소)

## POP909 구조 분석판 (형식 라벨·정렬된 멜로디)
- **무엇**: POP909를 마디선에 맞춰 정렬하고 16분음표로 양자화한 멜로디, 코드, 조성, 사람이 단 구조 라벨(`i4A4B8…`).
- **제공**: Shuqi Dai 외, "Automatic Analysis and Influence of Hierarchical Structure on Melody, Rhythm and Harmony in Popular Music" — https://github.com/Dsqvival/hierarchical-structure-analysis
- **라이선스**: MIT

## RWC 팝 DB + AIST 주석 (일본 — 멜로디·코드·구조)
- **무엇**: 연구용으로 새로 작곡·녹음한 대중가요 100곡(일본어 80 · 영어 20)의 SMF, 오디오 동기 템포 지도(SMF_SYNC), 구조 라벨(intro·verse A/B/C·pre-chorus·chorus A/B·post-chorus·bridge(=간주)·ending), 코드 주석.
- **제공**: AIST(산업기술종합연구소) 고토 마사타카 외 — https://github.com/rwc-music/rwc-annotations , https://github.com/rwc-music/rwc-annotations-archive (2026년 공개판)
- **라이선스**: CC BY-NC 4.0 (저장소 LICENSE). 옛 AIST 주석 README에는 "연구 목적 외 사용 금지·무단 배포 금지" 문구가 남아 있다. 이 저장소에는 그 파일을 넣지 않고 통계만 넣는다.
- **사용**: 일본어 곡 중 16분 격자에 맞는 68곡.

## Chordonomicon (한국·일본 — 코드 순서·섹션 순서)
- **무엇**: 사용자 코드표 666,000곡의 코드 열과 섹션 라벨(intro·verse·chorus·bridge·interlude·instrumental·solo·outro), Spotify 장르. 박자·멜로디는 없다.
- **제공**: Kantarelis 외, "CHORDONOMICON: A Dataset of 666,000 Songs and their Chord Progressions" — https://huggingface.co/datasets/ailsntua/Chordonomicon
- **라이선스**: CC BY-NC 4.0 (Hugging Face 표기)
- **사용**: 한국 — 장르 태그가 `k-`로 시작하거나 `korean`이 들어간 2,294곡 중 1,401곡. 일본 — `j-`·japanese·anime·vocaloid 2,636곡 중 1,371곡(한국 태그가 있으면 한국). 다이어토닉 적합도 0.75 미만은 뺐다.

## OpenEWLD (퍼블릭 도메인 — 멜로디·코드 리드시트)
- **무엇**: Wikifonia 리드시트 중 퍼블릭 도메인 곡 568개(MusicXML, 멜로디·코드 기호)와 작곡가 생몰년·발표 연도 메타데이터.
- **제공**: Federico Simonetta — https://github.com/00sapo/OpenEWLD (자유 재배포)
- **사용 기준(한국 저작권법)**: 저작자 모두 1962년 이전 사망(구법 사후 50년이 2013.7.1 이전에 끝난 저작물) 또는 전래곡 + 4/4·2/2 → 429곡.

## 이 저장소에 담긴 것 / 담지 않은 것
**담긴 것** (`tools/data/pop_stats.json`, `engine/pop_stats.js`, 자료별 `corpora.kr / jp / cn / pd`): 템포·조성 분포, 섹션 역할 열(형식 템플릿), 섹션별 코드 진행·4~8코드 루프 빈도, 코드 전이 빈도, 마디 리듬 어휘(상위 120개, 섹션×템포), 음도·음정·끝음 분포, 반복·음역·정점 통계.
**담지 않은 것**: 원곡 멜로디 음표열, 원곡 반주, 원곡 코드열 전체, 오디오. 분포만 쓴다.

**라이선스 주의**: `kr`·`jp` 통계는 CC BY-NC 4.0 자료에서 나왔으므로 이 통계와 그것으로 만든 결과는 **비상업** 조건을 따른다고 보는 것이 안전하다. 상업 서비스에 넣을 때는 앱의 참고 자료를 **‘상업용’**(`ref: 'mit'`, POP909(MIT) + 퍼블릭 도메인 통계만)으로 두거나, 권리자 허락·법률 검토를 받는다. (저장소 코드 라이선스와 별개다.)

재추출:
```bash
git clone https://github.com/Dsqvival/hierarchical-structure-analysis
git clone https://github.com/rwc-music/rwc-annotations
git clone https://github.com/rwc-music/rwc-annotations-archive
# Chordonomicon: huggingface.co/datasets/ailsntua/Chordonomicon 의 chordonomicon_v2.csv
#   (한국·일본 장르 행만 남겨도 된다: genres 열에 k-·korean·j-·japanese·anime·vocaloid)
pip install mido
python3 tools/analyze_pop.py --pop909 hierarchical-structure-analysis/POP909 \
  --rwc rwc-annotations-archive --rwc-meta rwc-annotations/metadata.csv \
  --rwc-chords rwc-annotations/01_annotations_preprocessed/chords/RWC-P --chordo chordonomicon_v2.csv \\
  --openewld OpenEWLD   # git clone https://github.com/00sapo/OpenEWLD ; pip install music21
```

## 악기 샘플
- **무엇**: General MIDI 악기별 단음 녹음(mp3). 재생할 때 브라우저가 필요한 음만 받아 쓴다(앱 파일에 포함하지 않음).
- **제공**: midi-js-soundfonts — Benjamin Gleitzman, https://github.com/gleitz/midi-js-soundfonts
- **라이선스**: FluidR3_GM — CC BY 3.0 / MusyngKite(알토 색소폰) — CC BY-SA 3.0
- **사용 악기**: acoustic_grand_piano, electric_piano_1, acoustic_guitar_nylon, electric_bass_finger, synth_bass_1, flute, alto_sax, string_ensemble_1, pad_2_warm, lead_2_sawtooth, lead_1_square, celesta, vibraphone

## 이전(재즈) 버전
v0.27.1까지 쓰던 Weimar Jazz Database(ODbL 1.0) 파생 통계는 v1.0에서 제거했다. 커밋 `d7af666`에 있다.

## 악기 소리
- **GeneralUser GS v2.0.3** (S. Christian Collins) — https://schristiancollins.com/generaluser.php · https://github.com/mrbumpy409/GeneralUser-GS
  - 라이선스(`sounds/LICENSE-GeneralUser-GS.txt`): 개인·상업 음악 제작에 제한 없이 사용, 소프트웨어 프로젝트에 넣거나 수정 가능. 다운로드 파일에 직접 링크하지 말고 사본을 둘 것.
  - `sounds/songsketch-gu.sf2`: 곡 스케치가 쓰는 프리셋 34개(피아노·일렉 피아노·첼레스타·글로켄슈필·비브라폰·마림바·튜블러 벨·나일론·스틸·클린·오버드라이브·디스토션 기타·핑거·피크·신스 베이스·바이올린·피치카토·하프·팀파니·현악 2종·합창·트럼펫·튜바·호른·브라스·알토 색소폰·바순·클라리넷·플루트·휘파람·스퀘어/소 리드·웜 패드) + 표준 드럼 킷만 남긴 사본(32MB → 18.2MB). 재생성: `node tools/trim_soundfont.mjs GeneralUser-GS.sf2 sounds/songsketch-gu.sf2` (`npm i spessasynth_core`).
- **SpessaSynth** (spessasynth_lib 4.4 · spessasynth_core 4.4, Apache-2.0) — `vendor/spessasynth/` (esbuild로 묶은 ESM + 워클릿, 라이선스 파일 포함).
- **midi-js-soundfonts** (FluidR3_GM CC BY 3.0 · MusyngKite CC BY-SA 3.0) — 사운드폰트를 받을 수 없을 때의 대체 샘플.

## 피아노 (sounds/piano.sf3 · sounds/piano/)

- **Salamander Grand Piano V3** (Alexander Holm, Yamaha C5) — https://github.com/sfzinstruments/SalamanderGrandPiano
  - 라이선스: CC BY 3.0 (`sounds/LICENSE-Salamander-Grand-Piano.txt`) — 상업용 포함 자유, 출처 표기 필요. 앱 바닥글과 이 문서에 표기.
  - `tools/build_piano.py`로 만든 사본: 단3도 간격 30개 음 × 세기 4단계(원본 16단계 중 6·10·13·16), 모노 44.1kHz, 음높이별 길이(8~2.2초)로 자르고 Ogg Vorbis로 압축한 SF3(4.0MB), 샘플 재생용 중간 세기 mp3 30개(0.7MB). 재조율(retuned) 센트값을 그대로 반영.
  - 사운드폰트 재생에서는 GeneralUser GS의 0번 피아노 대신 쓰인다(뱅크 우선순위).

## 샘플 분석 도구 (tools/analyze_samples.py)

- **basic-pitch** (Spotify, Apache-2.0) — 오디오 → 음표. ONNX 모델로 돌린다(`pip install basic-pitch --no-deps` + onnxruntime). 저장소에는 넣지 않는다.
- **librosa** (ISC) — 박 추적·크로마. **pretty_midi** (MIT) · **music21** (BSD) — MIDI·악보 읽기.
- 사용자 샘플 음악 파일은 저장소에 넣지 않는다(`samples/`는 .gitignore). `engine/style_stats.js`에는 분포·수치와, 서로 다른 2곡 이상에서 나온 진행·리듬 항목만 담는다.

## 국악기 (sounds/gugak.sf3)

- 국립국악원 「국악기 디지털 음원」 단음: https://www.gugak.go.kr/digitaleum/front/monotone/list.do — 산조가야금·태평소·대피리·산조아쟁·생황·양금·장구·꽹과리·징·용고·좌고·진고
  - 라이선스: 공공누리 제1유형(출처표시) — 상업 이용·변경 가능, 출처 표기 필요. 앱 바닥글과 이 문서에 표기(`sounds/LICENSE-Gugak.txt`).
  - 가공: 음 단위로 자르고 모노·음량 맞춤·조율 보정·반복 구간을 만들어 Ogg Vorbis 사운드폰트로 묶음(`tools/build_gugak.py`). 원본 WAV는 저장소에 넣지 않는다.

## 화면 글꼴 (스킨, v1.35)

- 파일 안에 넣은 글꼴(쓰는 글자만 추림): Galmuri11(`skin/LICENSE-Galmuri.txt`) · Limelight(`skin/LICENSE-Limelight.txt`) · DejaVu Sans(`skin/LICENSE-DejaVu.txt`)
- 구글 글꼴에서 받는 것: IBM Plex Sans KR · Poppins 등(SIL OFL 1.1)
