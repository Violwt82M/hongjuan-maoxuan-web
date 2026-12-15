/* =========================================================
   红卷 · 毛泽东选集数字文创馆 核心交互引擎
   支持在线部署及本地 file:// 离线双击完整运行（零外部依赖）
   ========================================================= */

(function () {
  'use strict';

  const CATALOG = window.MAOXUAN_CATALOG;
  const MAP = window.MAOXUAN_MAP;
  if (!CATALOG) {
    console.error('MAOXUAN_CATALOG 未加载');
    return;
  }

  const STORAGE_READ_KEY = 'hongjuan_read_stamps_v1';
  const STORAGE_PREF_KEY = 'hongjuan_reader_prefs_v1';
  const HALL_ORDER = ['entrance', 'map', 'curated', 'library', 'craft'];

  // Reverse index: articleId -> mapStopIdx
  const ARTICLE_TO_STOP = {};
  if (MAP && MAP.stops) {
    MAP.stops.forEach((s, idx) => {
      (s.articles || []).forEach(aid => { ARTICLE_TO_STOP[aid] = idx; });
    });
  }

  const state = {
    coverOpen: true,
    activeHall: 'entrance',
    currentSparkIdx: 0,
    currentDilemmaIdx: 0,
    activeVol: 1,
    searchQuery: '',
    fulltextResults: null,
    readSet: new Set(loadJSON(STORAGE_READ_KEY, [])),
    readerPrefs: Object.assign(
      { fontSize: 19, theme: 'paper' },
      loadJSON(STORAGE_PREF_KEY, {})
    ),
    currentArticleId: null,
    currentArticleData: null,
    bmStyle: 'crimson',
    volPromises: {},
    mapStopIdx: 0,
    mapLedgerMode: 'highlights',
    mapFilterQuery: '',
    mapZoomMode: 'overview',
    mapPlaying: false,
    mapTimer: null,
    mapViewBox: [0, 0, 920, 680]
  };

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveJSON(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (_) {}
  }

  function escHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function playNfcChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [587.33, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.08);
        gain.gain.setValueAtTime(0.001, now + i * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.08 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.08 + 0.32);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.08);
        osc.stop(now + i * 0.08 + 0.35);
      });
    } catch (_) {}
  }

  function loadVolume(volNum) {
    window.MAOXUAN_VOLS = window.MAOXUAN_VOLS || {};
    if (window.MAOXUAN_VOLS[volNum]) return Promise.resolve(window.MAOXUAN_VOLS[volNum]);
    if (state.volPromises[volNum]) return state.volPromises[volNum];

    state.volPromises[volNum] = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `data/vol${volNum}.js`;
      script.async = true;
      script.onload = () => {
        if (window.MAOXUAN_VOLS && window.MAOXUAN_VOLS[volNum]) resolve(window.MAOXUAN_VOLS[volNum]);
        else reject(new Error(`第${volNum}卷数据格式异常`));
      };
      script.onerror = () => reject(new Error(`未能加载 data/vol${volNum}.js`));
      document.head.appendChild(script);
    });
    return state.volPromises[volNum];
  }

  function loadAllVolumes() {
    return Promise.all([1, 2, 3, 4].map(loadVolume));
  }

  function getArticleMeta(id) {
    return CATALOG.articles.find(a => a.id === Number(id));
  }

  function volLabel(v) {
    return ['全四卷', '第一卷', '第二卷', '第三卷', '第四卷'][v] || `第${v}卷`;
  }

  // =========================================================
  // 0. OPENING IMPRESSION COVER & FIVE-HALL NAVIGATION
  // =========================================================
  function enterMuseum(instant) {
    const cover = document.getElementById('impressionCover');
    const app = document.getElementById('galleryApp');
    state.coverOpen = false;
    app.classList.remove('hidden');
    document.body.classList.remove('cover-active');

    if (instant) {
      cover.classList.add('hidden');
    } else {
      cover.classList.add('is-leaving');
      setTimeout(() => {
        if (!state.coverOpen) cover.classList.add('hidden');
      }, 650);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function replayCover() {
    const cover = document.getElementById('impressionCover');
    stopMapAutoPlay();
    state.coverOpen = true;
    cover.classList.remove('hidden');
    void cover.offsetWidth;
    cover.classList.remove('is-leaving');
    document.body.classList.add('cover-active');
  }

  function initImpressionCover() {
    const enterBtn = document.getElementById('enterMuseumBtn');
    const replayBtn = document.getElementById('replayCoverBtn');

    enterBtn.addEventListener('click', () => {
      playNfcChime();
      enterMuseum(false);
    });
    replayBtn.addEventListener('click', replayCover);

    document.addEventListener('keydown', (e) => {
      if (state.coverOpen && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        playNfcChime();
        enterMuseum(false);
      }
    });
  }

  function switchHall(hallKey) {
    if (!HALL_ORDER.includes(hallKey)) return;
    if (state.activeHall === 'map' && hallKey !== 'map') stopMapAutoPlay();
    state.activeHall = hallKey;

    document.querySelectorAll('.hall-tab').forEach(btn => {
      const isAct = btn.dataset.hall === hallKey;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });

    document.querySelectorAll('.hall').forEach(sec => {
      sec.classList.toggle('active', sec.dataset.hall === hallKey);
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (hallKey === 'craft') {
      renderBookmarkCanvas();
    }
  }

  function initHallNavigation() {
    document.querySelectorAll('.hall-tab').forEach(btn => {
      btn.addEventListener('click', () => switchHall(btn.dataset.hall));
    });

    document.querySelectorAll('[data-go-hall]').forEach(btn => {
      btn.addEventListener('click', () => switchHall(btn.dataset.goHall));
    });

    document.getElementById('openSearchBtn').addEventListener('click', () => {
      switchHall('library');
      setTimeout(() => {
        const inp = document.getElementById('librarySearchInput');
        if (inp) inp.focus();
      }, 150);
    });

    // Clean scroll border separation on sticky gallery header
    const header = document.getElementById('galleryHeader');
    window.addEventListener('scroll', () => {
      header.classList.toggle('scrolled', window.scrollY > 8);
    }, { passive: true });

    // Keyboard shortcuts 1-5 to switch exhibition halls
    document.addEventListener('keydown', (e) => {
      if (state.coverOpen) return;
      const tag = (e.target && e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (!document.getElementById('readerOverlay').classList.contains('hidden')) return;
      if (!document.getElementById('footprintModal').classList.contains('hidden')) return;

      const num = Number(e.key);
      if (num >= 1 && num <= 5) switchHall(HALL_ORDER[num - 1]);
    });
  }

  // =========================================================
  // 1. HALL 1: NFC 3D CARD WITH TAP-FLIP ANIMATION
  // =========================================================
  function initNfcStage() {
    const cardScene = document.getElementById('nfcCardScene');
    const card3d = document.getElementById('nfcCard3d');
    const flipBtn = document.getElementById('flipCardBtn');
    const simulateBtn = document.getElementById('simulateNfcBtn');
    const ripples = document.getElementById('nfcRipples');

    const toggleFlip = () => {
      card3d.classList.remove('tap-flipping', 'tap-flipping-from-back');
      card3d.style.transform = '';
      card3d.classList.toggle('is-flipped');
      flipBtn.textContent = card3d.classList.contains('is-flipped') ? '翻转查看正面' : '翻转查看背面';
    };
    cardScene.addEventListener('click', toggleFlip);
    flipBtn.addEventListener('click', toggleFlip);

    cardScene.addEventListener('mousemove', (e) => {
      if (card3d.classList.contains('is-flipped') || card3d.classList.contains('tap-flipping') || card3d.classList.contains('tap-flipping-from-back')) return;
      const rect = cardScene.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      card3d.style.transform = `rotateY(${x * 12}deg) rotateX(${-y * 10}deg)`;
    });
    cardScene.addEventListener('mouseleave', () => {
      if (!card3d.classList.contains('is-flipped')) card3d.style.transform = '';
    });

    const daySeed = Math.floor(Date.now() / 86400000);
    state.currentSparkIdx = daySeed % CATALOG.dailyQuotes.length;
    renderSpark(false);

    // Celebratory 3D NFC Tap Flip!
    let flipResetTimer = null;
    simulateBtn.addEventListener('click', () => {
      playNfcChime();

      // Trigger NFC concentric ripples
      ripples.classList.remove('pulsing');
      void ripples.offsetWidth;
      ripples.classList.add('pulsing');

      // Trigger full 3D card flip showcasing back NFC induction ring, then returning cleanly
      const wasFlipped = card3d.classList.contains('is-flipped');
      const animClass = wasFlipped ? 'tap-flipping-from-back' : 'tap-flipping';
      card3d.style.transform = '';
      card3d.classList.remove('tap-flipping', 'tap-flipping-from-back');
      void card3d.offsetWidth;
      card3d.classList.add(animClass);

      clearTimeout(flipResetTimer);
      flipResetTimer = setTimeout(() => {
        card3d.classList.remove('tap-flipping', 'tap-flipping-from-back');
      }, 1300);

      // Update Daily Spark at the peak of the flip (~420ms)
      setTimeout(() => {
        let nextIdx = Math.floor(Math.random() * CATALOG.dailyQuotes.length);
        if (nextIdx === state.currentSparkIdx) {
          nextIdx = (state.currentSparkIdx + 1) % CATALOG.dailyQuotes.length;
        }
        state.currentSparkIdx = nextIdx;
        renderSpark(true);
      }, 380);

      showToast('NFC 感应成功 · 卡片已翻转并抽取今日一签');
    });

    document.getElementById('sparkReadArticleBtn').addEventListener('click', () => {
      openReader(CATALOG.dailyQuotes[state.currentSparkIdx].id);
    });

    document.getElementById('sparkMakeBookmarkBtn').addEventListener('click', () => {
      const q = CATALOG.dailyQuotes[state.currentSparkIdx];
      goToBookmarkAtelier({
        quote: q.quote,
        source: `《${q.article}》`,
        date: q.date,
        tag: q.tag
      });
    });

    document.getElementById('exportCardFrontBtn').addEventListener('click', () => exportNfcCardPng('front'));
    document.getElementById('exportCardBackBtn').addEventListener('click', () => exportNfcCardPng('back'));
    document.getElementById('bpExportFrontBtn').addEventListener('click', () => exportNfcCardPng('front'));
    document.getElementById('bpExportBackBtn').addEventListener('click', () => exportNfcCardPng('back'));
  }

  function renderSpark(animate) {
    const q = CATALOG.dailyQuotes[state.currentSparkIdx];
    const card = document.getElementById('dailySparkCard');
    document.getElementById('sparkTag').textContent = q.tag;
    document.getElementById('sparkQuote').textContent = `“${q.quote}”`;
    document.getElementById('sparkTip').textContent = q.tip;
    document.getElementById('sparkSource').textContent = `出自《${q.article}》· ${q.date}`;

    if (animate) {
      card.classList.remove('flash');
      void card.offsetWidth;
      card.classList.add('flash');
    }
  }

  // =========================================================
  // 2. HALL 2: REAL CHINA MAP + FULL-WIDTH FLOWING ARTICLES
  // =========================================================
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(k => el.setAttribute(k, attrs[k]));
    return el;
  }

  function buildCurvedRoutePath(stops, endIdx) {
    if (endIdx <= 0) return '';
    let d = `M${stops[0].x},${stops[0].y}`;
    for (let i = 1; i <= endIdx; i++) {
      const a = stops[i - 1];
      const b = stops[i];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const curve = Math.min(34, dist * 0.16);
      const nx = dist > 0 ? -dy / dist : 0;
      const ny = dist > 0 ? dx / dist : 0;
      d += ` Q${(mx + nx * curve).toFixed(1)},${(my + ny * curve).toFixed(1)} ${b.x},${b.y}`;
    }
    return d;
  }

  let mapAnimRaf = null;
  function animateMapViewBox(targetVb) {
    const svg = document.getElementById('chinaMapSvg');
    if (!svg) return;
    if (mapAnimRaf) cancelAnimationFrame(mapAnimRaf);

    const startVb = state.mapViewBox.slice();
    const startT = performance.now();
    const dur = 480;

    function tick(now) {
      const p = Math.min(1, (now - startT) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      const cur = startVb.map((v, i) => v + (targetVb[i] - v) * ease);
      state.mapViewBox = cur;
      svg.setAttribute('viewBox', cur.map(v => v.toFixed(1)).join(' '));
      if (p < 1) mapAnimRaf = requestAnimationFrame(tick);
      else mapAnimRaf = null;
    }
    mapAnimRaf = requestAnimationFrame(tick);
  }

  function updateMapCamera() {
    if (!MAP) return;
    const scsGroup = document.getElementById('mapScsGroup');

    if (state.mapZoomMode === 'focus') {
      const stop = MAP.stops[state.mapStopIdx];
      const w = 360, h = 266;
      const vx = Math.max(0, Math.min(920 - w, stop.x - w / 2));
      const vy = Math.max(0, Math.min(680 - h, stop.y - h / 2));
      animateMapViewBox([vx, vy, w, h]);
      if (scsGroup) scsGroup.style.opacity = '0';
    } else {
      animateMapViewBox([0, 0, 920, 680]);
      if (scsGroup) scsGroup.style.opacity = '1';
    }
  }

  function initHistoricalMap() {
    const svg = document.getElementById('chinaMapSvg');
    if (!MAP || !svg) return;

    const stopsByProv = {};
    MAP.stops.forEach((s, idx) => {
      stopsByProv[s.province] = stopsByProv[s.province] || [];
      stopsByProv[s.province].push(idx);
    });

    svg.innerHTML = '';

    // 1. Subtle Cartographic Gridlines
    const gridG = svgEl('g', { id: 'mapGridLayer' });
    for (let x = 120; x < 920; x += 120) {
      gridG.appendChild(svgEl('line', { x1: x, y1: 0, x2: x, y2: 680, class: 'map-grid-line' }));
    }
    for (let y = 100; y < 680; y += 110) {
      gridG.appendChild(svgEl('line', { x1: 0, y1: y, x2: 920, y2: y, class: 'map-grid-line' }));
    }
    svg.appendChild(gridG);

    // 2. Real China Provinces
    const provG = svgEl('g', { id: 'mapProvincesLayer' });
    const hoverTip = document.getElementById('mapHoverTip');
    const wrapEl = document.getElementById('mapSvgWrap');

    MAP.provinces.forEach(p => {
      const list = stopsByProv[p.name];
      const totalArts = list ? list.reduce((acc, idx) => acc + MAP.stops[idx].articles.length, 0) : 0;
      const pathEl = svgEl('path', {
        d: p.d,
        class: `china-province${list ? ' has-stop' : ''}`,
        'data-province': p.name
      });

      pathEl.addEventListener('mouseenter', () => {
        hoverTip.textContent = list
          ? `${p.name} · ${list.length} 处坐标，收录 ${totalArts} 篇（点击切换）`
          : p.name;
        hoverTip.classList.remove('hidden');
      });
      pathEl.addEventListener('mousemove', (e) => {
        const rect = wrapEl.getBoundingClientRect();
        const lx = Math.min(rect.width - 220, Math.max(12, e.clientX - rect.left + 14));
        const ly = Math.max(12, e.clientY - rect.top - 38);
        hoverTip.style.left = `${lx}px`;
        hoverTip.style.top = `${ly}px`;
      });
      pathEl.addEventListener('mouseleave', () => hoverTip.classList.add('hidden'));

      if (list) {
        pathEl.addEventListener('click', () => {
          stopMapAutoPlay();
          const curPos = list.indexOf(state.mapStopIdx);
          selectMapStop(list[(curPos + 1) % list.length]);
        });
      }
      provG.appendChild(pathEl);
    });
    svg.appendChild(provG);

    // 3. Routes
    const routeG = svgEl('g', { id: 'mapRouteLayer' });
    routeG.appendChild(svgEl('path', { d: buildCurvedRoutePath(MAP.stops, MAP.stops.length - 1), class: 'route-base' }));
    routeG.appendChild(svgEl('path', { id: 'mapActiveRoutePath', d: '', class: 'route-active' }));
    svg.appendChild(routeG);

    // 4. Markers Layer
    svg.appendChild(svgEl('g', { id: 'mapStopsLayer' }));

    // 5. Standard South China Sea Inset
    const b = MAP.scsBox;
    const defs = svgEl('defs');
    const clip = svgEl('clipPath', { id: 'scsClip' });
    clip.appendChild(svgEl('rect', { x: b.x + 1, y: b.y + 1, width: b.w - 2, height: b.h - 2, rx: 4 }));
    defs.appendChild(clip);
    svg.appendChild(defs);

    const scsG = svgEl('g', { id: 'mapScsGroup', style: 'transition: opacity 0.28s ease;' });
    scsG.appendChild(svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 5, class: 'scs-frame' }));
    const scsInner = svgEl('g', { 'clip-path': 'url(#scsClip)' });
    MAP.scsPaths.forEach(item => {
      scsInner.appendChild(svgEl('path', {
        d: item.d,
        class: item.type === 'dash' ? 'scs-dash' : 'scs-land'
      }));
    });
    scsG.appendChild(scsInner);
    const scsTxt = svgEl('text', {
      x: b.x + b.w / 2, y: b.y + b.h - 8,
      'text-anchor': 'middle', class: 'scs-label'
    });
    scsTxt.textContent = '南海诸岛';
    scsG.appendChild(scsTxt);
    svg.appendChild(scsG);

    // 6. 13-Stop Timeline Rail
    const tlEl = document.getElementById('mapTimelineNodes');
    tlEl.innerHTML = MAP.stops.map((s, idx) => `
      <button class="tl-node" data-idx="${idx}" role="tab">
        <span class="tl-dot">${String(s.step).padStart(2, '0')}</span>
        <span class="tl-year">${escHtml(s.year.split('—')[0])}</span>
        <span class="tl-place">${escHtml(s.place.split(' · ')[0])}</span>
      </button>
    `).join('');

    tlEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.tl-node');
      if (!btn) return;
      stopMapAutoPlay();
      selectMapStop(Number(btn.dataset.idx));
    });

    // 7. Camera & Play Controls
    const overviewBtn = document.getElementById('mapOverviewBtn');
    const focusBtn = document.getElementById('mapFocusBtn');
    overviewBtn.addEventListener('click', () => {
      state.mapZoomMode = 'overview';
      overviewBtn.classList.add('active');
      focusBtn.classList.remove('active');
      updateMapCamera();
    });
    focusBtn.addEventListener('click', () => {
      state.mapZoomMode = 'focus';
      focusBtn.classList.add('active');
      overviewBtn.classList.remove('active');
      updateMapCamera();
    });

    document.getElementById('mapPlayBtn').addEventListener('click', () => {
      if (state.mapPlaying) stopMapAutoPlay();
      else startMapAutoPlay();
    });

    // Inline filter for full-width location articles grid
    const filterInp = document.getElementById('mapMiniFilter');
    filterInp.addEventListener('input', () => {
      state.mapFilterQuery = filterInp.value.trim();
      if (state.mapFilterQuery) {
        state.mapLedgerMode = 'all';
        updateMapLedgerTabsUI();
      }
      renderMapArticlesList();
    });

    // Start at Stop 7 (延安) or Stop 0 (广州)? Start at Stop 0 so chronological flow 1925->1949 is crisp!
    selectMapStop(0);
  }

  function startMapAutoPlay() {
    if (!MAP) return;
    state.mapPlaying = true;
    updatePlayBtnUI();
    if (state.mapStopIdx >= MAP.stops.length - 1) selectMapStop(0);
    showToast('开启 1925 至 1949 红色思想足迹自动演进');

    state.mapTimer = setInterval(() => {
      if (state.mapStopIdx < MAP.stops.length - 1) {
        selectMapStop(state.mapStopIdx + 1);
      } else {
        stopMapAutoPlay();
        showToast('十三处历史坐标演进完毕');
      }
    }, 3400);
  }

  function stopMapAutoPlay() {
    state.mapPlaying = false;
    if (state.mapTimer) {
      clearInterval(state.mapTimer);
      state.mapTimer = null;
    }
    updatePlayBtnUI();
  }

  function updatePlayBtnUI() {
    const btn = document.getElementById('mapPlayBtn');
    if (!btn) return;
    btn.classList.toggle('playing', state.mapPlaying);
    document.getElementById('mapPlayIcon').textContent = state.mapPlaying ? '❚❚' : '▶';
    document.getElementById('mapPlayLabel').textContent = state.mapPlaying ? '暂停演进' : '自动演进播放';
  }

  function selectMapStop(idx) {
    if (!MAP || idx < 0 || idx >= MAP.stops.length) return;
    state.mapStopIdx = idx;
    state.mapFilterQuery = '';
    const stop = MAP.stops[idx];
    // Default to showing ALL articles when <= 12 so user immediately sees full detail; for huge Yan'an/Shaanbei/Xibaipo, offer highlights + all toggle
    state.mapLedgerMode = stop.articles.length <= 12 ? 'all' : 'highlights';

    document.querySelectorAll('#mapProvincesLayer .china-province').forEach(p => {
      p.classList.toggle('is-active', p.dataset.province === stop.province);
    });

    const routeEl = document.getElementById('mapActiveRoutePath');
    if (routeEl) routeEl.setAttribute('d', buildCurvedRoutePath(MAP.stops, idx));

    const stopsG = document.getElementById('mapStopsLayer');
    stopsG.innerHTML = '';

    MAP.stops.forEach((s, i) => {
      if (i === idx) return;
      const visited = i < idx;
      const radius = s.articles.length >= 20 ? 6.2 : visited ? 5.0 : 4.2;
      const g = svgEl('g', { class: 'map-stop-group', 'data-idx': i });
      g.appendChild(svgEl('circle', {
        cx: s.x, cy: s.y, r: radius,
        fill: visited ? '#A67C37' : '#FFFDF9',
        stroke: visited ? '#7E1313' : '#A31D1D',
        'stroke-width': 1.6
      }));
      const title = svgEl('title');
      title.textContent = `${s.year} · ${s.place}（收录 ${s.articles.length} 篇）`;
      g.appendChild(title);
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        stopMapAutoPlay();
        selectMapStop(i);
      });
      stopsG.appendChild(g);
    });

    // Active star beacon + crisp sunlit ivory label
    const activeG = svgEl('g', { class: 'map-stop-group' });
    activeG.appendChild(svgEl('circle', { cx: stop.x, cy: stop.y, r: 14, class: 'stop-pin-halo' }));
    activeG.appendChild(svgEl('circle', {
      cx: stop.x, cy: stop.y, r: 9,
      fill: '#A31D1D', stroke: '#FFFDF8', 'stroke-width': 2
    }));

    const starPts = [];
    for (let k = 0; k < 10; k++) {
      const r = k % 2 === 0 ? 5.6 : 2.4;
      const ang = (Math.PI / 5) * k - Math.PI / 2;
      starPts.push(`${(stop.x + Math.cos(ang) * r).toFixed(1)},${(stop.y + Math.sin(ang) * r).toFixed(1)}`);
    }
    activeG.appendChild(svgEl('polygon', { points: starPts.join(' '), fill: '#F6D78E' }));

    const labelStr = `${stop.year} · ${stop.place}（${stop.articles.length}篇）`;
    const pillW = Math.max(122, labelStr.length * 11 + 18);
    const pillH = 27;
    const placeLeft = stop.x > 580;
    const px = placeLeft ? stop.x - pillW - 14 : stop.x + 14;
    const py = stop.y - pillH / 2;

    activeG.appendChild(svgEl('rect', {
      x: px, y: py, width: pillW, height: pillH, rx: 13.5, class: 'stop-pin-label-bg'
    }));
    const txtEl = svgEl('text', {
      x: px + pillW / 2, y: py + 17.5, 'text-anchor': 'middle', class: 'stop-pin-label-text'
    });
    txtEl.textContent = labelStr;
    activeG.appendChild(txtEl);
    stopsG.appendChild(activeG);

    document.getElementById('mapCoordWatermark').textContent =
      `${stop.province} · 东经 ${stop.lon.toFixed(2)}° · 北纬 ${stop.lat.toFixed(2)}° · 共 ${stop.articles.length} 篇`;

    const pct = (idx / (MAP.stops.length - 1)) * 100;
    document.getElementById('timelineProgressFill').style.width = `${pct}%`;
    document.querySelectorAll('#mapTimelineNodes .tl-node').forEach((n, i) => {
      n.classList.toggle('active', i === idx);
      n.classList.toggle('visited', i < idx);
    });

    renderMapStoryCard();
    renderMapArticlesSection();
    updateMapCamera();
  }

  function renderMapStoryCard() {
    const panel = document.getElementById('mapDetailPanel');
    if (!MAP || !panel) return;
    const s = MAP.stops[state.mapStopIdx];
    const total = MAP.stops.length;

    panel.innerHTML = `
      <div>
        <div class="md-meta-line">
          <span>第 ${s.step} / ${total} 处历史坐标</span>
          <span class="md-vol-text">${escHtml(s.vol)} · ${s.articles.length} 篇</span>
        </div>
        <div class="md-place-row">
          <h2 class="md-place">${escHtml(s.place)}</h2>
          <span class="md-year">${escHtml(s.year)}</span>
        </div>
        <div class="md-phase">${escHtml(s.province)} · ${escHtml(s.phase)}</div>
        <h3 class="md-story-title">${escHtml(s.title)}</h3>
        <p class="md-story">${escHtml(s.story)}</p>
        <blockquote class="md-quote">“${escHtml(s.quote)}”</blockquote>
      </div>

      <div class="md-nav-row">
        <button class="md-nav-btn" id="mapPrevStopBtn" ${state.mapStopIdx === 0 ? 'disabled' : ''}>← 上一坐标</button>
        <button class="inline-action strong" id="scrollToMapArticlesBtn">查看下方 ${s.articles.length} 篇文献 ↓</button>
        <button class="md-nav-btn" id="mapNextStopBtn" ${state.mapStopIdx === total - 1 ? 'disabled' : ''}>下一坐标 →</button>
      </div>
    `;

    document.getElementById('mapPrevStopBtn').addEventListener('click', () => {
      stopMapAutoPlay();
      selectMapStop(state.mapStopIdx - 1);
    });
    document.getElementById('mapNextStopBtn').addEventListener('click', () => {
      stopMapAutoPlay();
      selectMapStop(state.mapStopIdx + 1);
    });
    document.getElementById('scrollToMapArticlesBtn').addEventListener('click', () => {
      document.getElementById('mapArticlesSection').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function renderMapArticlesSection() {
    if (!MAP) return;
    const s = MAP.stops[state.mapStopIdx];
    const hasMany = s.articles.length > 12;

    document.getElementById('mapArticlesHeading').textContent = `${s.place}诞生的《毛选》文献（共 ${s.articles.length} 篇）`;
    document.getElementById('mapArticlesSub').textContent = `${s.dateRange} · ${s.province} · 点击任意篇目进入沉浸精读`;

    const tabsEl = document.getElementById('mapLedgerTabs');
    const filterInp = document.getElementById('mapMiniFilter');
    filterInp.value = state.mapFilterQuery;

    if (hasMany) {
      tabsEl.classList.remove('hidden');
      filterInp.classList.remove('hidden');
      tabsEl.innerHTML = `
        <button class="seg-btn ${state.mapLedgerMode === 'highlights' ? 'active' : ''}" data-mode="highlights">重点名篇 (${s.highlights.length})</button>
        <button class="seg-btn ${state.mapLedgerMode === 'all' ? 'active' : ''}" data-mode="all">全部文献 (${s.articles.length}篇)</button>
      `;
      tabsEl.querySelectorAll('.seg-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          state.mapLedgerMode = btn.dataset.mode;
          updateMapLedgerTabsUI();
          renderMapArticlesList();
        });
      });
    } else {
      tabsEl.classList.add('hidden');
      filterInp.classList.toggle('hidden', s.articles.length <= 4);
    }

    renderMapArticlesList();
  }

  function updateMapLedgerTabsUI() {
    document.querySelectorAll('#mapLedgerTabs .seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === state.mapLedgerMode);
    });
  }

  function renderMapArticlesList() {
    const listEl = document.getElementById('mapArticlesScroll');
    if (!MAP || !listEl) return;
    const s = MAP.stops[state.mapStopIdx];
    const sourceIds = state.mapLedgerMode === 'highlights' && s.highlights && s.highlights.length
      ? s.highlights
      : s.articles;

    const q = state.mapFilterQuery.toLowerCase();
    const metas = sourceIds
      .map(id => getArticleMeta(id))
      .filter(m => m && (!q || m.title.toLowerCase().includes(q) || m.date.toLowerCase().includes(q) || m.excerpt.toLowerCase().includes(q)));

    if (metas.length === 0) {
      listEl.innerHTML = `<div class="empty-state">此地文献中未找到“${escHtml(state.mapFilterQuery)}”</div>`;
      return;
    }

    listEl.innerHTML = metas.map(m => {
      const readEl = state.readSet.has(m.id)
        ? '<span class="read-mark-text">已阅</span>'
        : '<span class="md-art-cta">精读全文 →</span>';
      return `
        <button class="md-art-card" data-aid="${m.id}">
          <div class="md-art-meta">
            <span>${volLabel(m.vol)} · ${escHtml(m.date)}</span>
            <span>${(m.wordCount / 1000).toFixed(1)}k 字</span>
          </div>
          <h3 class="md-art-title">《${escHtml(m.title)}》</h3>
          <p class="md-art-excerpt">${escHtml(m.excerpt)}</p>
          <div class="md-art-foot">
            <span>${escHtml(m.subperiod)}</span>
            ${readEl}
          </div>
        </button>
      `;
    }).join('');

    listEl.querySelectorAll('.md-art-card').forEach(card => {
      card.addEventListener('click', () => {
        stopMapAutoPlay();
        openReader(Number(card.dataset.aid));
      });
    });
  }

  // =========================================================
  // 3. HALL 3: YOUTH DILEMMAS & THREAD-BOUND BOOKSHELF
  // =========================================================
  function initDilemmas() {
    const tabsEl = document.getElementById('dilemmaTabs');
    tabsEl.innerHTML = CATALOG.dilemmas.map((d, idx) => `
      <button class="dilemma-pill ${idx === 0 ? 'active' : ''}" data-idx="${idx}" role="tab">
        <span>${escHtml(d.label)}</span>
      </button>
    `).join('');

    tabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.dilemma-pill');
      if (!btn) return;
      state.currentDilemmaIdx = Number(btn.dataset.idx);
      tabsEl.querySelectorAll('.dilemma-pill').forEach((b, i) => {
        b.classList.toggle('active', i === state.currentDilemmaIdx);
      });
      renderDilemmaStage();
    });

    renderDilemmaStage();
  }

  function renderDilemmaStage() {
    const d = CATALOG.dilemmas[state.currentDilemmaIdx];
    const meta = getArticleMeta(d.articleId);
    const stageEl = document.getElementById('dilemmaStage');
    stageEl.innerHTML = `
      <div class="dilemma-quote-box">
        <blockquote class="dilemma-quote-text">“${escHtml(d.quote)}”</blockquote>
        <div class="dilemma-article-ref">出自 ${volLabel(meta.vol)}《${escHtml(d.articleTitle)}》· ${escHtml(meta.date)}</div>
      </div>
      <div>
        <p class="dilemma-insight-text">${escHtml(d.insight)}</p>
        <div class="dilemma-actions">
          <button class="btn-crimson-primary sm" id="dilemmaReadBtn">精读《${escHtml(d.articleTitle)}》</button>
          <button class="inline-action strong" id="dilemmaBmBtn">入工坊制签</button>
        </div>
      </div>
    `;

    document.getElementById('dilemmaReadBtn').addEventListener('click', () => openReader(d.articleId));
    document.getElementById('dilemmaBmBtn').addEventListener('click', () => {
      goToBookmarkAtelier({
        quote: d.quote,
        source: `《${d.articleTitle}》`,
        date: meta.date,
        tag: d.label.split('·')[0].trim().slice(0, 4)
      });
    });
  }

  const CLOTH_THEMES = [
    'cloth-crimson', 'cloth-indigo', 'cloth-ochre', 'cloth-jade',
    'cloth-crimson', 'cloth-jade', 'cloth-ochre', 'cloth-indigo'
  ];

  function renderFeaturedGrid() {
    const grid = document.getElementById('featuredGrid');
    const featured = CATALOG.articles.filter(a => a.featured);

    grid.innerHTML = featured.map((a, idx) => {
      const m = a.featuredMeta;
      const mins = Math.max(2, Math.round(a.wordCount / 450));
      const isRead = state.readSet.has(a.id);
      const cloth = CLOTH_THEMES[idx % CLOTH_THEMES.length];
      return `
        <article class="thread-book ${cloth}" data-id="${a.id}" tabindex="0">
          <div class="tb-top-row">
            <div class="tb-title-slip">${escHtml(a.title)}</div>
            <div class="tb-meta-col">
              <div>${escHtml(m.tag)}</div>
              <div>${volLabel(a.vol)}</div>
              <div>${escHtml(a.date.slice(0, 5))}</div>
            </div>
          </div>

          <p class="tb-quote">“${escHtml(m.quote)}”</p>

          <div class="tb-foot">
            <span>约 ${mins} 分钟</span>
            ${isRead ? '<span class="read-mark-text">已阅</span>' : '<span class="tb-cta">展卷精读 →</span>'}
          </div>
        </article>
      `;
    }).join('');
  }

  function initFeaturedEvents() {
    const grid = document.getElementById('featuredGrid');
    grid.addEventListener('click', (e) => {
      const card = e.target.closest('.thread-book');
      if (card) openReader(Number(card.dataset.id));
    });
    grid.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const card = e.target.closest('.thread-book');
        if (card) {
          e.preventDefault();
          openReader(Number(card.dataset.id));
        }
      }
    });
  }

  // =========================================================
  // 4. HALL 4: FOUR-VOLUME ARCHIVE & FULL-TEXT SEARCH
  // =========================================================
  function initLibrary() {
    const tabsEl = document.getElementById('volumeTabs');
    const counts = { 0: CATALOG.articles.length, 1: 0, 2: 0, 3: 0, 4: 0 };
    CATALOG.articles.forEach(a => { counts[a.vol]++; });

    const tabDefs = [
      ...CATALOG.volumes.map(v => ({
        vol: v.vol,
        title: v.name,
        sub: `${v.period} · ${v.years.replace(' — ', '至')}`,
        count: `${counts[v.vol]} 篇`
      })),
      { vol: 0, title: '全部四卷', sub: '1925至1949 完整编年', count: `${counts[0]} 篇` }
    ];

    tabsEl.innerHTML = tabDefs.map(t => `
      <button class="vol-tab ${t.vol === state.activeVol ? 'active' : ''}" data-vol="${t.vol}" role="tab">
        <div class="vol-tab-title">
          <span>${escHtml(t.title)}</span>
          <span class="vol-tab-count">${escHtml(t.count)}</span>
        </div>
        <div class="vol-tab-sub">${escHtml(t.sub)}</div>
      </button>
    `).join('');

    tabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.vol-tab');
      if (!btn) return;
      state.activeVol = Number(btn.dataset.vol);
      state.fulltextResults = null;
      tabsEl.querySelectorAll('.vol-tab').forEach(b => {
        b.classList.toggle('active', Number(b.dataset.vol) === state.activeVol);
      });
      renderLibrary();
    });

    const input = document.getElementById('librarySearchInput');
    const clearBtn = document.getElementById('clearSearchBtn');
    const fulltextBtn = document.getElementById('fulltextSearchBtn');

    input.addEventListener('input', () => {
      state.searchQuery = input.value.trim();
      state.fulltextResults = null;
      clearBtn.classList.toggle('hidden', !state.searchQuery);
      renderLibrary();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && input.value.trim()) runFulltextSearch(input.value.trim());
    });

    clearBtn.addEventListener('click', () => {
      input.value = '';
      state.searchQuery = '';
      state.fulltextResults = null;
      clearBtn.classList.add('hidden');
      renderLibrary();
    });

    fulltextBtn.addEventListener('click', () => {
      const q = input.value.trim();
      if (!q) {
        input.focus();
        showToast('请输入要在四卷 64 万字中检索的关键词');
        return;
      }
      runFulltextSearch(q);
    });

    document.getElementById('catalogGrid').addEventListener('click', (e) => {
      const item = e.target.closest('.catalog-item');
      if (item) openReader(Number(item.dataset.id));
    });

    renderLibrary();
  }

  async function runFulltextSearch(keyword) {
    const statusRow = document.getElementById('libraryStatusRow');
    statusRow.innerHTML = `<span>正在加载第一至四卷全文并深度检索“<strong>${escHtml(keyword)}</strong>”...</span>`;

    try {
      await loadAllVolumes();
      const kwLower = keyword.toLowerCase();
      const matches = [];

      CATALOG.articles.forEach(meta => {
        const full = window.MAOXUAN_VOLS[meta.vol][String(meta.id)];
        if (!full) return;

        let hitSnippet = '';
        let hitCount = 0;
        if (meta.title.toLowerCase().includes(kwLower)) hitCount += 5;

        for (const blk of full.blocks) {
          const text = blk.c;
          const pos = text.toLowerCase().indexOf(kwLower);
          if (pos !== -1) {
            hitCount++;
            if (!hitSnippet) {
              const start = Math.max(0, pos - 24);
              const end = Math.min(text.length, pos + keyword.length + 52);
              const rawSlice = (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
              const escaped = escHtml(rawSlice);
              const escKw = escHtml(keyword).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              hitSnippet = escaped.replace(new RegExp(escKw, 'gi'), m => `<mark>${m}</mark>`);
            }
          }
        }
        if (hitCount > 0) matches.push({ meta, hitCount, hitSnippet });
      });

      matches.sort((a, b) => b.hitCount - a.hitCount);
      state.fulltextResults = { keyword, matches };
      renderLibrary();
    } catch (err) {
      showToast('全文检索加载失败：' + err.message);
      renderLibrary();
    }
  }

  function renderLibrary() {
    const introBox = document.getElementById('volumeIntroBox');
    const statusRow = document.getElementById('libraryStatusRow');
    const grid = document.getElementById('catalogGrid');

    if (state.activeVol === 0) {
      introBox.innerHTML = `<strong>全部四卷（1925至1949）</strong>：完整收录《毛泽东选集》一至四卷 159 篇原著，共计 64.3 万余字与 1175 条原版详注。`;
    } else {
      const vMeta = CATALOG.volumes.find(v => v.vol === state.activeVol);
      introBox.innerHTML = `<strong>${escHtml(vMeta.name)} · ${escHtml(vMeta.period)}</strong>：${escHtml(vMeta.desc)}`;
    }

    if (state.fulltextResults) {
      const { keyword, matches } = state.fulltextResults;
      statusRow.innerHTML = `
        <span>四卷全文检索“<strong>${escHtml(keyword)}</strong>”：共命中 <strong>${matches.length}</strong> 篇原著</span>
        <button class="inline-action strong" id="resetFulltextBtn">返回当前卷目录</button>
      `;
      document.getElementById('resetFulltextBtn').addEventListener('click', () => {
        state.fulltextResults = null;
        renderLibrary();
      });
      if (matches.length === 0) {
        grid.innerHTML = `<div class="empty-state">四卷 64 万字原著中未检索到“${escHtml(keyword)}”，请尝试更换关键词。</div>`;
        return;
      }
      grid.innerHTML = matches.map(({ meta, hitCount, hitSnippet }) => renderCatalogCard(meta, hitSnippet, `命中 ${hitCount} 处`)).join('');
      return;
    }

    const q = state.searchQuery.toLowerCase();
    const list = CATALOG.articles.filter(a => {
      if (state.activeVol !== 0 && a.vol !== state.activeVol) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.date.toLowerCase().includes(q) ||
        a.subperiod.toLowerCase().includes(q) ||
        a.excerpt.toLowerCase().includes(q)
      );
    });

    statusRow.innerHTML = q
      ? `<span>目录筛选“${escHtml(state.searchQuery)}”：显示 <strong>${list.length}</strong> 篇（点击右侧「全文深度检索」可检索 64 万字正文）</span>`
      : `<span>当前显示 <strong>${list.length}</strong> 篇典藏原著 · 点击任意篇目展开沉浸精读</span>`;

    if (list.length === 0) {
      grid.innerHTML = `<div class="empty-state">目录中未找到包含“${escHtml(state.searchQuery)}”的篇名，请点击右上角「全文深度检索」在正文中查找。</div>`;
      return;
    }

    grid.innerHTML = list.map(a => renderCatalogCard(a, escHtml(a.excerpt), null)).join('');
  }

  function renderCatalogCard(a, excerptHtml, badgeExtra) {
    const isRead = state.readSet.has(a.id);
    const numStr = String(a.id + 1).padStart(3, '0');
    const stopIdx = ARTICLE_TO_STOP[a.id];
    const placeTag = (MAP && stopIdx !== undefined) ? MAP.stops[stopIdx].place.split(' · ')[0] : '';
    return `
      <article class="catalog-item" data-id="${a.id}">
        <div class="cat-item-head">
          <span class="cat-num">${numStr}</span>
          <span>${volLabel(a.vol)} · ${placeTag ? placeTag + ' · ' : ''}${escHtml(a.date)}</span>
        </div>
        <h3 class="cat-title">${escHtml(a.title)}</h3>
        <p class="cat-excerpt">${excerptHtml}</p>
        <div class="cat-foot">
          <span>${badgeExtra ? escHtml(badgeExtra) : `${(a.wordCount / 1000).toFixed(1)}k 字 · ${escHtml(a.subperiod)}`}</span>
          ${isRead ? '<span class="read-mark-text">已阅</span>' : '<span class="md-art-cta">阅读 →</span>'}
        </div>
      </article>
    `;
  }

  // =========================================================
  // 5. IMMERSIVE FULL-TEXT READER
  // =========================================================
  const CIRCLED_DIGITS = '⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽⑾⑿⒀⒁⒂⒃⒄⒅⒆⒇';

  function initReader() {
    const overlay = document.getElementById('readerOverlay');
    const scrollEl = document.getElementById('readerScroll');
    const progressBar = document.getElementById('readerProgressBar');

    applyReaderPrefs();
    document.getElementById('closeReaderBtn').addEventListener('click', closeReader);

    scrollEl.addEventListener('scroll', () => {
      const max = scrollEl.scrollHeight - scrollEl.clientHeight;
      const pct = max > 0 ? Math.min(100, (scrollEl.scrollTop / max) * 100) : 0;
      progressBar.style.width = `${pct}%`;
      hideFootnotePopover();
    });

    document.getElementById('fontDecBtn').addEventListener('click', () => {
      state.readerPrefs.fontSize = Math.max(15, state.readerPrefs.fontSize - 2);
      applyReaderPrefs();
    });
    document.getElementById('fontIncBtn').addEventListener('click', () => {
      state.readerPrefs.fontSize = Math.min(28, state.readerPrefs.fontSize + 2);
      applyReaderPrefs();
    });
    document.getElementById('fontStageBtn').addEventListener('click', () => {
      state.readerPrefs.fontSize = state.readerPrefs.fontSize >= 24 ? 19 : 25;
      applyReaderPrefs();
      showToast(state.readerPrefs.fontSize >= 24 ? '已切换大屏演讲字号 (25px)' : '已恢复常规字号 (19px)');
    });

    overlay.querySelectorAll('.r-theme-dot').forEach(btn => {
      btn.addEventListener('click', () => {
        state.readerPrefs.theme = btn.dataset.theme;
        applyReaderPrefs();
      });
    });

    const tocDrawer = document.getElementById('readerTocDrawer');
    document.getElementById('readerTocToggle').addEventListener('click', () => tocDrawer.classList.toggle('hidden'));
    document.getElementById('closeTocDrawerBtn').addEventListener('click', () => tocDrawer.classList.add('hidden'));

    document.getElementById('readerLocPill').addEventListener('click', () => {
      if (state.currentArticleId === null) return;
      const stopIdx = ARTICLE_TO_STOP[state.currentArticleId];
      if (stopIdx !== undefined) {
        closeReader();
        switchHall('map');
        selectMapStop(stopIdx);
        showToast(`已在星火时空地图定位至：${MAP.stops[stopIdx].place}`);
      }
    });

    document.getElementById('stampArticleBtn').addEventListener('click', () => {
      if (state.currentArticleId === null) return;
      if (state.readSet.has(state.currentArticleId)) {
        state.readSet.delete(state.currentArticleId);
        showToast('已取消本篇“已阅”印章');
      } else {
        state.readSet.add(state.currentArticleId);
        playNfcChime();
        showToast('盖印成功 · 已收录至我的红卷阅读印记');
      }
      saveJSON(STORAGE_READ_KEY, Array.from(state.readSet));
      updateStampButtonUI();
      updateFootprintBadge();
      renderFeaturedGrid();
      renderLibrary();
      renderMapArticlesList();
    });

    document.getElementById('readerBookmarkBtn').addEventListener('click', () => {
      if (!state.currentArticleData) return;
      const sel = (window.getSelection && window.getSelection().toString() || '').trim();
      const meta = getArticleMeta(state.currentArticleId);
      const fallbackQuote = (meta && meta.featuredMeta && meta.featuredMeta.quote)
        || (state.currentArticleData.blocks.find(b => b.t === 'p')?.c.replace(/[⑴-⒇]/g, '').slice(0, 68) || '');
      closeReader();
      goToBookmarkAtelier({
        quote: sel && sel.length >= 4 ? sel.slice(0, 110) : fallbackQuote,
        source: `《${state.currentArticleData.title}》`,
        date: state.currentArticleData.date,
        tag: '实事求是'
      });
    });

    document.getElementById('prevArticleBtn').addEventListener('click', () => {
      if (state.currentArticleId > 0) openReader(state.currentArticleId - 1);
    });
    document.getElementById('nextArticleBtn').addEventListener('click', () => {
      if (state.currentArticleId < CATALOG.articles.length - 1) openReader(state.currentArticleId + 1);
    });

    document.getElementById('readerBody').addEventListener('click', (e) => {
      const fnBtn = e.target.closest('.fn-ref');
      if (fnBtn) {
        e.stopPropagation();
        showFootnotePopover(Number(fnBtn.dataset.fn), fnBtn);
        return;
      }
      const qBtn = e.target.closest('.para-quote-btn');
      if (qBtn && state.currentArticleData) {
        closeReader();
        goToBookmarkAtelier({
          quote: qBtn.dataset.text.slice(0, 110),
          source: `《${state.currentArticleData.title}》`,
          date: state.currentArticleData.date,
          tag: '红卷摘录'
        });
      }
    });

    document.getElementById('closeFnPopBtn').addEventListener('click', hideFootnotePopover);
    overlay.addEventListener('click', (e) => {
      if (!e.target.closest('#footnotePopover') && !e.target.closest('.fn-ref')) hideFootnotePopover();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!document.getElementById('footprintModal').classList.contains('hidden')) closeFootprintModal();
        else if (!overlay.classList.contains('hidden')) closeReader();
      }
    });
  }

  function applyReaderPrefs() {
    const overlay = document.getElementById('readerOverlay');
    const bodyEl = document.getElementById('readerBody');
    overlay.setAttribute('data-theme', state.readerPrefs.theme);
    bodyEl.style.setProperty('--reader-font-size', `${state.readerPrefs.fontSize}px`);
    overlay.querySelectorAll('.r-theme-dot').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.theme === state.readerPrefs.theme);
    });
    document.getElementById('fontStageBtn').classList.toggle('active', state.readerPrefs.fontSize >= 24);
    saveJSON(STORAGE_PREF_KEY, state.readerPrefs);
  }

  async function openReader(articleId) {
    const meta = getArticleMeta(articleId);
    if (!meta) return;
    if (state.coverOpen) enterMuseum(true);

    const overlay = document.getElementById('readerOverlay');
    const loadingEl = document.getElementById('readerLoading');
    const contentEl = document.getElementById('readerContent');
    const scrollEl = document.getElementById('readerScroll');

    state.currentArticleId = meta.id;
    overlay.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    loadingEl.classList.remove('hidden');
    contentEl.classList.add('hidden');
    document.getElementById('readerTocDrawer').classList.add('hidden');
    document.getElementById('readerCrumb').textContent = `${volLabel(meta.vol)} · ${meta.title}`;
    hideFootnotePopover();

    try {
      const volData = await loadVolume(meta.vol);
      const art = volData[String(meta.id)];
      if (!art) throw new Error('未找到该篇正文数据');
      state.currentArticleData = art;
      renderArticle(art);
      loadingEl.classList.add('hidden');
      contentEl.classList.remove('hidden');
      scrollEl.scrollTop = 0;
      document.getElementById('readerProgressBar').style.width = '0%';
      try { history.replaceState(null, '', `#read-${meta.id}`); } catch (_) {}
    } catch (err) {
      loadingEl.textContent = `加载失败：${err.message}`;
    }
  }

  function closeReader() {
    document.getElementById('readerOverlay').classList.add('hidden');
    document.body.style.overflow = '';
    hideFootnotePopover();
    try {
      if (location.hash.startsWith('#read-')) history.replaceState(null, '', location.pathname + location.search);
    } catch (_) {}
  }

  function injectInteractiveFootnotes(text, notesMap) {
    return escHtml(text).replace(/([⑴-⒇])|〔(\d+)〕/g, (m, circled, bracketed) => {
      const num = circled ? CIRCLED_DIGITS.indexOf(circled) + 1 : Number(bracketed);
      return notesMap[num] ? `<button class="fn-ref" data-fn="${num}" title="查看注释〔${num}〕">${num}</button>` : m;
    });
  }

  function renderArticle(art) {
    document.getElementById('readerVolPill').textContent = volLabel(art.vol);
    document.getElementById('readerPeriodPill').textContent = art.subperiod;

    const locBtn = document.getElementById('readerLocPill');
    const stopIdx = ARTICLE_TO_STOP[art.id];
    if (MAP && stopIdx !== undefined) {
      locBtn.textContent = `地图定位：${MAP.stops[stopIdx].place}`;
      locBtn.classList.remove('hidden');
    } else {
      locBtn.classList.add('hidden');
    }

    document.getElementById('readerArticleTitle').textContent = art.title;

    const subEl = document.getElementById('readerArticleSubtitle');
    if (art.subtitle) {
      subEl.textContent = art.subtitle;
      subEl.classList.remove('hidden');
    } else {
      subEl.classList.add('hidden');
    }

    const mins = Math.max(2, Math.round(art.wordCount / 450));
    document.getElementById('readerDate').textContent = art.date;
    document.getElementById('readerWordCount').textContent = `约 ${art.wordCount.toLocaleString()} 字`;
    document.getElementById('readerReadTime').textContent = `预计精读 ${mins} 分钟`;

    const edBox = document.getElementById('readerEditorNote');
    if (art.editorNote) {
      document.getElementById('readerEditorNoteText').textContent = art.editorNote;
      edBox.classList.remove('hidden');
    } else {
      edBox.classList.add('hidden');
    }

    const notesMap = {};
    (art.notes || []).forEach(n => { notesMap[n.n] = n.c; });

    const tocItems = [];
    document.getElementById('readerBody').innerHTML = art.blocks.map((blk, idx) => {
      if (blk.t === 'h2' || blk.t === 'h3') {
        const hid = `sec-${idx}`;
        tocItems.push({ id: hid, level: blk.t, text: blk.c.replace(/[⑴-⒇]/g, '') });
        return `<${blk.t} id="${hid}">${injectInteractiveFootnotes(blk.c, notesMap)}</${blk.t}>`;
      }
      if (blk.t === 'q') {
        return `<blockquote class="article-quote-block">${injectInteractiveFootnotes(blk.c, notesMap)}</blockquote>`;
      }
      const cleanForQuote = blk.c.replace(/[⑴-⒇]|〔\d+〕/g, '').trim();
      return `
        <div class="article-para-wrap">
          <p class="article-para">${injectInteractiveFootnotes(blk.c, notesMap)}</p>
          <button class="para-quote-btn" data-text="${escHtml(cleanForQuote)}" title="摘录此段制作书签">摘录</button>
        </div>
      `;
    }).join('');

    const tocToggle = document.getElementById('readerTocToggle');
    const tocList = document.getElementById('readerTocList');
    if (tocItems.length >= 2) {
      tocToggle.classList.remove('hidden');
      tocList.innerHTML = tocItems.map(item => `
        <li><button data-target="${item.id}" style="padding-left:${item.level === 'h3' ? 24 : 12}px">${escHtml(item.text)}</button></li>
      `).join('');
      tocList.onclick = (e) => {
        const b = e.target.closest('button[data-target]');
        if (!b) return;
        const target = document.getElementById(b.dataset.target);
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        document.getElementById('readerTocDrawer').classList.add('hidden');
      };
    } else {
      tocToggle.classList.add('hidden');
    }

    const notesSec = document.getElementById('readerNotesSection');
    const notesList = document.getElementById('readerNotesList');
    if (art.notes && art.notes.length > 0) {
      notesSec.classList.remove('hidden');
      notesList.innerHTML = art.notes.map(n => `<li value="${n.n}">${escHtml(n.c)}</li>`).join('');
    } else {
      notesSec.classList.add('hidden');
    }

    const prevMeta = art.id > 0 ? getArticleMeta(art.id - 1) : null;
    const nextMeta = art.id < CATALOG.articles.length - 1 ? getArticleMeta(art.id + 1) : null;
    document.getElementById('prevArticleBtn').disabled = !prevMeta;
    document.getElementById('prevArticleTitle').textContent = prevMeta ? prevMeta.title : '已是第一卷首篇';
    document.getElementById('nextArticleBtn').disabled = !nextMeta;
    document.getElementById('nextArticleTitle').textContent = nextMeta ? nextMeta.title : '已是第四卷终篇';

    updateStampButtonUI();
  }

  function updateStampButtonUI() {
    const btn = document.getElementById('stampArticleBtn');
    const cap = document.getElementById('stampCaption');
    const stamped = state.readSet.has(state.currentArticleId);
    btn.classList.toggle('stamped', stamped);
    cap.textContent = stamped
      ? '已加盖「实事求是 · 已阅」红卷典藏印章'
      : '读毕盖印 · 记录红色阅读足迹';
  }

  function showFootnotePopover(num, anchorEl) {
    if (!state.currentArticleData) return;
    const note = (state.currentArticleData.notes || []).find(n => n.n === num);
    if (!note) return;

    const pop = document.getElementById('footnotePopover');
    document.getElementById('fnPopTitle').textContent = `原版注释 〔${num}〕`;
    document.getElementById('fnPopBody').textContent = note.c;
    pop.classList.remove('hidden');

    const rect = anchorEl.getBoundingClientRect();
    const popW = Math.min(380, window.innerWidth - 32);
    const left = Math.max(16, Math.min(window.innerWidth - popW - 16, rect.left + rect.width / 2 - popW / 2));
    let top = rect.bottom + 10;
    const popH = pop.offsetHeight || 140;
    if (top + popH > window.innerHeight - 16) top = Math.max(70, rect.top - popH - 10);

    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function hideFootnotePopover() {
    document.getElementById('footnotePopover').classList.add('hidden');
  }

  // =========================================================
  // 6. HALL 5: BOOKMARK ATELIER & NFC CARD PNG EXPORTER
  // =========================================================
  function initBookmarkAtelier() {
    const q0 = CATALOG.dailyQuotes[0];
    document.getElementById('bmQuoteInput').value = q0.quote;
    document.getElementById('bmSourceInput').value = `《${q0.article}》`;
    document.getElementById('bmDateInput').value = q0.date;
    document.getElementById('bmTagInput').value = q0.tag;

    document.getElementById('bmStylePicker').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.bmStyle = btn.dataset.style;
      document.querySelectorAll('#bmStylePicker .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
      renderBookmarkCanvas();
    });

    ['bmQuoteInput', 'bmSourceInput', 'bmDateInput', 'bmTagInput', 'bmSignInput'].forEach(id => {
      document.getElementById(id).addEventListener('input', renderBookmarkCanvas);
    });

    document.getElementById('bmRandomQuoteBtn').addEventListener('click', () => {
      const q = CATALOG.dailyQuotes[Math.floor(Math.random() * CATALOG.dailyQuotes.length)];
      document.getElementById('bmQuoteInput').value = q.quote;
      document.getElementById('bmSourceInput').value = `《${q.article}》`;
      document.getElementById('bmDateInput').value = q.date;
      document.getElementById('bmTagInput').value = q.tag;
      renderBookmarkCanvas();
    });

    document.getElementById('downloadBookmarkBtn').addEventListener('click', () => {
      downloadCanvasPng(document.getElementById('bookmarkCanvas'), `红卷书签_${Date.now()}.png`);
      showToast('高清书签 PNG 已开始下载');
    });

    renderBookmarkCanvas();
  }

  function goToBookmarkAtelier(preset) {
    if (preset) {
      document.getElementById('bmQuoteInput').value = preset.quote || '';
      document.getElementById('bmSourceInput').value = preset.source || '';
      document.getElementById('bmDateInput').value = preset.date || '';
      document.getElementById('bmTagInput').value = preset.tag || '实事求是';
    }
    switchHall('craft');
    renderBookmarkCanvas();
    showToast('已带入摘录金句至造物工坊');
  }

  function drawStar(ctx, cx, cy, outerR, innerR, color) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const angle = (Math.PI / 5) * i - Math.PI / 2;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  function wrapChineseLines(ctx, text, maxWidth) {
    const lines = [];
    String(text || '').split('\n').forEach(p => {
      let line = '';
      for (const ch of p) {
        if (ctx.measureText(line + ch).width > maxWidth && line.length > 0) {
          lines.push(line);
          line = ch;
        } else {
          line += ch;
        }
      }
      if (line) lines.push(line);
    });
    return lines;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function renderBookmarkCanvas() {
    const canvas = document.getElementById('bookmarkCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;

    const quote = document.getElementById('bmQuoteInput').value.trim() || '没有调查，没有发言权。';
    const source = document.getElementById('bmSourceInput').value.trim() || '《反对本本主义》';
    const date = document.getElementById('bmDateInput').value.trim() || '1930年5月';
    const tag = (document.getElementById('bmTagInput').value.trim() || '实事求是').slice(0, 4);
    const sign = document.getElementById('bmSignInput').value.trim() || '红卷 · NFC 红色数字文创';

    const themes = {
      crimson: {
        bg1: '#A51E1E', bg2: '#680E0E', frame: 'rgba(230, 195, 122, 0.55)',
        accent: '#E6C37A', text: '#FFF5E1', sub: 'rgba(255, 240, 210, 0.78)',
        sealBg: '#E6C37A', sealText: '#7D1414'
      },
      paper: {
        bg1: '#FBF7EE', bg2: '#EFE6D2', frame: 'rgba(158, 31, 31, 0.38)',
        accent: '#9E1F1F', text: '#221D1A', sub: '#6E6258',
        sealBg: '#9E1F1F', sealText: '#FFF8EB'
      },
      ink: {
        bg1: '#2A2320', bg2: '#1A1513', frame: 'rgba(218, 179, 106, 0.5)',
        accent: '#DFBD7B', text: '#F5ECDC', sub: 'rgba(230, 214, 186, 0.72)',
        sealBg: '#A31D1D', sealText: '#FFF8EB'
      }
    };
    const t = themes[state.bmStyle] || themes.crimson;

    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, t.bg1);
    grad.addColorStop(1, t.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = state.bmStyle === 'paper' ? 'rgba(120,90,60,0.035)' : 'rgba(255,240,210,0.025)';
    for (let y = 20; y < H; y += 26) {
      for (let x = 20; x < W; x += 26) ctx.fillRect(x, y, 2, 2);
    }

    ctx.strokeStyle = t.frame;
    ctx.lineWidth = 3;
    ctx.strokeRect(36, 36, W - 72, H - 72);
    ctx.lineWidth = 1;
    ctx.strokeRect(48, 48, W - 96, H - 96);

    ctx.strokeStyle = t.frame;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(W / 2, 136, 42, 0, Math.PI * 2); ctx.stroke();
    drawStar(ctx, W / 2, 136, 22, 9, t.accent);

    ctx.fillStyle = t.sub;
    ctx.font = '600 22px "Songti SC", "STSong", "SimSun", serif';
    ctx.textAlign = 'center';
    ctx.fillText('毛 泽 东 选 集 · 典 藏 书 签', W / 2, 224);

    ctx.strokeStyle = t.frame;
    ctx.beginPath(); ctx.moveTo(180, 254); ctx.lineTo(W - 180, 254); ctx.stroke();

    ctx.fillStyle = t.accent;
    ctx.font = '900 84px Georgia, serif';
    ctx.textAlign = 'left';
    ctx.fillText('“', 84, 368);

    const fontSize = quote.length > 56 ? 34 : quote.length > 32 ? 40 : 46;
    ctx.fillStyle = t.text;
    ctx.font = `700 ${fontSize}px "Songti SC", "STSong", "SimSun", serif`;
    const lines = wrapChineseLines(ctx, quote, W - 188);
    const lineHeight = fontSize * 1.65;
    let startY = Math.max(395, 580 - (lines.length * lineHeight) / 2);
    lines.slice(0, 8).forEach((ln, i) => ctx.fillText(ln, 96, startY + i * lineHeight));

    const srcY = Math.min(910, startY + Math.min(lines.length, 8) * lineHeight + 56);
    ctx.textAlign = 'right';
    ctx.fillStyle = t.accent;
    ctx.font = '700 28px "Songti SC", "STSong", "SimSun", serif';
    ctx.fillText(`出自 ${source}`, W - 92, srcY);

    ctx.fillStyle = t.sub;
    ctx.font = '500 21px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(date, W - 92, srcY + 38);

    const sealX = 96, sealY = H - 224, sealSize = 96;
    ctx.fillStyle = t.sealBg;
    roundRect(ctx, sealX, sealY, sealSize, sealSize, 10);
    ctx.fill();

    ctx.fillStyle = t.sealText;
    ctx.font = '900 32px "Songti SC", "STSong", "SimSun", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const c = tag.padEnd(4, ' ');
    ctx.fillText(c[0], sealX + sealSize * 0.3, sealY + sealSize * 0.31);
    ctx.fillText(c[1], sealX + sealSize * 0.7, sealY + sealSize * 0.31);
    ctx.fillText(c[2], sealX + sealSize * 0.3, sealY + sealSize * 0.71);
    ctx.fillText(c[3], sealX + sealSize * 0.7, sealY + sealSize * 0.71);
    ctx.textBaseline = 'alphabetic';

    ctx.textAlign = 'right';
    ctx.fillStyle = t.sub;
    ctx.font = '500 20px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(sign, W - 92, H - 166);
    ctx.font = '400 17px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText('手机轻触 NFC 红卷卡 · 一触即读一至四卷全文', W - 92, H - 134);
  }

  function downloadCanvasPng(canvas, filename) {
    const link = document.createElement('a');
    link.download = filename;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function exportNfcCardPng(side) {
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 808;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;

    if (side === 'front') {
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, '#AB2020');
      grad.addColorStop(0.55, '#861313');
      grad.addColorStop(1, '#5E0C0C');
      ctx.fillStyle = grad;
      roundRect(ctx, 0, 0, W, H, 42);
      ctx.fill();

      ctx.strokeStyle = 'rgba(230, 195, 122, 0.6)';
      ctx.lineWidth = 3;
      roundRect(ctx, 44, 44, W - 88, H - 88, 24);
      ctx.stroke();

      ctx.fillStyle = 'rgba(246, 224, 178, 0.9)';
      ctx.font = '600 28px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('红卷文创 · NFC 典藏纪念卡', 94, 120);
      ctx.textAlign = 'right';
      ctx.fillText('NFC · NTAG213', W - 94, 120);

      ctx.strokeStyle = 'rgba(230, 195, 122, 0.78)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(240, H / 2, 106, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([8, 8]);
      ctx.beginPath(); ctx.arc(240, H / 2, 126, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      drawStar(ctx, 240, H / 2, 66, 27, '#E6C37A');

      ctx.textAlign = 'left';
      ctx.fillStyle = '#FCEBC8';
      ctx.font = '900 96px "Songti SC", "STSong", "SimSun", serif';
      ctx.fillText('毛泽东选集', 420, 390);
      ctx.fillStyle = '#E6C37A';
      ctx.font = '600 34px "Songti SC", "STSong", "SimSun", serif';
      ctx.fillText('第一至四卷 · 随身数字钥匙', 426, 460);
      ctx.fillStyle = 'rgba(251, 241, 221, 0.78)';
      ctx.font = '500 26px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('实事求是 · 星星之火，可以燎原', 426, 520);

      ctx.fillStyle = 'rgba(246, 224, 178, 0.85)';
      ctx.font = '600 26px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('NO. 1949-001', 94, H - 92);
      ctx.textAlign = 'right';
      ctx.fillText('一触即读 · 159 篇完整典藏', W - 94, H - 92);

      downloadCanvasPng(canvas, '红卷NFC纪念卡_正面设计稿.png');
      showToast('NFC 纪念卡正面高清设计稿 PNG 已导出');
    } else {
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, '#FBF6EC');
      grad.addColorStop(1, '#EFE5D1');
      ctx.fillStyle = grad;
      roundRect(ctx, 0, 0, W, H, 42);
      ctx.fill();

      ctx.strokeStyle = 'rgba(158, 31, 31, 0.45)';
      ctx.lineWidth = 3;
      roundRect(ctx, 44, 44, W - 88, H - 88, 24);
      ctx.stroke();

      ctx.fillStyle = '#9E1F1F';
      ctx.font = '700 26px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('实体卡片背面设计 · NFC 感应指南', 96, 134);
      ctx.fillStyle = '#221D1A';
      ctx.font = '900 50px "Songti SC", "STSong", "SimSun", serif';
      ctx.fillText('手机轻触，开启今日一读', 96, 224);

      ctx.fillStyle = '#5B5149';
      ctx.font = '500 28px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('1. 开启手机 NFC 功能，顶部轻靠右侧感应环', 96, 326);
      ctx.fillText('2. 0.5 秒自动唤起今日一签与星火时空地图', 96, 392);
      ctx.fillText('3. 畅读《毛选》一至四卷 159 篇原著及详注', 96, 458);
      ctx.fillText('4. 任意划词摘录，一键生成中式装帧金句书签', 96, 524);

      ctx.fillStyle = '#887D73';
      ctx.font = '500 22px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('物理规格：85.6 × 54mm · 350g 触感艺术纸 · 局部烫哑金 · NTAG213', 96, H - 96);

      const cx = W - 265, cy = 360;
      ctx.strokeStyle = '#9E1F1F';
      ctx.lineWidth = 4;
      ctx.setLineDash([12, 10]);
      ctx.beginPath(); ctx.arc(cx, cy, 132, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(158, 31, 31, 0.06)';
      ctx.beginPath(); ctx.arc(cx, cy, 102, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(158, 31, 31, 0.5)';
      ctx.lineWidth = 2; ctx.stroke();

      ctx.fillStyle = '#9E1F1F';
      ctx.textAlign = 'center';
      ctx.font = '800 32px "Songti SC", "STSong", "SimSun", serif';
      ctx.fillText('NFC 感应区', cx, cy + 8);
      ctx.font = '500 20px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('手机顶部轻触此处', cx, cy + 48);

      ctx.strokeStyle = '#9E1F1F';
      ctx.lineWidth = 3;
      roundRect(ctx, cx - 54, 540, 108, 108, 10);
      ctx.stroke();
      ctx.font = '900 34px "Songti SC", "STSong", "SimSun", serif';
      ctx.fillText('红卷', cx, 588);
      ctx.fillText('印制', cx, 630);

      downloadCanvasPng(canvas, '红卷NFC纪念卡_背面设计稿.png');
      showToast('NFC 纪念卡背面高清设计稿 PNG 已导出');
    }
  }

  // =========================================================
  // 7. READING FOOTPRINT MODAL
  // =========================================================
  function initFootprint() {
    updateFootprintBadge();
    const modal = document.getElementById('footprintModal');
    document.getElementById('footprintBtn').addEventListener('click', openFootprintModal);
    document.getElementById('closeFootprintModalBtn').addEventListener('click', closeFootprintModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeFootprintModal(); });
  }

  function updateFootprintBadge() {
    document.getElementById('readCountBadge').textContent = state.readSet.size;
  }

  function openFootprintModal() {
    const body = document.getElementById('footprintBody');
    const ids = Array.from(state.readSet).sort((a, b) => a - b);

    if (ids.length === 0) {
      body.innerHTML = `<div class="empty-state" style="padding:36px 12px;">您还没有加盖「已阅」红卷印章。<br/>点开任意一篇《毛选》原文，读完后在篇末点击红印即可记录足迹。</div>`;
    } else {
      body.innerHTML = `
        <p style="margin:0 0 14px;font-size:14px;color:var(--ink-secondary);">
          累计精读已阅 <strong style="color:var(--crimson)">${ids.length}</strong> / ${CATALOG.articles.length} 篇
        </p>
        <div class="footprint-grid">
          ${ids.map(id => {
            const m = getArticleMeta(id);
            if (!m) return '';
            return `
              <div class="footprint-item" data-id="${m.id}">
                <div>
                  <strong>${escHtml(m.title)}</strong>
                  <small>${volLabel(m.vol)} · ${escHtml(m.date)}</small>
                </div>
                <span class="read-mark-text">已阅</span>
              </div>
            `;
          }).join('')}
        </div>
      `;
      body.querySelectorAll('.footprint-item').forEach(el => {
        el.addEventListener('click', () => {
          closeFootprintModal();
          openReader(Number(el.dataset.id));
        });
      });
    }
    document.getElementById('footprintModal').classList.remove('hidden');
  }

  function closeFootprintModal() {
    document.getElementById('footprintModal').classList.add('hidden');
  }

  function checkInitialHash() {
    const m = location.hash.match(/^#read-(\d+)$/);
    if (m && getArticleMeta(Number(m[1]))) {
      enterMuseum(true);
      openReader(Number(m[1]));
    }
  }

  function init() {
    initImpressionCover();
    initHallNavigation();
    initNfcStage();
    initHistoricalMap();
    initDilemmas();
    renderFeaturedGrid();
    initFeaturedEvents();
    initLibrary();
    initReader();
    initBookmarkAtelier();
    initFootprint();
    checkInitialHash();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
