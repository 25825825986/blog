(function () {
  /* 动态接口在本服务器上（主站是 GitHub Pages），统一前缀 */
  var API_BASE = (window.__BLOG_API_BASE__ || '').replace(/\/$/, '');
  var POS_KEY = 'music-dock-pos';
  /* Cover proxy: netease originals are low-res; route them through
     /meting/cover for LANCZOS resize + sharpen, cached server-side.
     Idempotent so an already-proxied src passes through unchanged.
     Falls back to the raw URL if the proxy ever fails. */
  function coverUrl(u) {
    if (!u) return '';
    if (u.indexOf('/meting/cover') !== -1 || u.indexOf('data:') === 0) return u;
    if (/^https?:\/\//.test(u) && /music\.126\.net\//.test(u)) {
      return API_BASE + '/meting/cover?url=' + encodeURIComponent(u);
    }
    return u;
  }
  function setCover(img, raw, onFallback) {
    if (!img || !raw) return;
    var proxied = coverUrl(raw);
    img.onerror = function () {
      img.onerror = null;
      if (proxied !== raw) {
        img.src = raw;
        if (typeof onFallback === 'function') onFallback(raw);
      }
    };
    if (img.getAttribute('src') !== proxied) img.src = proxied;
  }
  /* 播放进度记忆：记住「哪首歌 + 听到第几秒」，刷新或下次进站接着听。
     只存曲目标识、歌名、歌手和进度，不存播放地址——网易云的地址带时效签名，几十分钟就失效，
     下次进来必须重新向服务端要一份新的。 */
  var STATE_KEY = 'music-last-state';
  var STATE_TTL = 60 * 864e5;   /* 超过 60 天的记录直接丢弃 */
  var SAVE_GAP = 4000;          /* timeupdate 很密，最多每 4 秒落一次盘 */
  var RESUME_MIN = 5;           /* 少于 5 秒不值得续播，当从头开始 */
  /* ── 歌单 ────────────────────────────────────────────────────────────────
   * 支持多个歌单。默认按 uid 自动拉取该账号「自己创建」的公开歌单
   * （/meting/?type=playlists&uid=...），所以以后在网易云新建歌单，博客刷新
   * 就能看到，不用改代码。
   *
   * PLAYLISTS 是兜底：自动拉取失败时只用它。想完全手动维护就把 PLAYLIST_UID
   * 置空，然后在这份数组里一条一个歌单地写。
   * ---------------------------------------------------------------------- */
  var PLAYLIST_UID = '2096160621';
  var PLAYLISTS = [
    { id: '13102236224', name: '安静', cover: '', count: 0 }
  ];
  /* 首次访问默认停在哪个歌单。不指定的话会落到列表第一项（那是
     「我喜欢的音乐」），博客门面还是「安静」更合适。 */
  var DEFAULT_PL = '13102236224';
  /* 记住上次选的是哪个歌单（存 id，不存下标——歌单增减后下标会漂） */
  var PL_KEY = 'music-playlist';
  /* 旧版进度记忆没有歌单维度，迁移时归到这个歌单名下 */
  var LEGACY_PL = '13102236224';
  var plIndex = 0;
  var plGen = 0;
  /* 用 injahow 这个源：同一歌单在 i-meto 上有近半数播放地址返回 404（版权），
     这里 51 首全部可播。不同源的字段名不一致，loadPlaylist() 里做了归一化。 */
  /* 解析服务地址，按顺序尝试：
     1) /meting/ —— 自建解析服务，无第三方依赖；
     2) 备用 —— 自建服务挂了也不至于整个音乐页白屏。
     换源只改这个数组，渲染逻辑不用动。 */
  var METING_APIS = [
    API_BASE + '/meting/',
    'https://api.injahow.cn/meting/',
    'https://api.i-meto.com/meting/api'
  ];
  var MUSIC_PATHS = ['/music', '/music/index.html'];

  // 悬浮球用细线图标，音乐页和沉浸页沿用实心图标。
  function dockIcon(path) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
  }
  var DOCK_ICONS = {
    note: dockIcon('M9 17.5V6l11-2.5V15M9 17.5a3.3 2.7 0 1 1-6.6 0 3.3 2.7 0 1 1 6.6 0ZM20 15a3.3 2.7 0 1 1-6.6 0 3.3 2.7 0 1 1 6.6 0Z'),
    prev: dockIcon('M5.5 5.5v13M18.5 5.5 9 12l9.5 6.5Z'),
    next: dockIcon('M18.5 5.5v13M5.5 5.5 15 12l-9.5 6.5Z'),
    play: dockIcon('M7 4.5 19 12 7 19.5Z'),
    pause: dockIcon('M8 5.5v13M16 5.5v13')
  };
  var ICONS = {
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
    prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h2v12H6zm3.5 6L18 18V6z"/></svg>',
    next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>',
    seq: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h12M4 12h12M4 17h8M17 9l3 3-3 3"/></svg>',
    shuffle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>',
    least: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4L12 2Zm7 15 .7 1.8L21.5 19l-1.8.7L19 21.5l-.7-1.8-1.8-.7 1.8-.7L19 17Z"/></svg>',
    one: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 2l4 4-4 4V7H7a3 3 0 0 0-3 3v1H2v-1a5 5 0 0 1 5-5h10V2ZM7 22l-4-4 4-4v3h10a3 3 0 0 0 3-3v-1h2v1a5 5 0 0 1-5 5H7v3Zm5.4-13.4h1.9V15h-1.7v-4.2l-1.2.4-.4-1.3 1.4-.6Z"/></svg>'
  };
  var MODE_KEY = 'music-play-mode';
  var COUNT_KEY = 'music-play-counts';
  var FONT_KEY = 'music-font-style';
  var AMBIENT_KEY = 'music-ambient-on';
  var musicFont = 'kai';
  var musicAmbientOn = true;
  var mpAmbientEl = null, mpChromaA = null, mpChromaB = null, mpWaveCanvas = null, npWaveCanvas = null;
  var mpChromaUrl = '', mpChromaSlot = 0, mpChromaGen = 0, mpAccentRgb = '', mpAmbientRaf = 0;
  var waveRaf = 0;
  var waveAnim = { phase: 0, energy: 0.04, bass: 0, mid: 0 };
  var MODES = [
    { id: 'seq', label: '顺序播放', short: '顺序', icon: ICONS.seq },
    { id: 'shuffle', label: '随机播放', short: '随机', icon: ICONS.shuffle },
    { id: 'least', label: '少听优先', short: '少听', icon: ICONS.least },
    { id: 'one', label: '单曲循环', short: '单曲', icon: ICONS.one }
  ];

  var dock, coverBtn, coverImg, titleEl, artistEl, playBtn, barEl;
  var timelineEl, timelineFill, timelineDot, timeEl;
  var pageEl, rowsEl;
  var audio = null;
  var playlist = [];
  var durations = Object.create(null), durationRequest = null;
  var index = 0;
  var failCount = 0;
  var recovery = null, lastPosition = 0, wantPlay = false;
  var loading = false;
  var playlistsDiscovered = false;
  var pendingSeek = 0;   /* 下次 load 之后要跳到的秒数（续播用） */
  var currentKey = '';   /* 优先识别网易云曲目 ID，兼容没有 ID 的备用源 */
  var playMode = 'seq';         /* seq / shuffle / least / one，一个按钮循环切 */
  var playOrder = [];           /* 非顺序模式下的播放次序，存 playlist 下标 */
  var countedForLoad = false;   /* 暂停后继续也会触发 play，同一次 load 只记一次 */
  var lastSaveAt = 0;    /* 上次落盘时间，用来给 timeupdate 节流 */

  /* ---------------------------------------------------------- 进度记忆 */

  function trackLabel(item) {
    return (item.title || item.name || '') + '|' + (item.author || item.artist || '');
  }

  function trackKey(item) {
    return item.songId ? 'netease:' + item.songId : trackLabel(item);
  }

  /* ── 播放模式 ────────────────────────────────────────────────────
   * 顺序 / 随机 / 少听优先，一个按钮循环。少听优先按每首歌的累计播放
   * 次数升序排，没听过的最先；次数相同的组里随机打散。一轮听完重排，
   * 刚听过的自然沉到后面。次数按「歌名|歌手」记，跨歌单通用。
   * ─────────────────────────────────────────────────────────────── */
  function readCounts() {
    try {
      var m = JSON.parse(localStorage.getItem(COUNT_KEY) || '{}');
      return (m && typeof m === 'object') ? m : {};
    } catch (e) { return {}; }
  }

  function bumpCount(key) {
    if (!key) return;
    var m = readCounts();
    m[key] = (typeof m[key] === 'number' && m[key] > 0 ? m[key] : 0) + 1;
    var keys = Object.keys(m);
    if (keys.length > 400) {
      keys.sort(function (a, b) { return m[a] - m[b]; });
      for (var i = 0; i < keys.length - 400; i++) delete m[keys[i]];
    }
    try { localStorage.setItem(COUNT_KEY, JSON.stringify(m)); } catch (e) {}
  }

  function shuffled(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function rebuildOrder() {
    var arr = [];
    for (var i = 0; i < playlist.length; i++) arr.push(i);
    if (playMode === 'shuffle') {
      arr = shuffled(arr);
    } else if (playMode === 'least') {
      var counts = readCounts();
      var groups = {};
      arr.forEach(function (i) {
        var c = counts[trackLabel(playlist[i])] || 0;
        (groups[c] = groups[c] || []).push(i);
      });
      arr = [];
      Object.keys(groups).map(Number).sort(function (a, b) { return a - b; })
        .forEach(function (c) { arr = arr.concat(shuffled(groups[c])); });
    }
    playOrder = arr;
  }

  function modeInfo() {
    for (var i = 0; i < MODES.length; i++) if (MODES[i].id === playMode) return MODES[i];
    return MODES[0];
  }

  function syncModeButtons() {
    var info = modeInfo();
    var label = info.label + '，点击切换';
    var bs = [dock && dock.querySelector('[data-act="mode"]'),
              npEl && npEl.querySelector('[data-act="mode"]')];
    bs.forEach(function (b) {
      if (!b) return;
      b.innerHTML = info.icon + (b.classList.contains('np-btn--mode') ? '<span>' + info.short + '</span>' : '');
      b.setAttribute('title', label);
      b.setAttribute('aria-label', label);
      b.dataset.mode = playMode;
    });
    var stageMode = pageEl && pageEl.querySelector('.mp-mode-btn');
    if (stageMode) {
      stageMode.innerHTML = info.icon + '<span>' + info.label.replace('播放', '') + '</span>';
      stageMode.setAttribute('title', label);
      stageMode.setAttribute('aria-label', label);
      stageMode.dataset.mode = playMode;
    }
  }

  function setPlayMode(m, silent) {
    var ok = false;
    for (var i = 0; i < MODES.length; i++) if (MODES[i].id === m) ok = true;
    if (!ok) return;
    playMode = m;
    try { localStorage.setItem(MODE_KEY, m); } catch (e) {}
    rebuildOrder();
    syncModeButtons();
    if (npEl && npOpen) npSyncPlayIcon();
    if (!silent) {
      var info = modeInfo();
      toast('播放模式：' + info.label + (m === 'one' ? '，播完自动重播这首' : ''));
    }
  }

  function cyclePlayMode() {
    var i = 0;
    for (var k = 0; k < MODES.length; k++) if (MODES[k].id === playMode) i = k;
    setPlayMode(MODES[(i + 1) % MODES.length].id);
  }

  function stepByOrder(delta) {
    if (!playlist.length) return;
    if (playMode === 'seq' || playMode === 'one') { load(index + delta, true); return; }
    if (playOrder.length !== playlist.length) rebuildOrder();
    var pos = index >= 0 ? playOrder.indexOf(index) : -1;
    if (pos < 0) pos = delta > 0 ? -1 : 0;
    var target = pos + delta;
    if (target < 0 || target >= playOrder.length) {
      rebuildOrder();
      target = delta > 0 ? 0 : playOrder.length - 1;
    }
    load(playOrder[target], true);
  }

  /* 进度按歌单分开存：{ 歌单id: {key,index,time,...} }。
     一个歌单一条，切来切去各自都记得自己听到哪。 */
  function stateMap() {
    var raw = null;
    try {
      raw = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
    } catch (e) {
      return {};
    }
    if (!raw || typeof raw !== 'object') return {};
    /* 旧版是单条记录，没有歌单维度，迁到当时那个歌单名下 */
    if (typeof raw.time === 'number' && raw.key) {
      var m = {};
      m[LEGACY_PL] = raw;
      return m;
    }
    return raw;
  }

  function readState(id) {
    var v = stateMap()[id || currentPl().id];
    if (!v || typeof v !== 'object') return null;
    if (typeof v.time !== 'number' || !isFinite(v.time) || v.time < 0) return null;
    if (v.at && Date.now() - v.at > STATE_TTL) return null;
    return v;
  }

  function writeState(obj) {
    var m = stateMap();
    m[currentPl().id] = obj;
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(m));
    } catch (e) {
      /* 隐私模式 / 配额满：记忆失效，但不该影响播放本身 */
    }
  }

  function saveState(force) {
    /* index < 0：当前播放的曲目不属于这个列表（刚切走歌单），
       这时不能记，否则会把上一首的进度写到新歌单名下 */
    if (!audio || !audio.src || !playlist.length || index < 0) return;
    var now = Date.now();
    if (!force && now - lastSaveAt < SAVE_GAP) return;
    lastSaveAt = now;

    var item = playlist[index] || {};
    var dur = isFinite(audio.duration) ? audio.duration : 0;
    var t = pendingSeek || audio.currentTime || (audio.error ? lastPosition : 0);
    /* 已经听到结尾的别再记，否则下次一进来就「续播」到最后一秒 */
    if (dur && t > dur - 2) t = 0;

    writeState({
      key: trackKey(item),
      index: index,
      time: Math.round(t * 10) / 10,
      duration: Math.round(dur),
      title: item.title || '',
      author: item.author || '',
      at: now
    });
  }

  function findSavedIndex(v) {
    if (!v || !playlist.length) return -1;
    /* 旧记录只有歌名和歌手，重名时无法确认版本，放弃这次续播。 */
    if (v.key) {
      var found = -1;
      for (var i = 0; i < playlist.length; i++) {
        if (trackKey(playlist[i]) !== v.key && trackLabel(playlist[i]) !== v.key) continue;
        if (found >= 0) return -1;
        found = i;
      }
      return found;
    }

    /* 没有 key 的旧记录才退到下标 */
    if (typeof v.index === 'number' && v.index >= 0 && v.index < playlist.length) {
      return v.index;
    }
    return -1;
  }

  /* 歌单到手后调用：把「上次听到哪」写回界面，但不加载音频（不产生请求） */
  function applySavedState() {
    var v = readState();
    if (!v || !playlist.length) return;
    var i = findSavedIndex(v);
    if (i < 0) return;

    index = i;
    pendingSeek = v.time >= RESUME_MIN ? v.time : 0;

    var item = playlist[index];
    currentKey = trackKey(item);
    if (!item.duration && v.duration > 0) item.duration = v.duration;
    updateHero();
    updateProgress();
    titleEl.textContent = item.title || '未知曲目';
    if (item.pic) {
      setCover(coverImg, item.pic);
      coverBtn.classList.add('has-cover');
    }
    if (pendingSeek > 0) {
      artistEl.textContent = '上次听到 ' + fmtTime(pendingSeek) + ' · 点播放继续';
      /* 未播放时把进度条也停在上次的位置，比空着一条线更直观 */
      var dur = (typeof v.duration === 'number' && v.duration > 0) ? v.duration : 0;
      if (dur) {
        var pct = Math.min(100, (pendingSeek / dur) * 100);
        if (barEl) barEl.style.transform = 'scaleX(' + pct / 100 + ')';
        if (timelineFill) timelineFill.style.width = pct + '%';
        if (timelineDot) timelineDot.style.left = pct + '%';
        if (timeEl) timeEl.textContent = fmtTime(pendingSeek) + ' / ' + fmtTime(dur);
      }
    } else {
      artistEl.textContent = item.author || '点播放继续';
    }
    highlightRow();
    syncPlayAllLabel();
  }

  /* 首次播放（audio 还没有 src）时走这里：有进度就接着听 */
  function resume() {
    if (!playlist.length) {
      artistEl.textContent = '正在载入歌单…';
      ensurePlaylist();
      return;
    }
    load(index, true, pendingSeek);
  }

  /* 音乐页「播放全部」按钮：有待续播进度时改成「继续播放」 */
  function syncPlayAllLabel() {
    if (!pageEl) return;
    var btn = pageEl.querySelector('[data-act="playall"]');
    if (!btn) return;
    var span = btn.querySelector('span');
    if (!span) return;
    var canResume = pendingSeek > 0 && audio && !audio.src;
    span.textContent = canResume ? '继续播放 ' + fmtTime(pendingSeek) : '播放全部';
  }

  /* ---------------------------------------------------------- 多歌单 */

  function currentPl() {
    return PLAYLISTS[plIndex] || PLAYLISTS[0] || { id: '', name: '歌单', cover: '', count: 0 };
  }

  function readSavedPl() {
    try { return localStorage.getItem(PL_KEY) || ''; } catch (e) { return ''; }
  }

  function applySavedPl() {
    var id = readSavedPl() || DEFAULT_PL;
    for (var i = 0; i < PLAYLISTS.length; i++) {
      if (PLAYLISTS[i].id === id) { plIndex = i; return; }
    }
  }

  /* 拉账号下的公开歌单列表。失败就保持兜底列表不动，不影响播放。 */
  function discoverPlaylists() {
    if (!PLAYLIST_UID) return Promise.resolve(null);
    var url = METING_APIS[0] + '?server=netease&type=playlists&uid=' + PLAYLIST_UID;
    return fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (list) {
        if (!Array.isArray(list) || !list.length) throw new Error('返回空列表');
        return list.map(function (p) {
          return {
            id: String(p.id),
            name: p.name || '未命名歌单',
            cover: p.cover || '',
            count: p.count || 0
          };
        });
      })
      .catch(function (err) {
        console.warn('[music] 歌单列表拉取失败，用内置列表', err);
        return null;
      });
  }

  /* 切换歌单：只换列表，不动播放器。
     正在听的那首继续放着，只有点列表里的具体曲目才会切歌。 */
  function switchPlaylist(i) {
    if (i === plIndex || !PLAYLISTS[i]) return;

    /* 先把旧歌单听到哪记下来，再清空——顺序反了会存成空记录 */
    saveState(true);
    cancelRecovery();

    var hasTrack = !!(audio && audio.src);
    /* 记住当前这首是谁：切回它所在的歌单时，把高亮落回它身上 */
    var curKey = hasTrack ? currentKey : '';

    plIndex = i;
    try { localStorage.setItem(PL_KEY, PLAYLISTS[i].id); } catch (e) {}

    playlist = [];
    /* -1：当前曲目不在这个列表里，避免 next/prev 按下标取到别的歌 */
    index = hasTrack ? -1 : 0;
    if (!hasTrack) {
      currentKey = '';
      pendingSeek = 0;
      titleEl.textContent = '未在播放';
      artistEl.textContent = '正在载入歌单…';
      coverBtn.classList.remove('has-cover');
      updateProgress();
      syncPlayAllLabel();
    }
    failCount = 0;
    loading = true;   /* 先置位，空列表才不会闪一下「加载失败」 */

    updateHero();
    renderTabs();
    renderRows();

    loadPlaylist(hasTrack).then(function (list) {
      if (!list || !list.length) return;
      if (hasTrack) {
        if (curKey) {
          for (var k = 0; k < playlist.length; k++) {
            if (trackKey(playlist[k]) === curKey) { index = k; highlightRow(); break; }
          }
        }
      }
    });
  }

  function bootstrap() {
    if (loading || playlist.length) return;
    loading = true;   /* 音乐页展开时等歌单发现完成，避免先请求一遍默认歌单 */
    artistEl.textContent = '正在载入歌单…';
    discoverPlaylists().then(function (list) {
      if (list && list.length) PLAYLISTS = list;
      applySavedPl();
      playlistsDiscovered = true;
      updateHero();
      renderTabs();
      loadPlaylist();
    });
  }

  /* 普通页面只显示音乐入口，首次使用或进入音乐页时再请求歌单。 */
  function ensurePlaylist() {
    if (loading || playlist.length) return;
    if (!playlistsDiscovered) bootstrap();
    else loadPlaylist();
  }

  /* 有续播记录的访客仍可自动恢复封面和进度，但不与首屏争资源。 */
  function restorePlaylistAfterLoad() {
    var restore = function () {
      if ('requestIdleCallback' in window) window.requestIdleCallback(ensurePlaylist, { timeout: 3000 });
      else setTimeout(ensurePlaylist, 1000);
    };
    if (document.readyState === 'complete') restore();
    else window.addEventListener('load', restore, { once: true });
  }

  function isMusicPage() {
    var p = location.pathname.replace(/\/+$/, '');
    return MUSIC_PATHS.indexOf(p) !== -1;
  }

  var toastEl = null, toastTimer = 0;
  function toast(text) {
    if (!text) return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'music-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('is-on'); }, 1900);
  }

  function build() {
    dock = document.createElement('div');
    dock.id = 'music-dock';
    dock.className = 'music-dock';
    dock.innerHTML = [
      '<button class="music-dock__cover" type="button" aria-label="音乐播放器" aria-expanded="false">',
      '<img alt="" draggable="false">',
      '<span class="music-dock__icon">' + DOCK_ICONS.note + '</span>',
      '</button>',
      '<div class="music-dock__body">',
      '<div class="music-dock__meta">',
      '<span class="music-dock__title">未在播放</span>',
      '<span class="music-dock__artist">点开球载入歌单</span>',
      '</div>',
      '<div class="music-dock__actions">',
      '<button class="music-dock__btn music-dock__btn--mode" type="button" data-act="mode" data-mode="seq" aria-label="顺序播放，点击切换" title="顺序播放，点击切换">' + ICONS.seq + '</button>',
      '<button class="music-dock__btn" type="button" data-act="prev" aria-label="上一首">' + DOCK_ICONS.prev + '</button>',
      '<button class="music-dock__btn music-dock__btn--play" type="button" data-act="play" aria-label="播放">' + DOCK_ICONS.play + '</button>',
      '<button class="music-dock__btn" type="button" data-act="next" aria-label="下一首">' + DOCK_ICONS.next + '</button>',
      '</div>',
      '<div class="music-dock__timeline" role="slider" tabindex="0" aria-label="播放进度">',
      '<span class="music-dock__timeline-track"></span>',
      '<span class="music-dock__timeline-fill"></span>',
      '<span class="music-dock__timeline-dot"></span>',
      '</div>',
      '<span class="music-dock__time">0:00 / 0:00</span>',
      '</div>',
      '<div class="music-dock__progress"><span></span></div>'
    ].join('');
    document.body.appendChild(dock);

    coverBtn = dock.querySelector('.music-dock__cover');
    coverImg = coverBtn.querySelector('img');
    titleEl = dock.querySelector('.music-dock__title');
    artistEl = dock.querySelector('.music-dock__artist');
    playBtn = dock.querySelector('[data-act="play"]');
    barEl = dock.querySelector('.music-dock__progress span');
    timelineEl = dock.querySelector('.music-dock__timeline');
    timelineFill = dock.querySelector('.music-dock__timeline-fill');
    timelineDot = dock.querySelector('.music-dock__timeline-dot');
    timeEl = dock.querySelector('.music-dock__time');
  }

  function setDockPosition(x, y) {
    dock.style.setProperty('--dock-x', x + 'px');
    dock.style.setProperty('--dock-y', y + 'px');
  }

  function restorePos() {
    var saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null');
    } catch (e) {}
    if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') {
      setDockPosition(saved.x, saved.y);
    }
  }

  function toggleOpen(force) {
    var open = typeof force === 'boolean' ? force : !dock.classList.contains('open');
    dock.classList.toggle('open', open);
    coverBtn.setAttribute('aria-expanded', String(open));
    // 首次加载失败（网络抖动 / API 超时）时，展开面板顺手重试一次
    if (open) ensurePlaylist();
  }

  function cancelRecovery() {
    if (!recovery) return;
    clearTimeout(recovery.timer);
    recovery = null;
    syncPlaybackButton();
  }

  function syncPlaybackButton() {
    var active = !audio.paused || !!recovery;
    playBtn.innerHTML = active ? DOCK_ICONS.pause : DOCK_ICONS.play;
    playBtn.classList.toggle('is-pause', active);
    playBtn.setAttribute('aria-label', active ? '暂停' : '播放');
    syncStagePlayButton(active);
    if (npOpen) npSyncPlayIcon();
  }

  function pauseCurrent() {
    wantPlay = false;
    cancelRecovery();
    audio.pause();
  }

  function playCurrent() {
    cancelRecovery();
    wantPlay = true;
    if (audio.error) {
      pendingSeek = pendingSeek || audio.currentTime || lastPosition;
      audio.load();
    }
    if (lyric.failed) loadLyric(lyric.key);
    audio.play().catch(function (err) { console.warn('[music] 播放失败', err); });
  }

  function load(i, autoplay, resumeAt, retry) {
    if (!playlist.length) return;
    cancelRecovery();
    wantPlay = autoplay;
    index = ((i % playlist.length) + playlist.length) % playlist.length;
    var item = playlist[index];
    currentKey = trackKey(item);
    if (!retry) countedForLoad = false;
    npPlayingItem = item; npPlayingListName = currentPl().name || "";
    /* 续播和同曲重试带 resumeAt；点歌、上一首、下一首一律从头放 */
    pendingSeek = (typeof resumeAt === 'number' && resumeAt > 0) ? resumeAt : 0;
    lastPosition = pendingSeek;
    audio.src = item.url;
    titleEl.textContent = item.title || '未知曲目';
    artistEl.textContent = item.author || '';
    loadLyric(item.songId);
    if (item.pic) {
      setCover(coverImg, item.pic);
      coverBtn.classList.add('has-cover');
      setAmbientBg(item.pic);
    } else {
      coverBtn.classList.remove('has-cover');
    }
    updateHero();
    highlightRow();
    updateProgress();
    syncPlayAllLabel();
    if (npOpen) npSync();
    if (autoplay) playCurrent();
  }

  function next() { stepByOrder(1); }
  function prev() { stepByOrder(-1); }

  function togglePlay() {
    /* 已经在放歌时，播放键只管暂停/继续，跟列表是否为空无关
       （切歌单的瞬间列表会短暂为空，但当前这首还在放） */
    if (audio && audio.src) {
      if (audio.paused && !recovery) playCurrent();
      else pauseCurrent();
      return;
    }
    if (!playlist.length) {
      artistEl.textContent = loading ? '正在载入歌单…' : '正在重试载入…';
      ensurePlaylist();
      return;
    }
    /* 有上次进度就接着听，否则从第一首开始 */
    resume();
  }

  function initAudio() {
    audio = new Audio();
    audio.preload = 'none';
    /* 频谱要读音频样本，必须走 CORS。网易云 CDN 回
       Access-Control-Allow-Origin: *，万一哪个源不回，播放会直接失败——
       error 处理里有降级，去掉 crossOrigin 重试一次。 */
    audio.crossOrigin = 'anonymous';
    /* 调试钩子，也给看板娘用：她能通过它播放、暂停、切歌、控制字幕。
       control 只暴露几个无副作用的动作，不开放任意函数。 */
    window.__mp = {
      audio: audio,
      control: function (what, arg) {
        if (what === 'lyric') {
          lyricManual = (arg === null || arg === undefined) ? null : !!arg;
          syncLyricVisible();
          return true;
        }
        if (what === 'pause') {
          pauseCurrent();
          return true;
        }
        if (what === 'play') {
          if (audio.src) {
            playCurrent();
            return true;
          }
          if (!playlist.length) {
            ensurePlaylist();
            return false;
          }
          resume();
          return true;
        }
        if (!playlist.length) return false;
        if (what === 'next') { next(); return true; }
        if (what === 'prev') { prev(); return true; }
        return false;
      }
    };
    var savedMode = 'seq';
    try { savedMode = localStorage.getItem(MODE_KEY) || 'seq'; } catch (e) {}
    setPlayMode(savedMode, true);

    audio.addEventListener('playing', function () { failCount = 0; });
    audio.addEventListener('play', function () {
      if (!countedForLoad && npPlayingItem) { bumpCount(trackLabel(npPlayingItem)); countedForLoad = true; }
      dock.classList.add('playing');
      document.body.classList.add('mp-is-playing');
      if (!corsDropped && initSpectrum()) npWakeAudio();
      syncLyricVisible();
      syncPlaybackButton();
      highlightRow();
      if (npOpen) resumeLyricFollow();
      syncProgressLoop();
      syncNpLoops();
      syncWaveLoop();
    });

    audio.addEventListener('pause', function () {
      dock.classList.remove('playing');
      document.body.classList.remove('mp-is-playing');
      syncLyricVisible();
      syncPlaybackButton();
      highlightRow();
      saveState(true);
      syncProgressLoop();
      syncNpLoops();
      syncWaveLoop();
    });

    audio.addEventListener('timeupdate', function () {
      if (!audio.error && !pendingSeek && audio.readyState >= 1) lastPosition = audio.currentTime;
      updateProgress();
      /* 歌词不挂在这里。timeupdate 只有 4Hz，最多滞后 250ms，
         快歌里字幕会明显慢半拍。改成 rAF 驱动，见 progressLoop。 */
      saveState(false);
    });

    audio.addEventListener('loadedmetadata', function () {
      /* 续播：必须等元数据到位再 seek，太早设置会被浏览器丢掉 */
      if (pendingSeek > 0) {
        var t = pendingSeek;
        pendingSeek = 0;
        try {
          var dur = isFinite(audio.duration) ? audio.duration : 0;
          audio.currentTime = dur ? Math.min(t, Math.max(0, dur - 1)) : t;
        } catch (err) {}
      }
      updateProgress();
      syncPlayAllLabel();
    });

    audio.addEventListener('durationchange', function () {
      if (npPlayingItem && isFinite(audio.duration) && audio.duration > 0) {
        npPlayingItem.duration = audio.duration;
        if (npPlayingItem.songId) durations[npPlayingItem.songId] = audio.duration;
        if (index >= 0 && playlist[index] && trackKey(playlist[index]) === currentKey) {
          playlist[index].duration = audio.duration;
          var cell = rowsEl && rowsEl.querySelector('[data-i="' + index + '"] .mp-duration');
          if (cell) cell.textContent = durationText(playlist[index]);
        }
      }
      updateProgress();
    });

    /* 拖动进度条、暂停、关页面，都立刻记一次，别等下一个 4 秒 */
    audio.addEventListener('seeked', function () {
      updateProgress();
      saveState(true);
      syncLyric(audio.currentTime, true);
      if (npOpen) resumeLyricFollow();
    });

    audio.addEventListener('ended', function () {
      if (playMode === 'one') {
        try { audio.currentTime = 0; } catch (e) {}
        audio.play().catch(function () {});
        return;
      }
      next();
    });

    audio.addEventListener('error', function () {
      if (!wantPlay || recovery || !audio.error) return;
      var position = pendingSeek || audio.currentTime || lastPosition;
      /* 带了 crossOrigin 但源没回 CORS 头，浏览器会当成加载失败（code 4）。
         仅在尚未绑定 Web Audio MediaElementSource 时去掉再试——绑定后再去
         crossOrigin 会触发规范静音，反而变成“正在放但没声音”。只试一次。 */
      if (!actx && audio.crossOrigin && !corsDropped && audio.error &&
          audio.error.code === 4) {
        corsDropped = true;
        var retry = audio.src;
        pendingSeek = position;
        audio.crossOrigin = null;
        audio.src = retry;
        audio.play().catch(function () {});
        return;
      }
      /* 网易云的播放地址带时效签名（约 20 分钟），而且整个歌单是同一时刻
         生成的。歌单在前端一直复用，听久了后面的歌就集体过期，CDN 回 403，
         浏览器报 error code 4——表现就是「每次循环都跳过同样的几首」。
         只更新当前队列中能唯一匹配的地址，保持队列顺序和播放位置。 */
      if (!playlist[index] || trackKey(playlist[index]) !== currentKey) return;
      var job = recovery = { timer: 0 };
      var failedSrc = playlist[index].url;
      audio.pause();
      syncPlaybackButton();
      if (++failCount > 5) {
        failCount = 0;
        pauseCurrent();
        toast('连续多次播放失败，已暂停');
        return;
      }
      fetchPlaylistFrom(0, currentPl().id).then(function (list) {
        if (job !== recovery) return;
        var urls = new Map();
        list.forEach(function (item) {
          if (!item || !item.url) return;
          var key = trackKey(item);
          urls.set(key, urls.has(key) ? '' : item.url);
        });
        playlist.forEach(function (item) { item.url = urls.get(trackKey(item)) || item.url; });
        if (playlist[index].url === failedSrc) throw new Error('无新鲜地址');
        load(index, true, position, true);
      }).catch(function () {
        if (job !== recovery) return;
        job.timer = setTimeout(function () { if (job === recovery) next(); }, 320);
      });
    });
  }

  /* 依次尝试各个源，第一个成功就返回；全部失败才抛错。
     限流(429) / 5xx 视为「自建源暂时忙」，必须同源退避重试——绝不能切到匿名
     公共源：那边的会员曲目会静默变成 30 秒试听，比暂时没歌更难受。 */
  function fetchPlaylistFrom(i, id, attempt) {
    var base = METING_APIS[i];
    var url = base + '?server=netease&type=playlist&id=' + id + '&r=' + Math.random();
    var tries = attempt || 0;
    return fetch(url)
      .then(function (r) {
        if (r.status === 429 || r.status >= 500) {
          var busy = new Error('HTTP ' + r.status);
          busy.busy = true;
          throw busy;
        }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (list) {
        if (!Array.isArray(list) || !list.length) throw new Error('返回空歌单');
        return list;
      })
      .catch(function (err) {
        if (err && err.busy && i === 0) {
          if (tries < 3) {
            var wait = 800 * Math.pow(2, tries);
            console.warn('[music] 自建源限流，' + wait + 'ms 后重试（第 ' + (tries + 1) + ' 次）');
            return new Promise(function (res) { setTimeout(res, wait); })
              .then(function () { return fetchPlaylistFrom(i, id, tries + 1); });
          }
          console.warn('[music] 自建源持续限流，本次不加载，保留现有列表');
          throw err;
        }
        if (i + 1 < METING_APIS.length) {
          console.warn('[music] 源不可用，换下一个：' + base, err);
          return fetchPlaylistFrom(i + 1, id, 0);
        }
        throw err;
      });
  }

  /* silent：只换列表，不碰播放器上的曲名/封面/进度 */
  function loadPlaylist(silent) {
    /* 每次请求带一个代号：连着点两个歌单时，先发的那批数据回来直接丢弃，
       否则会出现「已经切到 B，列表却显示 A」的错乱。 */
    var my = ++plGen;
    var pl = currentPl();
    loading = true;
    if (!playlist.length && !silent) artistEl.textContent = '正在载入「' + pl.name + '」…';
    return fetchPlaylistFrom(0, pl.id)
      .then(function (list) {
        if (my !== plGen) return null;
        loading = false;
        /* i-meto 返回 title/author，injahow 返回 name/artist；
           统一成一套字段，以后换源不用再动渲染逻辑。 */
        playlist = list.filter(function (x) { return x && x.url; }).map(function (x) {
          return {
            title: x.title || x.name || '未知曲目',
            author: x.author || x.artist || '',
            url: x.url,
            pic: x.pic || '',
            songId: x.songId || x.id || '',
            duration: songDuration(x),
            cadence: waveProfile(x),
            lrc: x.lrc || ''
          };
        });
        /* 标签上的数字以实际能播的为准：接口给的 trackCount 里可能包含
           无播放地址（下架/无版权）的曲目，会出现「写 21 首、列表 20 行」。 */
        if (PLAYLISTS[plIndex]) PLAYLISTS[plIndex].count = playlist.length;
        if (!silent) {
          artistEl.textContent = playlist.length
            ? pl.name + ' · ' + playlist.length + ' 首'
            : '歌单为空';
        }
        rebuildOrder();
        if (!audio.src) index = 0;
        updateHero();
        updateProgress();
        renderRows();
        renderTabs();
        if (!silent) applySavedState();
        if (npOpen) npSync();
        return playlist;
      })
      .catch(function (err) {
        if (my !== plGen) return null;
        loading = false;
        console.warn('[music] 歌单加载失败', err);
        if (!playlist.length && !silent) artistEl.textContent = '歌单加载失败，点球重试';
        updateHero();
        renderRows();
        return null;
      });
  }

  /* ---------------------------------------------------------- 歌单页 */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  // 接口以秒或毫秒返回时长。没有时长时使用静态索引，不为每一行预加载音频。
  function songDuration(item) {
    var raw = item.duration;
    if (typeof raw === 'string' && /^\d+:\d{2}$/.test(raw)) {
      var parts = raw.split(':');
      return Number(parts[0]) * 60 + Number(parts[1]);
    }
    var ms = Number(item.dt || item.durationMs || item.duration_ms);
    var seconds = ms > 0 ? ms / 1000 : (raw >= 10000 ? raw / 1000 : Number(raw));
    return isFinite(seconds) && seconds > 0 ? seconds : 0;
  }

  function durationOf(item) {
    return item ? item.duration || durations[item.songId] || 0 : 0;
  }

  function durationText(item) {
    var sec = durationOf(item);
    return sec ? pad2(Math.floor(sec / 60)) + ':' + pad2(Math.floor(sec % 60)) : '--:--';
  }

  function fillDurations() {
    if (durationRequest || !playlist.some(function (it) { return it.songId && !durationOf(it); })) return;
    durationRequest = fetch('/js/music-durations.json').then(function (res) {
      if (!res.ok) throw Error('HTTP ' + res.status);
      return res.json();
    }).then(function (data) {
      Object.keys(data).forEach(function (id) {
        if (!durations[id] && Number.isFinite(data[id]) && data[id] > 0) durations[id] = data[id];
      });
      // 请求期间可能已经换了歌单，按当前列表和 songId 取值。
      if (!rowsEl) return;
      rowsEl.querySelectorAll('.mp-duration').forEach(function (cell, i) {
        cell.textContent = durationText(playlist[i]);
      });
      updateProgress();
    }).catch(function () { durationRequest = null; });
  }

  // 标签描述实际采用的波形，缺少节奏数据时按歌曲分配稳定的视觉预设。
  var WAVE_PROFILES = [
    { label: '沉静 · 长韵', speed: 0.62, amp: 0.72, freqScale: 0.80 },
    { label: '舒缓 · 轻波', speed: 0.78, amp: 0.85, freqScale: 0.92 },
    { label: '律动 · 脉搏', speed: 1.22, amp: 1.16, freqScale: 1.10 },
    { label: '明快 · 跃动', speed: 1.38, amp: 1.28, freqScale: 1.18 }
  ];
  function waveProfile(item) {
    var label = typeof item.cadence === 'string' ? item.cadence : item.cadence && item.cadence.label;
    var profile = WAVE_PROFILES.find(function (p) { return p.label === label; });
    if (profile) return profile;
    var bpm = Number(item.bpm);
    if (bpm > 0) return WAVE_PROFILES[bpm < 70 ? 0 : bpm < 100 ? 1 : bpm < 130 ? 2 : 3];
    var key = String(item.songId || item.id || item.title || item.name || '');
    var seed = 0;
    for (var i = 0; i < key.length; i++) seed = (seed * 31 + key.charCodeAt(i)) >>> 0;
    return WAVE_PROFILES[seed % WAVE_PROFILES.length];
  }

  function stageItem() {
    return audio && audio.src && npPlayingItem ? npPlayingItem : playlist[index];
  }

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) return '0:00';
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  /* 歌词共用一条时间轴。阅读时在页边显示当前句，音乐页改用唱片下方的预览。 */
  var lyric = { key: '', lines: [], trans: [], pure: false, ready: false, verbatim: false };
  var lyricIdx = -2, lyricEl, lyricText, lyricHint;
  var lyricWordCache = null, lyricRenderedKey = '', lyricRenderedEl = null;
  var reduceLyrics = window.matchMedia('(prefers-reduced-motion: reduce)');
  var sideLyrics = window.matchMedia('(min-width: 1340px) and (min-height: 540px)');
  var lyricManual = null;   /* 看板娘手动显隐字幕时记录，避免被 play/pause/pjax 覆盖 */

  var LRC_SRC = '\\[(\\d{1,2}):(\\d{2})(?:[.:](\\d{1,3}))?\\]';
  var YRC_LINE_RE = /^\[(\d+),(\d+)\](.*)$/;
  var YRC_WORD_RE = /\((\d+),(\d+),\d+\)([\s\S]*?)(?=\(\d+,\d+,\d+\)|$)/g;
  var CJK_MULTI_RE = /^[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]{2,}$/;
  var TOKEN_RE = /[A-Za-z0-9'’-]+ ?|[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]|./g;
  var PAUSE_CHAR_RE = /^[，,、；;：:。！？!?…—·]$/;
  var CREDIT_RE = /^([\u4e00-\u9fa5A-Za-z]{1,8})\s*[:：]\s*(.+)$/;
  var PURE_RE = /纯音乐|請欣賞|请欣赏/;
  var SYMBOL_RE = /^[\s♪♫·•—….-]+$/;

  /* 解析网易云原生 YRC 逐字歌词：[行起点ms,行时长ms](字起点ms,字时长ms,0)字 */
  function parseYrc(text) {
    var out = [];
    if (!text) return out;
    var rows = String(text).split(/\r?\n/);
    for (var i = 0; i < rows.length; i++) {
      var raw = rows[i];
      if (!raw || raw.charAt(0) === '{') continue;
      var lm = YRC_LINE_RE.exec(raw);
      if (!lm) continue;
      var lineT = Number(lm[1]) / 1000;
      var lineDur = Number(lm[2]) / 1000;
      var body = lm[3];
      var words = [];
      YRC_WORD_RE.lastIndex = 0;
      var wm;
      while ((wm = YRC_WORD_RE.exec(body)) !== null) {
        var wt = Number(wm[1]) / 1000;
        var wd = Math.max(0.04, Number(wm[2]) / 1000);
        var wtxt = wm[3];
        if (!wtxt) continue;
        if (CJK_MULTI_RE.test(wtxt)) {
          var sub = wtxt.length, sd = wd / sub;
          for (var c = 0; c < sub; c++) {
            words.push({ text: wtxt.charAt(c), t: wt + sd * c, d: Math.max(0.04, sd) });
          }
        } else {
          words.push({ text: wtxt, t: wt, d: wd });
        }
      }
      if (!words.length) continue;
      while (words.length && !words[0].text.trim()) words.shift();
      while (words.length && !words[words.length - 1].text.trim()) words.pop();
      if (!words.length) continue;
      words[0].text = words[0].text.replace(/^\s+/, '');
      words[words.length - 1].text = words[words.length - 1].text.replace(/\s+$/, '');
      var full = '';
      for (var k = 0; k < words.length; k++) full += words[k].text;
      full = full.trim();
      if (!full || SYMBOL_RE.test(full)) continue;
      var lastW = words[words.length - 1];
      out.push({
        t: lineT,
        end: Math.max(lineT + lineDur, lastW.t + lastW.d),
        text: full,
        words: words
      });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    return out;
  }

  /* 无 YRC 时把整句 LRC 按字符/英文词/停顿权重估算成统一逐字时间轴 */
  function ensureWords(lines) {
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.words && line.words.length) continue;
      var raw = line.text || '';
      var toks = raw.match(TOKEN_RE) || (raw ? [raw] : []);
      if (!toks.length) { line.words = []; line.end = line.t; continue; }
      var weights = [], totalW = 0;
      for (var j = 0; j < toks.length; j++) {
        var tk = toks[j];
        var w = 1;
        if (/^\s+$/.test(tk)) w = 0.2;
        else if (PAUSE_CHAR_RE.test(tk)) w = 0.45;
        else if (/^[A-Za-z0-9'’-]+ ?$/.test(tk)) w = Math.max(0.65, tk.trim().length * 0.36);
        weights.push(w);
        totalW += w;
      }
      var next = lines[i + 1];
      var rawGap = next ? Math.max(0.35, next.t - line.t) : 4.2;
      var maxNatural = Math.max(2.0, totalW * 0.52 + 0.9);
      var span = next ? Math.min(Math.max(0.35, rawGap * 0.92), maxNatural) : Math.min(5.0, maxNatural);
      var words = [], cur = line.t;
      for (var k = 0; k < toks.length; k++) {
        var d = Math.max(0.04, span * (weights[k] / totalW));
        words.push({ text: toks[k], t: cur, d: d });
        cur += d;
      }
      line.words = words;
      line.end = line.t + span;
    }
    return lines;
  }

  /* 将当前活跃句拆成带极光色阶位的字/词节点，并缓存状态避免逐帧重复写 DOM */
  function mountWords(container, words) {
    var frag = document.createDocumentFragment();
    var nodes = new Array(words.length);
    var n = words.length;
    for (var i = 0; i < n; i++) {
      var sp = document.createElement('span');
      sp.className = 'mp-w';
      sp.textContent = words[i].text;
      var u = n > 1 ? i / (n - 1) : 0;
      if (u <= 0.5) {
        sp.style.setProperty('--w1', Math.round(u * 200) + '%');
        sp.style.setProperty('--w2', '0%');
      } else {
        sp.style.setProperty('--w1', '100%');
        sp.style.setProperty('--w2', Math.round((u - 0.5) * 200) + '%');
      }
      frag.appendChild(sp);
      nodes[i] = sp;
    }
    container.textContent = '';
    container.appendChild(frag);
    return {
      nodes: nodes,
      states: new Int8Array(n),
      pcts: new Array(n)
    };
  }

  function updateWords(cache, words, t) {
    if (!cache || !words || !words.length) return;
    var nodes = cache.nodes, states = cache.states, pcts = cache.pcts;
    for (var i = 0; i < words.length; i++) {
      var w = words[i], node = nodes[i];
      var end = w.t + w.d;
      if (t >= end) {
        if (states[i] !== 2) {
          states[i] = 2;
          pcts[i] = '';
          node.classList.add('is-done');
          node.classList.remove('is-now');
          node.style.removeProperty('--p');
        }
      } else if (t <= w.t) {
        if (states[i] !== 0) {
          states[i] = 0;
          pcts[i] = '';
          node.classList.remove('is-done', 'is-now');
          node.style.removeProperty('--p');
        }
      } else {
        var frac = (t - w.t) / w.d;
        var pct = (frac * 116 - 8).toFixed(1) + '%';
        if (states[i] !== 1) {
          states[i] = 1;
          node.classList.remove('is-done');
          node.classList.add('is-now');
        }
        if (pcts[i] !== pct) {
          pcts[i] = pct;
          node.style.setProperty('--p', pct);
        }
      }
    }
  }

  /* [01:23.45] 或 [01:23:45]，一句可能挂多个时间标签（副歌复用） */
  function parseLrc(text) {
    var out = [];
    if (!text) return out;
    var rows = String(text).split(/\r?\n/);
    for (var i = 0; i < rows.length; i++) {
      var raw = rows[i];
      if (!raw || raw.indexOf('[') < 0) continue;
      var re = new RegExp(LRC_SRC, 'g');
      var times = [], m;
      while ((m = re.exec(raw)) !== null) {
        var frac = m[3] || '';
        var ms = 0;
        if (frac) {
          ms = frac.length === 1 ? Number(frac) * 100
             : frac.length === 2 ? Number(frac) * 10
             : Number(frac);
        }
        times.push(Number(m[1]) * 60 + Number(m[2]) + ms / 1000);
      }
      if (!times.length) continue;
      var body = raw.replace(new RegExp(LRC_SRC, 'g'), '').trim();
      /* 整行只有 ♪ · — 这类符号的，是间奏标记不是歌词，丢掉 */
      if (!body || SYMBOL_RE.test(body)) continue;
      for (var k = 0; k < times.length; k++) out.push({ t: times[k], text: body });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    return out;
  }

  /* 歌词头部那几行「作词 : xxx」不是歌词，单独挑出来 */
  function splitCredits(rows) {
    var meta = {}, lines = [], inList = false;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var m = CREDIT_RE.exec(row.text);
      if (m && row.t < 8) {
        if (!meta[m[1]]) meta[m[1]] = m[2].trim();
        continue;
      }

      /* 致谢名单。有的歌开头会摆一段「愿望来自于：A/B/C/…」，
         一行塞十几个名字。第一行有冒号能被 CREDIT_RE 挑走，
         后面几行没有冒号，就全被当成歌词一句句唱过去了。
         靠斜杠数量认：开头 20 秒内，一行里三个以上斜杠判为名单；
         一旦进了名单，后面只要还带斜杠就继续丢（最后一行常只剩一个）。
         限定 20 秒内，是怕误伤正文里正常的「你/我」。 */
      if (row.t < 20) {
        var slashes = (row.text.match(/\//g) || []).length;
        if (slashes >= 3 || (inList && slashes >= 1)) {
          inList = true;
          continue;
        }
      }
      inList = false;
      lines.push(row);
    }
    return { meta: meta, lines: lines };
  }

  /* 一两个字的短句并回下一句。

     有的 LRC 把「当阳光洒落在我们身旁」拆成「当」+「阳光洒落…」，
     「当」只占 0.31 秒（《我们》01:00.64）。滚动动画要 600ms，
     根本跑不完——字还没滚到位就被下一句顶掉，两列一起弹回原位，
     看着就是闪一下。

     这种短句其实是下一句的开头，并回去就正常了。判据：两个字以内
     且停留不到 0.9 秒。连续几个短句会一路并进后面第一个长句。

     只并到下一句，不并到上一句：「当」是「当阳光洒落…」的第一个字，
     挂到上一句末尾就变成「…最初的模样当」，反了。 */
  function mergeTinyLines(rows) {
    if (rows.length < 2) return rows;
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var next = rows[i + 1];
      var life = next ? (next.t - row.t) * 1000 : 1e9;
      var chars = row.text.replace(/\s/g, '').length;
      if (next && chars <= 2 && life < 900 &&
          next.text.length + row.text.length <= 24) {
        /* 用被并那句的时间，字幕才和歌声对得上——「当」一出口，
           整句就该出来，而不是等 0.31 秒后才补上 */
        next.text = row.text + next.text;
        next.t = row.t;
        if (row.words && next.words) next.words = row.words.concat(next.words);
        continue;
      }
      out.push(row);
    }
    return out;
  }

  /* 两种形态都算纯音乐：
     一是歌词直接写着「纯音乐，请欣赏」；
     二是整篇只有一串 ♪，一个字都没有。 */
  function looksPure(lines) {
    if (!lines.length) return true;
    var i;
    for (i = 0; i < lines.length; i++) {
      if (PURE_RE.test(lines[i].text)) return true;
    }
    for (i = 0; i < lines.length; i++) {
      if (!SYMBOL_RE.test(lines[i].text)) return false;
    }
    return true;
  }

  function fetchLyric(i, id) {
    var base = METING_APIS[i];
    var url = base + '?server=netease&type=lyric&id=' + encodeURIComponent(id) + '&r=' + Math.random();
    return fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .catch(function (err) {
        if (i + 1 < METING_APIS.length) return fetchLyric(i + 1, id);
        throw err;
      });
  }

  function syncLyricVisible() {
    var playing = audio && !audio.paused && !!audio.src;
    var on = lyricManual !== null ? lyricManual : (playing || !!pageEl);
    document.body.classList.toggle('lyric-on', on);
  }

  function mountLyric() {
    if (pageEl) {
      lyricEl = pageEl.querySelector('.mp-stage__lyric');
      lyricHint = lyricEl.querySelector('.mp-stage__hint');
    } else {
      // 挂在 body 上，避免受正文的滤镜、滚动和 PJAX 换页影响。
      lyricEl = document.getElementById('mp-lyric-layer');
      if (!lyricEl) {
        lyricEl = document.createElement('div');
        lyricEl.id = 'mp-lyric-layer';
        lyricEl.className = 'mp-lyric';
        lyricEl.innerHTML = [
          '<span class="mp-lyric__moon" aria-hidden="true">',
            '<svg viewBox="0 0 24 24" fill="currentColor">',
              '<path d="M13 2.5a9.7 9.7 0 1 0 8.5 12.2A8.5 8.5 0 0 1 13 2.5Z"/>',
              '<path d="M18 2q.4 4 4 4.5-3.6.5-4 4.5-.4-4-4-4.5Q17.6 6 18 2Z"/>',
            '</svg>',
          '</span>',
          '<span class="mp-lyric__text" aria-live="polite" aria-atomic="true"></span>',
          '<span class="mp-lyric__tail" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>'
        ].join('');
        document.body.appendChild(lyricEl);
        // 文字独立居中，只有月牙和声波随句长缓动。换字体或改变窗口也会重新测量。
        new ResizeObserver(function (entries) {
          var entry = entries[0];
          if (entry.contentRect.height) {
            entry.target.parentNode.style.setProperty('--verse-height', entry.contentRect.height + 'px');
          }
        }).observe(lyricEl.querySelector('.mp-lyric__text'));
      }
      lyricHint = null;
    }
    lyricText = lyricEl.querySelector('.mp-lyric__text');
    syncLyricVisible();
    paintLyric(false);
    syncLineLight(currentPosition());
  }

  function loadLyric(songId) {
    var id = songId ? String(songId) : '';
    if (id && lyric.key === id && !lyric.failed) {
      syncLyric(pendingSeek, true);
      return;
    }
    var request = lyric = { key: id, lines: [], trans: [], pure: false, ready: !id, verbatim: false };
    lyricIdx = -2;
    lyricWordCache = null;
    lyricRenderedKey = '';
    paintLyric(false);
    if (npOpen) npTick();
    if (!id) return;

    fetchLyric(0, id).then(function (d) {
      if (request !== lyric) return;
      if (!d || (typeof d.lrc !== 'string' && typeof d.yrc !== 'string')) throw new Error('歌词格式异常');
      var yrcParsed = parseYrc(d && d.yrc);
      var lrcParsed = parseLrc(d && d.lrc);
      var useYrc = yrcParsed.length > 0 && !looksPure(lrcParsed.length ? lrcParsed : yrcParsed);
      var main = splitCredits(useYrc ? yrcParsed : lrcParsed);
      if (useYrc && !main.lines.length && lrcParsed.length) {
        useYrc = false;
        main = splitCredits(lrcParsed);
      }
      lyric.verbatim = useYrc;
      lyric.lines = ensureWords(mergeTinyLines(main.lines));
      lyric.trans = parseLrc((d && d.tlyric) || (d && d.ytlrc));
      lyric.pure = main.lines.length > 0 && looksPure(main.lines);
      lyric.ready = true;
      if (!lyric.lines.length || lyric.pure) paintLyric(false);
      else syncLyric(currentPosition(), true);
      if (npOpen) npTick();
    }).catch(function () {
      if (request !== lyric) return;
      lyric.failed = true;
      lyric.ready = true;
      paintLyric(false);
      if (npOpen) npTick();
    });
  }

  function lyricStatus() {
    if (!lyric.ready) return '正在载入歌词';
    if (lyric.failed) return '暂时没取到歌词';
    return lyric.pure ? '纯音乐' : '暂无歌词';
  }

  // 同一首歌只在换句时更新文字。拖动进度、跳句和前奏结束时直接定位。
  function syncLyric(t, instant) {
    if (!lyric.lines.length || lyric.pure) return;
    var lo = 0, hi = lyric.lines.length - 1, idx = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (lyric.lines[mid].t <= t) { idx = mid; lo = mid + 1; }
      else { hi = mid - 1; }
    }
    if (idx !== lyricIdx) {
      var prev = lyricIdx;
      lyricIdx = idx;
      paintLyric(!instant && !audio.seeking && prev >= 0 && idx === prev + 1);
    }
    syncLineLight(t);
  }

  function transAt(t) {
    if (!lyric.trans.length) return '';
    var lo = 0, hi = lyric.trans.length - 1, idx = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (lyric.trans[mid].t <= t + 0.4) { idx = mid; lo = mid + 1; }
      else { hi = mid - 1; }
    }
    if (idx < 0) return '';
    var d = lyric.trans[idx].t - t;
    return (d > -0.8 && d < 0.8) ? lyric.trans[idx].text : '';
  }

  // 驱动当前句逐字极光进度填色（优先使用 YRC 真逐字时间轴，LRC 自动回退权重估算）。
  function syncLineLight(t) {
    if (!lyricText || npOpen || reduceLyrics.matches || (!pageEl && !sideLyrics.matches)) return;
    if (!lyricWordCache || lyricIdx < 0) return;
    var line = lyric.lines[lyricIdx];
    if (!line || !line.words || !line.words.length) return;
    updateWords(lyricWordCache, line.words, t);
  }

  function paintLyric(advance) {
    if (!lyricText) return;
    var i = Math.max(0, lyricIdx);
    var line = !lyric.pure && lyric.lines[i], next = lyric.lines[i + 1];
    var current = line ? line.text : audio && audio.src ? lyricStatus() : '';
    var hint = line ? transAt(line.t) || (next && next.text) : '';
    var pending = !!line && lyricIdx < 0;
    var key = line ? (lyric.key + ':' + i + ':' + line.t + ':' + (pending ? 'p' : 'a')) : ('s:' + current);
    var changed = key !== lyricRenderedKey || lyricRenderedEl !== lyricText;
    var life = line && next ? (next.t - line.t) * 1000 : 4000;
    var move = advance && changed && !reduceLyrics.matches && !npOpen && lyricManual !== false &&
      (pageEl || sideLyrics.matches) && lyricText.animate && life >= 360;

    // 退场文字脱离布局。即使换句动画被打断，当前句也已经是最新内容。
    var old = lyricEl.querySelector('.mp-lyric__out');
    if (old) old.remove();
    if (lyricText.getAnimations) lyricText.getAnimations().forEach(function (a) { a.cancel(); });
    if (lyricHint && lyricHint.getAnimations) lyricHint.getAnimations().forEach(function (a) { a.cancel(); });
    if (move && life >= 1100) {
      var copy = lyricText.cloneNode(true);
      copy.removeAttribute('aria-live');
      copy.setAttribute('aria-hidden', 'true');
      copy.classList.add('mp-lyric__out');
      lyricText.after(copy);
      copy.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-12px)' }],
        { duration: 175, easing: 'ease-out', fill: 'forwards' }).onfinish = function () { copy.remove(); };
    }
    lyricEl.classList.toggle('has-line', !!current);
    lyricEl.classList.toggle('is-pending', pending);
    lyricEl.classList.toggle('is-instrumental', !line);
    if (changed) {
      lyricRenderedKey = key;
      lyricRenderedEl = lyricText;
      if (line && line.words && line.words.length && !reduceLyrics.matches) {
        lyricWordCache = mountWords(lyricText, line.words);
        if (!pending) updateWords(lyricWordCache, line.words, currentPosition());
      } else {
        lyricWordCache = null;
        lyricText.textContent = current;
      }
    }
    if (lyricHint) {
      lyricHint.textContent = hint && hint !== current ? hint : '';
      lyricEl.title = current ? current + ' · 打开沉浸歌词' : '打开沉浸歌词';
    } else {
      // 西文单词整体旋转，保留正常词间距。长句缩短字距，必要时在页边折列。
      var wideChars = current.replace(/[\x00-\xff]/g, '').length;
      var units = wideChars + (current.length - wideChars) * .46;
      lyricText.classList.toggle('is-latin', !!current && wideChars < current.length * .2);
      lyricText.classList.toggle('is-long', units > 13);
      lyricText.classList.toggle('is-dense', units > 26);
    }
    if (!move) return;
    // 快歌只淡入，留出足够时间读字。
    if (life < 1100) {
      lyricText.animate([{ opacity: .65 }, { opacity: 1 }], { duration: Math.min(140, life * .18) });
      return;
    }
    lyricText.animate([
      { opacity: 0, transform: 'translateY(' + (pageEl ? 20 : 10) + 'px)' },
      { opacity: 1, transform: 'translateY(0)' }
    ], { duration: 430, delay: 65, fill: 'backwards', easing: 'cubic-bezier(.2,.7,.25,1)' });
    if (lyricHint) {
      lyricHint.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
        { duration: 350, delay: 155, fill: 'backwards', easing: 'ease-out' });
    }
  }

  /* 只在可见且播放时逐帧刷新。暂停后按事件重画。 */
  var progressRaf = 0;

  function shouldRunProgress() {
    if (document.hidden) return false;
    return !!(audio && !audio.paused);
  }

  function syncProgressLoop() {
    if (!document.hidden && audio && audio.src && audio.paused) updateProgress();
    if (shouldRunProgress()) {
      if (!progressRaf) progressRaf = requestAnimationFrame(progressLoop);
    } else if (progressRaf) {
      cancelAnimationFrame(progressRaf);
      progressRaf = 0;
    }
  }

  function progressLoop() {
    progressRaf = 0;
    if (!shouldRunProgress()) return;
    if (audio && !audio.paused) {
      syncLyric(audio.currentTime || 0);
    }
    /* 沉浸页的进度条也挂这里。timeupdate 只有 4Hz，
       全屏那么大一条进度会明显一跳一跳。 */
    if (npOpen) npTick();
    progressRaf = requestAnimationFrame(progressLoop);
  }

  /* ── 音乐页字体 / 声波氛围 / 全视口哑光背景 & 实时音频声波引擎 ──────── */
  function applyMusicFont(f) {
    if (f !== 'kai' && f !== 'sans' && f !== 'fangsong') f = 'kai';
    musicFont = f;
    document.documentElement.setAttribute('data-music-font', f);
    try { localStorage.setItem(FONT_KEY, f); } catch (e) {}
    if (pageEl) {
      pageEl.querySelectorAll('[data-font-opt]').forEach(function (b) {
        b.classList.toggle('is-active', b.getAttribute('data-font-opt') === f);
      });
    }
  }

  function applyMusicAmbient(on) {
    musicAmbientOn = !!on;
    document.body.classList.toggle('mp-ambient-off', !musicAmbientOn);
    try { localStorage.setItem(AMBIENT_KEY, musicAmbientOn ? '1' : '0'); } catch (e) {}
    var b1 = pageEl && pageEl.querySelector('[data-act="ambient"]');
    if (b1) {
      b1.classList.toggle('is-on', musicAmbientOn);
      b1.setAttribute('aria-pressed', String(musicAmbientOn));
    }
    var b2 = npEl && npEl.querySelector('[data-np="wave"]');
    if (b2) b2.setAttribute('aria-pressed', String(musicAmbientOn));
    syncWaveLoop();
    syncNpLoops();
  }

  function ensureMpAmbient() {
    if (mpAmbientEl && mpAmbientEl.isConnected) return mpAmbientEl;
    mpAmbientEl = document.createElement('div');
    mpAmbientEl.id = 'mp-ambient';
    mpAmbientEl.className = 'mp-ambient';
    mpAmbientEl.setAttribute('aria-hidden', 'true');
    mpAmbientEl.innerHTML =
      '<div class="mp-chroma layer-a"></div>' +
      '<div class="mp-chroma layer-b"></div>' +
      '<div class="mp-aurora"></div>' +
      '<div class="mp-veil"></div>' +
      '<div class="mp-grain"></div>' +
      '<canvas class="mp-acoustic-canvas" id="mp-acoustic-canvas"></canvas>';
    document.body.insertBefore(mpAmbientEl, document.body.firstChild);
    mpChromaA = mpAmbientEl.querySelector('.mp-chroma.layer-a');
    mpChromaB = mpAmbientEl.querySelector('.mp-chroma.layer-b');
    mpWaveCanvas = mpAmbientEl.querySelector('#mp-acoustic-canvas');
    if (mpAccentRgb) mpAmbientEl.style.setProperty('--mp-chroma-rgb', mpAccentRgb);
    return mpAmbientEl;
  }

  function applyChromaSlot(target) {
    if (!mpChromaA || !mpChromaB) return;
    var nextEl = mpChromaSlot ? mpChromaA : mpChromaB;
    var prevEl = mpChromaSlot ? mpChromaB : mpChromaA;
    mpChromaSlot = mpChromaSlot ? 0 : 1;
    nextEl.style.backgroundImage = 'url("' + target.replace(/["\\\n\r]/g, '') + '")';
    void nextEl.offsetWidth;
    nextEl.classList.add('is-shown');
    prevEl.classList.remove('is-shown');
  }

  function setAmbientBg(pic, direct) {
    ensureMpAmbient();
    if (!pic) return;
    var target = direct ? pic : coverUrl(pic);
    if (!target || target === mpChromaUrl) return;
    mpChromaUrl = target;
    var gen = ++mpChromaGen;
    var img = new Image();
    img.onload = function () {
      if (gen !== mpChromaGen) return;
      applyChromaSlot(target);
    };
    img.onerror = function () {
      if (gen !== mpChromaGen) return;
      if (!direct && target !== pic) {
        mpChromaUrl = '';
        setAmbientBg(pic, true);
      }
    };
    img.src = target;
    if (target !== npAccentFor) {
      npAccentFor = target;
      pickAccent(target);
    }
  }

  var SILK_WAVES = [
    { yRatio: 0.72, amp: 24, freq: 0.0024, alpha: 0.22, width: 1.35, accent: false },
    { yRatio: 0.75, amp: 16, freq: 0.0034, alpha: 0.19, width: 1.15, accent: true },
    { yRatio: 0.78, amp: 28, freq: 0.0019, alpha: 0.16, width: 1.1, accent: false },
    { yRatio: 0.81, amp: 14, freq: 0.0042, alpha: 0.14, width: 0.95, accent: true }
  ];

  function shouldRunWave() {
    if (document.hidden || !musicAmbientOn) return false;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    return !!(npOpen || isMusicPage());
  }

  function syncWaveLoop() {
    if (shouldRunWave()) {
      if (!waveRaf) waveRaf = requestAnimationFrame(waveFrame);
    } else if (waveRaf) {
      cancelAnimationFrame(waveRaf);
      waveRaf = 0;
    }
  }

  function waveFrame() {
    waveRaf = 0;
    if (!shouldRunWave()) return;

    var canvas = npOpen ? npWaveCanvas : mpWaveCanvas;
    if (!canvas) return;

    var w = window.innerWidth || 1;
    var h = window.innerHeight || 1;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var cw = Math.round(w * dpr);
    var ch = Math.round(h * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    var playing = !!(audio && !audio.paused && audio.src);
    var targetBass = 0, targetMid = 0;
    if (playing && analyser && freqData) {
      analyser.getByteFrequencyData(freqData);
      var bSum = 0, mSum = 0;
      for (var bi = 1; bi <= 10 && bi < freqData.length; bi++) bSum += freqData[bi];
      for (var mi = 11; mi <= 48 && mi < freqData.length; mi++) mSum += freqData[mi];
      targetBass = Math.sqrt(Math.min(1, bSum / (10 * 255)));
      targetMid = Math.sqrt(Math.min(1, mSum / (38 * 255)));
    }

    waveAnim.energy += ((playing ? 1 : 0.22) - waveAnim.energy) * 0.04;
    waveAnim.bass += (targetBass - waveAnim.bass) * 0.09;
    waveAnim.mid += (targetMid - waveAnim.mid) * 0.08;
    var item = stageItem();
    var profile = item ? item.cadence : WAVE_PROFILES[1];
    waveAnim.phase += profile.speed * (0.011 + waveAnim.mid * 0.014) * (0.25 + 0.75 * waveAnim.energy);

    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var isDark = npOpen
      ? (npTheme !== 'day')
      : (document.documentElement.getAttribute('data-theme') === 'dark' || document.documentElement.classList.contains('dark'));
    var baseRgb = isDark ? '186, 224, 255' : '62, 134, 198';
    var accRgb = mpAccentRgb || (isDark ? '170, 152, 255' : '136, 128, 228');
    var yOffset = npOpen ? 0.04 : 0;
    var ampBoost = 0.85 + Math.min(0.85, waveAnim.bass * 0.92);

    ctx.save();
    for (var i = 0; i < SILK_WAVES.length; i++) {
      var sw = SILK_WAVES[i];
      var baseY = h * (sw.yRatio + yOffset);
      var effAmp = sw.amp * profile.amp * ampBoost * waveAnim.energy;

      ctx.beginPath();
      for (var x = 0; x <= w; x += 14) {
        var env = Math.sin((x / w) * Math.PI);
        var y1 = Math.sin(x * sw.freq * profile.freqScale + waveAnim.phase * (1 + i * 0.18) + i * 1.4) * effAmp;
        var y2 = Math.cos(x * sw.freq * profile.freqScale * 0.55 - waveAnim.phase * 0.6 + i) * (effAmp * 0.42);
        var y = baseY + (y1 + y2) * (0.28 + 0.72 * env);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      var rgb = sw.accent ? accRgb : baseRgb;
      var alpha = sw.alpha * (0.42 + 0.58 * waveAnim.energy);
      ctx.shadowColor = 'rgba(' + rgb + ',' + (alpha * 0.85).toFixed(4) + ')';
      ctx.shadowBlur = isDark ? 12 : 8;
      ctx.strokeStyle = 'rgba(' + rgb + ',' + alpha.toFixed(4) + ')';
      ctx.lineWidth = sw.width;
      ctx.stroke();
    }
    ctx.restore();

    waveRaf = requestAnimationFrame(waveFrame);
  }

  function renderMusicPage() {
    if (pageEl) return;
    var host = document.getElementById('article-container');
    if (!host) return;
    ensureMpAmbient();

    pageEl = document.createElement('section');
    pageEl.className = 'mp';
    pageEl.id = 'music-page';
    pageEl.innerHTML = [
      '<div class="mp-topbar">',
      '<nav class="mp-tabs" aria-label="歌单切换"></nav>',
      '<div class="mp-toolbar">',
      '<div class="mp-seg" role="group" aria-label="字体风格">',
      '<button class="mp-seg__btn" type="button" data-font-opt="kai">楷韵</button>',
      '<button class="mp-seg__btn" type="button" data-font-opt="sans">现代</button>',
      '<button class="mp-seg__btn" type="button" data-font-opt="fangsong">仿宋</button>',
      '</div>',
      '<button class="mp-pill-toggle is-on" type="button" data-act="ambient" aria-pressed="true">',
      '<span class="mp-pill-dot"></span><span>声波氛围</span>',
      '</button>',
      '<button class="mp-pill-toggle" type="button" data-act="theme"></button>',
      '</div>',
      '</div>',
      '<div class="mp-room">',
      '<aside class="mp-stage">',
      '<div class="mp-vinyl-stage">',
      '<div class="mp-art-ripple r1" aria-hidden="true"></div>',
      '<div class="mp-art-ripple r2" aria-hidden="true"></div>',
      '<div class="mp-vinyl-frame" title="点击进入沉浸听歌">',
      '<div class="mp-vinyl-disc"><img alt="专辑封面"></div>',
      '<div class="mp-vinyl-center" aria-hidden="true"></div>',
      '</div>',
      '</div>',
      '<div class="mp-track-meta">',
      '<div class="mp-stage__kicker"><span class="mp-list-name"></span><span class="mp-cadence" title="声波视觉预设"></span></div>',
      '<h1 class="mp-stage__title">正在载入歌单…</h1>',
      '<p class="mp-stage__desc">正在连接</p>',
      '<button class="mp-stage__lyric" type="button" aria-label="打开沉浸歌词">',
        '<span class="mp-lyric__text"></span>',
        '<span class="mp-stage__hint" aria-hidden="true"></span>',
      '</button>',
      '</div>',
      '<div class="mp-scrubber-wrap">',
      '<div class="mp-scrubber" role="slider" tabindex="0" aria-label="播放进度" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0">',
      '<div class="mp-scrubber-track"><div class="mp-scrubber-fill"></div></div>',
      '</div>',
      '<div class="mp-scrubber-times"><span class="mp-time-cur">0:00</span><span class="mp-time-dur">0:00</span></div>',
      '</div>',
      '<div class="mp-transport">',
      '<div class="mp-transport-main">',
      '<button class="mp-icon-btn" type="button" data-act="prev" aria-label="上一首">' + ICONS.prev + '</button>',
      '<button class="mp-play-btn" type="button" data-act="play" aria-label="播放">' + ICONS.play + '</button>',
      '<button class="mp-icon-btn" type="button" data-act="next" aria-label="下一首">' + ICONS.next + '</button>',
      '</div>',
      '<div class="mp-transport-side">',
      '<button class="mp-mode-btn" type="button" data-act="mode" aria-label="切换播放模式"></button>',
      '<button class="mp-imm-btn" type="button" data-act="immersive">沉浸歌词</button>',
      '</div>',
      '</div>',
      '</aside>',
      '<div class="mp-panel">',
      '<div class="mp-panel-head">',
      '<span class="mp-panel-title">歌单曲目</span>',
      '<span class="mp-panel-count"></span>',
      '</div>',
      '<div class="mp-rows"></div>',
      '</div>',
      '</div>'
    ].join('');

    host.appendChild(pageEl);

    rowsEl = pageEl.querySelector('.mp-rows');
    mountLyric();

    var heroCover = pageEl.querySelector('.mp-vinyl-frame');
    if (heroCover) heroCover.addEventListener('click', function () { openNp(); });
    var lyricPrev = pageEl.querySelector('.mp-stage__lyric');
    if (lyricPrev) lyricPrev.addEventListener('click', function () { openNp(); });
    var immBtn = pageEl.querySelector('[data-act="immersive"]');
    if (immBtn) immBtn.addEventListener('click', function () { openNp(); });

    pageEl.querySelectorAll('[data-font-opt]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        applyMusicFont(btn.getAttribute('data-font-opt'));
      });
    });
    npFollowTheme();
    pageEl.querySelector('[data-act="theme"]').addEventListener('click', function () {
      npThemeManual = false;
      var toggle = document.getElementById('darkmode');
      if (toggle) toggle.click();
      else document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    });
    var ambBtn = pageEl.querySelector('[data-act="ambient"]');
    if (ambBtn) {
      ambBtn.addEventListener('click', function () { applyMusicAmbient(!musicAmbientOn); });
    }

    pageEl.querySelector('.mp-tabs').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-pl]');
      if (btn) switchPlaylist(Number(btn.getAttribute('data-pl')));
    });

    pageEl.querySelector('.mp-transport').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-act]');
      if (!btn) return;
      var act = btn.getAttribute('data-act');
      if (act === 'play') {
        togglePlay();
      } else if (act === 'prev') {
        prev();
      } else if (act === 'next') {
        next();
      } else if (act === 'mode') {
        cyclePlayMode();
      }
    });

    bindTimeline(pageEl.querySelector('.mp-scrubber'));

    rowsEl.addEventListener('click', function (e) {
      var row = e.target.closest('.mp-row');
      if (!row) return;
      var i = Number(row.getAttribute('data-i'));
      if (i === index && audio && audio.src) togglePlay();
      else load(i, true);
    });
    rowsEl.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var row = e.target.closest('.mp-row');
      if (!row) return;
      e.preventDefault();
      load(Number(row.getAttribute('data-i')), true);
    });

    applyMusicFont(musicFont);
    applyMusicAmbient(musicAmbientOn);
    if (mpAccentRgb) pageEl.style.setProperty('--mp-chroma-rgb', mpAccentRgb);
    syncModeButtons();
    updateHero();
    renderRows();
    renderTabs();
    updateProgress();
    syncWaveLoop();
  }

  function updateHero() {
    if (!pageEl) return;
    var kickerNode = pageEl.querySelector('.mp-stage__kicker');
    var titleNode = pageEl.querySelector('.mp-stage__title');
    var descNode = pageEl.querySelector('.mp-stage__desc');
    var coverNode = pageEl.querySelector('.mp-vinyl-disc img');
    var panelTitle = pageEl.querySelector('.mp-panel-title');
    var panelCount = pageEl.querySelector('.mp-panel-count');

    var pl = currentPl();
    var playingItem = stageItem();

    if (kickerNode) {
      kickerNode.querySelector('.mp-list-name').textContent = audio.src ? npPlayingListName : pl.name;
      kickerNode.querySelector('.mp-cadence').textContent = playingItem ? playingItem.cadence.label : '';
    }
    if (panelTitle) panelTitle.textContent = pl.name || '歌单曲目';
    if (panelCount) panelCount.textContent = playlist.length ? (playlist.length + ' 首曲目') : '';

    if (playingItem) {
      titleNode.textContent = playingItem.title || pl.name;
      descNode.textContent = playingItem.author || ('共收录 ' + playlist.length + ' 首');
    } else {
      titleNode.textContent = pl.name;
      descNode.textContent = playlist.length
        ? '共收录 ' + playlist.length + ' 首'
        : (loading ? '正在连接网易云音乐' : '还没加载出来，点播放键重试');
    }

    titleNode.title = titleNode.textContent;
    descNode.title = descNode.textContent;
    var pic = (playingItem && playingItem.pic) || pl.cover || (playlist[0] && playlist[0].pic) || '';
    if (pic && coverNode) {
      setCover(coverNode, pic, function (raw) {
        setAmbientBg(raw, true);
      });
      coverNode.classList.add('is-ready');
      setAmbientBg(pic);
      if (!audio || !audio.src) {
        setCover(coverImg, pic);
        coverBtn.classList.add('has-cover');
      }
    }
  }

  /* 歌单切换器：一行胶囊，横向可滚。只有一个歌单时整行隐藏 */
  function renderTabs() {
    if (!pageEl) return;
    var nav = pageEl.querySelector('.mp-tabs');
    if (!nav) return;
    if (PLAYLISTS.length < 2) {
      nav.innerHTML = '';
      nav.style.display = 'none';
      return;
    }
    nav.style.display = '';
    var html = [];
    for (var i = 0; i < PLAYLISTS.length; i++) {
      var p = PLAYLISTS[i];
      html.push(
        '<button class="mp-tab' + (i === plIndex ? ' is-active' : '') + '" type="button" data-pl="' + i + '">' +
        '<span class="mp-tab__name">' + esc(p.name) + '</span>' +
        (p.count ? '<span class="mp-tab__count">' + p.count + '</span>' : '') +
        '</button>'
      );
    }
    nav.innerHTML = html.join('');
  }

  function renderRows() {
    if (!rowsEl) return;
    if (!playlist.length) {
      rowsEl.innerHTML = '<div class="mp-empty">' +
        (loading ? '正在载入歌单…' : '歌单加载失败，点左侧播放键重试') +
        '</div>';
      return;
    }
    var html = [];
    for (var i = 0; i < playlist.length; i++) {
      var it = playlist[i];
      var thumb = it.pic ? coverUrl(it.pic) : '';
      html.push(
        '<div class="mp-row" data-i="' + i + '" role="button" tabindex="0">' +
        '<span class="mp-c mp-c--idx">' +
        '<span class="mp-idx">' + pad2(i + 1) + '</span>' +
        '<span class="mp-wave"><i></i><i></i><i></i></span>' +
        '</span>' +
        '<img class="mp-row-thumb" src="' + esc(thumb) + '" loading="lazy" alt="">' +
        '<div class="mp-row-info">' +
        '<span class="mp-name">' + esc(it.title || '未知曲目') + '</span>' +
        '<span class="mp-row-sub">' + esc(it.author || '未知歌手') + '</span>' +
        '</div>' +
        '<span class="mp-cadence" title="声波视觉预设">' + esc(it.cadence.label) + '</span>' +
        '<span class="mp-duration">' + durationText(it) + '</span>' +
        '</div>'
      );
    }
    rowsEl.innerHTML = html.join('');
    fillDurations();
    highlightRow();
  }

  function syncStagePlayButton(playing) {
    var stagePlay = pageEl && pageEl.querySelector('.mp-play-btn');
    if (stagePlay) {
      stagePlay.innerHTML = playing ? ICONS.pause : ICONS.play;
      stagePlay.setAttribute('aria-label', playing ? '暂停' : '播放');
    }
  }

  function highlightRow() {
    var playing = !!(audio && !audio.paused && audio.src);
    syncStagePlayButton(playing || !!recovery);
    if (!rowsEl) return;
    var rows = rowsEl.querySelectorAll('.mp-row');
    for (var i = 0; i < rows.length; i++) {
      var on = Number(rows[i].getAttribute('data-i')) === index && playlist.length > 0 && audio && (audio.src || pendingSeek > 0);
      rows[i].classList.toggle('is-current', !!on);
      rows[i].classList.toggle('is-playing', !!(on && playing));
    }
  }

  function currentDuration() {
    return audio && isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationOf(stageItem());
  }

  function currentPosition() {
    return audio && audio.readyState >= 1 ? audio.currentTime : pendingSeek;
  }

  function updateProgress() {
    var dur = currentDuration();
    var cur = currentPosition();
    if (audio && audio.paused && audio.src && !document.hidden) {
      syncLyric(cur);
      if (npOpen) npTick();
    }
    var pct = dur ? Math.min(100, (cur / dur) * 100) : 0;
    if (barEl) barEl.style.transform = 'scaleX(' + pct / 100 + ')';
    if (timelineFill) timelineFill.style.width = pct + '%';
    if (timelineDot) timelineDot.style.left = pct + '%';
    if (timeEl) timeEl.textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
    if (timelineEl) {
      timelineEl.setAttribute('aria-valuemin', '0');
      timelineEl.setAttribute('aria-valuemax', String(Math.floor(dur)));
      timelineEl.setAttribute('aria-valuenow', String(Math.floor(cur)));
    }
    if (pageEl) {
      var sFill = pageEl.querySelector('.mp-scrubber-fill');
      var sCur = pageEl.querySelector('.mp-time-cur');
      var sDur = pageEl.querySelector('.mp-time-dur');
      var sBar = pageEl.querySelector('.mp-scrubber');
      if (sFill) sFill.style.width = pct + '%';
      if (sCur) sCur.textContent = fmtTime(cur);
      if (sDur) sDur.textContent = fmtTime(dur);
      if (sBar) {
        sBar.setAttribute('aria-valuemax', String(Math.floor(dur)));
        sBar.setAttribute('aria-valuenow', String(Math.floor(cur)));
      }
    }
  }

  // 浮窗、歌单和沉浸模式共用进度逻辑。首次播放前仅记录位置，不提前请求音频。
  function bindTimeline(bar) {
    var seeking = false;
    function seek(time) {
      var dur = currentDuration();
      if (!audio || !dur) return;
      var position = Math.max(0, Math.min(time, dur));
      if (audio.readyState >= 1) audio.currentTime = position;
      else pendingSeek = position;
      updateProgress();
      if (npOpen) npTick();
    }
    function seekAt(e) {
      var rect = bar.getBoundingClientRect();
      if (rect.width) seek((e.clientX - rect.left) / rect.width * currentDuration());
      e.stopPropagation();
    }
    function stop() {
      seeking = false;
      bar.classList.remove('is-drag');
    }
    bar.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      seeking = true;
      bar.classList.add('is-drag');
      try { bar.setPointerCapture(e.pointerId); } catch (err) {}
      seekAt(e);
    });
    bar.addEventListener('pointermove', function (e) {
      if (seeking) seekAt(e);
    });
    bar.addEventListener('pointerup', stop);
    bar.addEventListener('pointercancel', stop);
    bar.addEventListener('lostpointercapture', stop);
    bar.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        seek(currentPosition() + (e.key === 'ArrowRight' ? 5 : -5));
      } else if (e.key === 'Home' || e.key === 'End') {
        seek(e.key === 'Home' ? 0 : currentDuration() - 0.1);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
  }

  function bind() {
    var drag = null, moved = false, dragFrame = 0;

    function paintDrag() {
      dragFrame = 0;
      setDockPosition(drag.left, drag.top);
    }

    dock.addEventListener('pointerdown', function (e) {
      if (isMusicPage() || !e.isPrimary || e.button !== 0) return;
      if (e.target.closest('[data-act], .music-dock__timeline')) return;
      var rect = dock.getBoundingClientRect();
      moved = false;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: rect.left, top: rect.top };
      // 由封面本身捕获指针，快速拖出圆球也不会丢失后续事件或改变点击目标。
      try {
        (e.target.closest('.music-dock__cover') || dock).setPointerCapture(e.pointerId);
      } catch (err) {}
    });

    dock.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x;
      var dy = e.clientY - drag.y;
      if (!moved) {
        if (Math.abs(dx) <= 4 && Math.abs(dy) <= 4) return;
        moved = true;
        dock.classList.add('dragging');
      }
      drag.left += dx;
      drag.top += dy;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!dragFrame) dragFrame = requestAnimationFrame(paintDrag);
    });

    function finishDrag(e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (dragFrame) {
        cancelAnimationFrame(dragFrame);
        paintDrag();
      }
      drag = null;
      if (moved) {
        // 松手才读一次实际位置，保存 CSS 限制在屏幕内的坐标。
        var rect = dock.getBoundingClientRect();
        setDockPosition(rect.left, rect.top);
        dock.classList.remove('dragging');
        try {
          localStorage.setItem(POS_KEY, JSON.stringify({ x: rect.left, y: rect.top }));
        } catch (err) {}
      }
    }
    dock.addEventListener('pointerup', finishDrag);
    dock.addEventListener('pointercancel', finishDrag);
    dock.addEventListener('lostpointercapture', finishDrag);

    dock.querySelector('[data-act="play"]').addEventListener('click', function (e) {
      e.stopPropagation();
      togglePlay();
    });
    dock.querySelector('[data-act="prev"]').addEventListener('click', function (e) {
      e.stopPropagation();
      prev();
    });
    dock.querySelector('[data-act="next"]').addEventListener('click', function (e) {
      e.stopPropagation();
      next();
    });
    dock.querySelector('[data-act="mode"]').addEventListener('click', function (e) {
      e.stopPropagation();
      cyclePlayMode();
    });

    dock.addEventListener('click', function (e) {
      if (isMusicPage()) return;
      if (moved && e.detail) {
        moved = false;
        return;
      }
      if (e.target.closest('[data-act], .music-dock__timeline')) return;
      if (e.target.closest('.music-dock__cover')) toggleOpen();
      else if (dock.classList.contains('open')) toggleOpen(false);
    });

    bindTimeline(timelineEl);
  }

  /* Immersive v2: this block replaces the previous np UI inside the player closure.
     The audio element, queue, lyric parser and spectrum graph remain shared. */
  var npEl = null, npBg = null, npImg = null, npTitle = null, npArtist = null;
  var npFill = null, npDot = null, npCur = null, npDur = null, npPlay = null;
  var npBar = null, npSpec = null, npOpen = false;
  var npAccentColor = '#d5af89', npAccentFor = '', npCoverRaw = '';
  var actx = null, analyser = null, freqData = null, specRaf = 0, corsDropped = false;
  /* 动态效果：浮尘画布、切歌转场计时 */
  var npDust = null, dustCtx = null, dustRaf = 0, dustDots = [], dustLast = 0, npSwapping = 0;
  var npFollow = null, npLyrics = null, npTrack = null, npLyricKey = '', npActive = -2;
  var npWordCache = null, npWordSpan = null, npWordIdx = -1;
  var npQueue = null, npQueueKey = '', npFocusFrom = null, npResize = null;
  var npCompact = false, npTheme = 'night', npThemeManual = false;
  var npPlayingItem = null, npPlayingListName = '';

  function npFollowTheme() {
    var isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    var themeButton = pageEl && pageEl.querySelector('[data-act="theme"]');
    if (themeButton) themeButton.textContent = isDark ? '浅色模式' : '深色模式';
    if (npThemeManual) return;
    npTheme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'night' : 'day';
    if (npEl) npSetTheme();
  }
  new MutationObserver(npFollowTheme).observe(document.documentElement, {
    attributes: true, attributeFilter: ['data-theme']
  });
  var NP_ICONS = {
    close: '<svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg>',
    sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/></svg>',
    moon: '<svg viewBox="0 0 24 24"><path d="M20.5 13A8.5 8.5 0 0 1 11 3.5 8.5 8.5 0 1 0 20.5 13Z"/></svg>',
    focus: '<svg viewBox="0 0 24 24"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg>',
    queue: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
    volume: '<svg viewBox="0 0 24 24"><path d="m11 5-6 4H2v6h3l6 4Zm4 3a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>',
    muted: '<svg viewBox="0 0 24 24"><path d="m11 5-6 4H2v6h3l6 4Zm5 4 6 6m0-6-6 6"/></svg>',
    disc: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M5.5 12a6.5 6.5 0 0 1 6.5-6.5"/></svg>'
  };

  function npWakeAudio() {
    if (actx && actx.state === 'suspended') actx.resume().catch(function () {});
  }

  function buildNp() {
    if (npEl) return npEl;
    npEl = document.createElement('section');
    npEl.className = 'np np-v2';
    npEl.id = 'np-layer';
    npEl.setAttribute('role', 'dialog');
    npEl.setAttribute('aria-modal', 'true');
    npEl.setAttribute('aria-label', '沉浸听歌');
    npEl.setAttribute('aria-hidden', 'true');
    npEl.inert = true;
    npEl.innerHTML = [
      '<div class="np-bg"></div><div class="np-veil"></div><div class="np-aura" aria-hidden="true"></div><div class="np-grain"></div><canvas class="np-acoustic-canvas" aria-hidden="true"></canvas><canvas class="np-dust" aria-hidden="true"></canvas>',
      '<header class="np-header">',
        '<div class="np-brand"><span>沉浸听歌</span><span class="np-cadence" title="声波视觉预设"></span><canvas class="np-spec" aria-hidden="true"></canvas></div>',
        '<div class="np-tools">',
          '<div class="np-volume"><button class="np-tool np-mute" type="button" aria-label="静音">' + NP_ICONS.volume + '</button>',
          '<input type="range" min="0" max="1" step="0.01" value="1" aria-label="音量"></div>',
          '<button type="button" class="np-tool np-list-toggle" aria-label="打开播放列表" title="播放列表" aria-expanded="false" aria-controls="np-queue">' + NP_ICONS.queue + '<b class="np-count">0</b></button>',
          '<button type="button" class="np-tool" data-np="theme" aria-label="切换清晨配色"></button>',
          '<button type="button" class="np-tool" data-np="focus" aria-label="切换纯净模式" aria-pressed="false">' + NP_ICONS.focus + '<span>纯净</span></button>',
          '<button type="button" class="np-tool" data-np="wave" aria-label="开关声波氛围" aria-pressed="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10v4m4-8v12M12 3v18m5-14v10m4-7v4"/></svg><span>声波氛围</span></button>',
          '<button type="button" class="np-tool np-close" aria-label="返回列表，Esc">' + NP_ICONS.close + '<span>返回列表 · ESC</span></button>',
        '</div>',
      '</header>',
      '<main class="np-stage">',
        '<section class="np-visual" aria-label="正在播放">',
          '<div class="np-album">',
            '<div class="np-art-wrap"><div class="np-art-shadow"></div><div class="np-art-ripple r1" aria-hidden="true"></div><div class="np-art-ripple r2" aria-hidden="true"></div><div class="np-cover"><img alt="当前专辑封面"></div></div>',
            '<h2 class="np-title">载入曲目</h2><p class="np-artist"></p>',
          '</div>',
          '<div class="np-console">',
            '<div class="np-progress"><span class="np-time np-time--cur">0:00</span>',
            '<div class="np-bar" role="slider" tabindex="0" aria-label="播放进度" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"><span class="np-fill"></span><span class="np-dot"></span></div>',
            '<span class="np-time np-time--dur">0:00</span></div>',
            '<div class="np-ctrl">',
              '<button class="np-btn" type="button" data-act="prev" aria-label="上一首">' + ICONS.prev + '</button>',
              '<button class="np-btn np-play" type="button" data-act="play" aria-label="播放">' + ICONS.play + '</button>',
              '<button class="np-btn" type="button" data-act="next" aria-label="下一首">' + ICONS.next + '</button>',
              '<button class="np-btn np-btn--mode" type="button" data-act="mode" aria-label="切换播放模式"></button>',
            '</div>',
          '</div>',
        '</section>',
        '<section class="np-lyric-side" aria-label="歌词">',
          '<div class="np-lyrics" tabindex="0" aria-label="滚动浏览歌词，点击歌词跳转"><div class="np-lyric-track"></div></div>',
          '<button class="np-tool np-follow" type="button" hidden>回到当前歌词</button>',
        '</section>',
      '</main>',
      '<div class="np-drawer-shade" hidden></div>',
      '<aside class="np-drawer" id="np-queue" aria-label="播放列表" inert>',
      '<div class="np-drawer-head"><div><span class="np-eyebrow">接下来听</span><h3>播放列表 <span class="np-drawer-count"></span></h3></div>',
      '<button class="np-tool" data-np="queue-close" type="button" aria-label="关闭播放列表">×</button></div>',
      '<div class="np-queue-items"></div></aside>'
    ].join('');
    document.body.appendChild(npEl);
    npBg = npEl.querySelector('.np-bg'); npImg = npEl.querySelector('.np-cover img');
    npWaveCanvas = npEl.querySelector('.np-acoustic-canvas');
    npDust = npEl.querySelector('.np-dust');
    dustCtx = npDust ? npDust.getContext('2d') : null;
    npTitle = npEl.querySelector('.np-title'); npArtist = npEl.querySelector('.np-artist');
    npFill = npEl.querySelector('.np-fill'); npDot = npEl.querySelector('.np-dot');
    npCur = npEl.querySelector('.np-time--cur'); npDur = npEl.querySelector('.np-time--dur');
    npPlay = npEl.querySelector('.np-play'); npBar = npEl.querySelector('.np-bar');
    syncModeButtons();
    npSpec = npEl.querySelector('.np-spec'); npLyrics = npEl.querySelector('.np-lyrics');
    npFollow = npEl.querySelector('.np-follow');
    npTrack = npEl.querySelector('.np-lyric-track'); npQueue = npEl.querySelector('.np-queue-items');
    npEl.querySelector('.np-close').addEventListener('click', closeNp);
    npEl.querySelector('.np-ctrl').addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      npWakeAudio();
      if (b.dataset.act === 'play') togglePlay();
      if (b.dataset.act === 'prev') prev();
      if (b.dataset.act === 'next') next();
      if (b.dataset.act === 'mode') cyclePlayMode();
    });
    npEl.querySelector('[data-np="wave"]').addEventListener('click', function () {
      applyMusicAmbient(!musicAmbientOn);
    });
    npEl.querySelector('[data-np="theme"]').addEventListener('click', function () {
      npThemeManual = true;
      npTheme = npTheme === 'night' ? 'day' : 'night'; npSetTheme();
    });
    npEl.querySelector('[data-np="focus"]').addEventListener('click', function () {
      npCompact = !npCompact;
      npEl.classList.toggle('is-focus', npCompact);
      this.setAttribute('aria-pressed', String(npCompact));
      this.setAttribute('aria-label', npCompact ? '退出纯净模式' : '切换纯净模式');
      this.querySelector('span').textContent = npCompact ? '还原' : '纯净';
      npActive = -2; npTick();
    });
    npEl.querySelector('.np-list-toggle').addEventListener('click', function () { npToggleQueue(!npEl.classList.contains('queue-on')); });
    npEl.querySelector('[data-np="queue-close"]').addEventListener('click', function () { npToggleQueue(false); });
    npEl.querySelector('.np-drawer-shade').addEventListener('click', function () { npToggleQueue(false); });
    npQueue.addEventListener('click', function (e) {
      var row = e.target.closest('[data-track]'); if (!row) return;
      npWakeAudio(); load(Number(row.dataset.track), true); npToggleQueue(false); npPlay.focus();
    });
    npFollow.addEventListener('click', resumeLyricFollow);
    npLyrics.addEventListener('wheel', holdLyricFollow, { passive: true });
    npLyrics.addEventListener('touchmove', holdLyricFollow, { passive: true });
    npLyrics.addEventListener('keydown', function (e) {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) holdLyricFollow();
    });
    npTrack.addEventListener('click', function (e) {
      var line = e.target.closest('[data-time]'); if (!line || !audio) return;
      npWakeAudio();
      if (audio.readyState < 1) pendingSeek = Number(line.dataset.time);
      else audio.currentTime = Number(line.dataset.time);
      playCurrent();
      resumeLyricFollow();
    });
    npEl.querySelector('.np-volume input').value = audio ? audio.volume : 1;
    npEl.querySelector('.np-volume input').addEventListener('input', function () {
      if (!audio) return; audio.volume = Number(this.value); audio.muted = false; npVolumeIcon();
    });
    npEl.querySelector('.np-mute').addEventListener('click', function () {
      if (!audio) return; audio.muted = !audio.muted; npVolumeIcon();
    });
    if (audio) audio.addEventListener('volumechange', npVolumeIcon);
    npResize = new ResizeObserver(function () { npActive = -2; if (npOpen) npTick(); });
    npResize.observe(npLyrics);
    bindTimeline(npBar); npSetTheme(); applyMusicAmbient(musicAmbientOn);
    return npEl;
  }

  function npSetTheme() {
    npEl.dataset.mood = npTheme;
    var b = npEl.querySelector('[data-np="theme"]');
    b.innerHTML = (npTheme === 'night' ? NP_ICONS.sun : NP_ICONS.moon) + '<span>' + (npTheme === 'night' ? '清晨' : '暖夜') + '</span>';
    b.setAttribute('aria-label', npTheme === 'night' ? '切换清晨配色' : '切换暖夜配色');
  }
  function npVolumeIcon() {
    if (!npEl || !audio) return;
    var b = npEl.querySelector('.np-mute');
    var muted = audio.muted || !audio.volume;
    b.innerHTML = muted ? NP_ICONS.muted : NP_ICONS.volume;
    b.setAttribute('aria-label', muted ? '取消静音' : '静音');
    npEl.querySelector('.np-volume input').value = audio.muted ? 0 : audio.volume;
  }
  function npToggleQueue(on) {
    npEl.classList.toggle('queue-on', on);
    npEl.querySelector('.np-drawer').inert = !on;
    npEl.querySelector('.np-drawer-shade').hidden = !on;
    npEl.querySelector('.np-list-toggle').setAttribute('aria-expanded', String(on));
    if (on) {
      npRenderQueue(); npEl.querySelector('[data-np="queue-close"]').focus();
      var current = npQueue.querySelector('.is-current'); if (current) current.scrollIntoView({ block: 'nearest' });
    } else npEl.querySelector('.np-list-toggle').focus();
  }
  function npRenderQueue() {
    var key = playlist.map(trackKey).join('\n') + ':' + index;
    if (key === npQueueKey) return; npQueueKey = key;
    npQueue.replaceChildren();
    playlist.forEach(function (p, i) {
      var b = document.createElement('button'); b.type = 'button';
      b.className = 'np-queue-item' + (i === index ? ' is-current' : ''); b.dataset.track = i;
      var n = document.createElement('span'); n.className = 'np-queue-num'; n.textContent = String(i + 1).padStart(2, '0');
      var content = document.createElement('span'); content.className = 'np-queue-title';
      var title = document.createElement('strong'); title.textContent = p.title;
      var author = document.createElement('small'); author.textContent = p.author;
      content.append(title, author); b.append(n, content);
      if (i === index) { var state = document.createElement('span'); state.className = 'np-queue-current'; state.textContent = '当前'; b.appendChild(state); }
      npQueue.appendChild(b);
    });
    npEl.querySelector('.np-count').textContent = playlist.length;
    npEl.querySelector('.np-drawer-count').textContent = playlist.length;
  }

  // 手动浏览时只更新高亮，停止滚动四秒后恢复跟随。暂停期间允许一直浏览。
  var followTimer = 0;
  function holdLyricFollow() {
    if (!npOpen || !lyric.lines.length || lyric.pure) return;
    npFollow.hidden = false;
    clearTimeout(followTimer);
    followTimer = setTimeout(function () {
      if (npOpen && !audio.paused) resumeLyricFollow();
    }, 4000);
  }
  function resumeLyricFollow() {
    clearTimeout(followTimer);
    npFollow.hidden = true;
    npActive = -2;
    if (npOpen) npTick();
  }

  function openNp() {
    if (npOpen) return;
    npFollowTheme();
    npFocusFrom = document.activeElement; buildNp(); npOpen = true;
    npEl.inert = false; npEl.setAttribute('aria-hidden', 'false');
    npEl.scrollLeft = 0; npEl.scrollTop = 0;
    document.body.classList.add('np-on'); npEl.classList.add('is-on');
    if (audio && !audio.src && playlist[index]) {
      load(index, false, pendingSeek);
      audio.preload = 'metadata';
      audio.load();
    }
    /* Opening the overlay never calls play: autoplay and the shared player stay intact. */
    npActive = -2; npSync(); npPlay.focus({ preventScroll: true });
    if (initSpectrum() && actx.state === 'suspended') {
      actx.resume().catch(function () {});
    }
    syncProgressLoop();
    syncNpLoops();
    syncWaveLoop();
  }
  function closeNp() {
    if (!npOpen) return;
    if (npEl.classList.contains('queue-on')) npToggleQueue(false);
    npOpen = false; npEl.inert = true;
    clearTimeout(followTimer); npFollow.hidden = true;
    document.body.classList.remove('np-on'); npEl.classList.remove('is-on');
    npEl.setAttribute('aria-hidden', 'true');
    syncLineLight(currentPosition());
    syncProgressLoop();
    syncNpLoops();
    syncWaveLoop();
    if (npFocusFrom && npFocusFrom.isConnected) npFocusFrom.focus({ preventScroll: true });
  }
  function npSync() {
    if (!npEl) return;
    var p = stageItem();
    npEl.querySelector('.np-cadence').textContent = p ? p.cadence.label : '';
    var pic = p ? p.pic : (coverImg && coverImg.getAttribute('src') || '');
    npTitle.textContent = p ? p.title : (titleEl.textContent || '未在播放');
    npArtist.textContent = p ? p.author : artistEl.textContent;
    npTitle.title = npTitle.textContent; npArtist.title = npArtist.textContent;
    if (pic) {
      if (npCoverRaw !== pic) {
        npCoverRaw = pic;
        setCover(npImg, pic, function (raw) {
          npBg.style.backgroundImage = 'url("' + raw.replace(/["\\\n\r]/g, '') + '")';
        });
        npImg.style.visibility = '';
        npBg.style.backgroundImage = 'url("' + coverUrl(pic).replace(/["\\\n\r]/g, '') + '")';
        npSwapIn();
      }
    } else {
      npCoverRaw = '';
      npImg.removeAttribute('src'); npImg.style.visibility = 'hidden'; npBg.style.backgroundImage = '';
    }
    var coverForHash = coverUrl(pic);
    if (coverForHash !== npAccentFor) {
      npAccentFor = coverForHash;
      npAccentColor = '#d5af89';
      if (coverForHash) pickAccent(coverForHash);
    }
    npEl.style.setProperty('--np-accent', npAccentColor);
    npRenderQueue(); npTick(); npSyncPlayIcon();
  }
  function npTick() {
    if (!npEl || !npOpen) return;
    var dur = currentDuration(), cur = currentPosition();
    var pct = dur ? Math.min(100, cur / dur * 100) : 0;
    npFill.style.width = pct + '%'; npDot.style.left = pct + '%';
    npCur.textContent = fmtTime(cur); npDur.textContent = fmtTime(dur);
    var sec = Math.floor(cur);
    if (npBar.getAttribute('aria-valuenow') !== String(sec) ||
        npBar.getAttribute('aria-valuemax') !== String(Math.floor(dur))) {
      npBar.setAttribute('aria-valuemax', String(Math.floor(dur)));
      npBar.setAttribute('aria-valuenow', String(sec));
      npBar.setAttribute('aria-valuetext', fmtTime(cur) + ' / ' + fmtTime(dur));
    }
    npSyncLyrics(cur);
  }
  function npSyncPlayIcon() {
    if (!npEl) return;
    var on = !!(audio && !audio.paused);
    npEl.classList.toggle('is-paused', !on);
    /* 动态效果全靠这两个类：is-playing 启动动画，is-paused 冻住它们 */
    npEl.classList.toggle('is-playing', on);
    npPlay.innerHTML = on || recovery ? ICONS.pause : ICONS.play;
    npPlay.setAttribute('aria-label', on || recovery ? '暂停' : '播放');
    npPlay.title = recovery ? '正在重试，点击暂停' : npPlay.getAttribute('aria-label');
  }
  function npSyncLyrics(t) {
    var key = lyric.key + ':' + !!lyric.ready + ':' + lyric.lines.length + ':' + !!lyric.failed + ':' + !!lyric.verbatim;
    if (key !== npLyricKey) {
      npLyricKey = key; npActive = -2; npWordCache = null; npWordSpan = null; npWordIdx = -1; npTrack.replaceChildren();
      clearTimeout(followTimer); npFollow.hidden = true;
      if (!lyric.ready || !lyric.lines.length || lyric.pure) {
        var empty = document.createElement('div'); empty.className = 'np-lyric-empty';
        var title = document.createElement('strong'), subtitle = document.createElement('span');
        title.textContent = !lyric.ready ? '歌词正慢慢到来' : lyric.failed ? '暂时没取到歌词' : '把时间交给旋律';
        subtitle.textContent = lyric.failed ? '播放不受影响' : lyricStatus();
        empty.append(title, subtitle); npTrack.appendChild(empty);
        npEl.classList.add('no-lyrics'); npLyrics.scrollTop = 0; return;
      }
      npEl.classList.remove('no-lyrics');
      lyric.lines.forEach(function (line, i) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'np-line'; b.dataset.time = line.t;
        var text = document.createElement('span'); text.className = 'np-line-text'; text.textContent = line.text; b.appendChild(text);
        var tr = transAt(line.t);
        if (tr) { var small = document.createElement('small'); small.textContent = tr; b.appendChild(small); }
        npTrack.appendChild(b);
      });
    }
    if (!lyric.ready || !lyric.lines.length || lyric.pure) return;
    var lo = 0, hi = lyric.lines.length - 1, idx = -1;
    while (lo <= hi) { var mid = (lo + hi) >> 1; if (lyric.lines[mid].t <= t) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    if (idx !== npActive) {
      var old = npActive; npActive = idx;
      if (npWordSpan && npWordIdx >= 0 && lyric.lines[npWordIdx]) {
        npWordSpan.textContent = lyric.lines[npWordIdx].text;
      }
      npWordCache = null; npWordSpan = null; npWordIdx = -1;
      var active = Math.max(0, idx), children = npTrack.children;
      for (var i = 0; i < children.length; i++) {
        children[i].classList.toggle('is-active', i === idx);
        children[i].classList.toggle('is-near', Math.abs(i - active) === 1);
        children[i].classList.toggle('is-far', Math.abs(i - active) > 1);
        children[i].tabIndex = Math.abs(i - active) <= 1 ? 0 : -1;
        if (i === idx) children[i].setAttribute('aria-current', 'true'); else children[i].removeAttribute('aria-current');
      }
      if (idx >= 0 && !reduceLyrics.matches && children[idx] && lyric.lines[idx] && lyric.lines[idx].words && lyric.lines[idx].words.length) {
        var span = children[idx].querySelector('.np-line-text');
        if (span) {
          npWordSpan = span;
          npWordIdx = idx;
          npWordCache = mountWords(span, lyric.lines[idx].words);
        }
      }
      var target = children[active];
      if (target && npFollow.hidden) {
        var smooth = old >= 0 && idx === old + 1 && !reduceLyrics.matches;
        npLyrics.scrollTo({
          top: target.offsetTop + target.offsetHeight / 2 - npLyrics.clientHeight / 2,
          behavior: smooth ? 'smooth' : 'instant'
        });
      }
    }
    if (npWordCache && npWordIdx >= 0 && lyric.lines[npWordIdx]) {
      updateWords(npWordCache, lyric.lines[npWordIdx].words, t);
    }
  }

  function initSpectrum() {
    if (actx) return !!analyser;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !audio) return false;

    try {
      actx = new AC();
      var src = actx.createMediaElementSource(audio);
      /* 先接回扬声器再谈分析。顺序反过来的话，analyser 那步万一抛了，
         声音就永远出不来，用户只会觉得「点了没声」 */
      src.connect(actx.destination);
      analyser = actx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.82;
      analyser.minDecibels = -82;
      analyser.maxDecibels = -16;
      src.connect(analyser);
      freqData = new Uint8Array(analyser.frequencyBinCount);
      return true;
    } catch (e) {
      console.warn('[music] 频谱起不来，退回静态背景', e);
      analyser = null;
      freqData = null;
      return false;
    }
  }

  function drawSpecFrame() {
    if (!analyser || !npSpec || !npOpen) return;

    var c = npSpec;
    var w = c.clientWidth;
    var h = c.clientHeight;
    if (!w || !h) return;

    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var cw = Math.round(w * dpr);
    var ch = Math.round(h * dpr);
    if (c.width !== cw || c.height !== ch) {
      c.width = cw;
      c.height = ch;
    }

    var ctx = c.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);

    analyser.getByteFrequencyData(freqData);

    var bars = 64;
    /* 只取前 60% 的频段。后面全是高频噪声，人耳听不出，画出来只是毛刺 */
    var span = Math.floor(freqData.length * 0.6);
    var step = Math.max(1, Math.floor(span / bars));
    var bw = cw / bars;

    ctx.fillStyle = npTheme === 'day' ? '#897153' : npAccentColor;
    for (var i = 0; i < bars; i++) {
      var sum = 0;
      for (var k = 0; k < step; k++) sum += freqData[i * step + k];
      var v = sum / step / 255;
      /* 开方压动态范围：不然安静段落全贴底、副歌又全顶满 */
      v = Math.sqrt(v);
      /* 右侧衰减，像一条从左往右淡出的光带 */
      v *= 1 - (i / bars) * 0.5;

      var bh = Math.max(1.5, v * ch * 0.86);
      ctx.globalAlpha = 0.35 + v * 0.55;
      ctx.fillRect(i * bw + bw * 0.2, ch - bh, bw * 0.6, bh);
    }
    ctx.globalAlpha = 1;
  }

  function specLoop() {
    specRaf = 0;
    if (!npOpen || document.hidden || !analyser || !audio || audio.paused) return;
    drawSpecFrame();
    specRaf = requestAnimationFrame(specLoop);
  }

  function specStop() {
    if (specRaf) { cancelAnimationFrame(specRaf); specRaf = 0; }
  }

  /* ---------- 沉浸页的动态效果 ---------- */

  /* 切歌转场：换封面、换曲名的那一下，轻轻浮起再落定。
     重播同一个 class 需要先移除并强制一次回流，否则第二次不触发。 */
  function npSwapIn() {
    if (!npEl) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    npEl.classList.remove('is-swapping');
    void npEl.offsetWidth;
    npEl.classList.add('is-swapping');
    if (npSwapping) clearTimeout(npSwapping);
    npSwapping = setTimeout(function () {
      if (npEl) npEl.classList.remove('is-swapping');
      npSwapping = 0;
    }, 560);
  }

  /* 浮尘：播放时缓缓上浮的光点。参数刻意小——它是氛围，不是主角。
     暂停时停在原位（仍绘制，只是不推进），切歌不重排。 */
  var DUST_COUNT = 44;
  function dustSeed() {
    if (!npEl) return;
    var w = npEl.clientWidth || 1, h = npEl.clientHeight || 1;
    dustDots = [];
    for (var i = 0; i < DUST_COUNT; i++) {
      dustDots.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: 0.5 + Math.random() * 1.1,
        v: 0.05 + Math.random() * 0.15,          /* px / ms */
        phase: Math.random() * Math.PI * 2,
        amp: 0.6 + Math.random() * 1.4,          /* 左右摆动的幅度 */
        a: 0.16 + Math.random() * 0.38
      });
    }
  }
  function dustResize() {
    if (!npDust || !dustCtx || !npEl) return false;
    var w = npEl.clientWidth, h = npEl.clientHeight;
    if (!w || !h) return false;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (npDust.width !== cw || npDust.height !== ch) {
      npDust.width = cw; npDust.height = ch;
      dustCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dustSeed();
    }
    return true;
  }
  function dustCanDraw() {
    if (!npDust || !dustCtx || !musicAmbientOn) return false;
    /* 手机上不画：屏幕小、电池贵，那里留给歌词 */
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    if (window.matchMedia('(max-width: 700px)').matches) return false;
    return true;
  }
  function dustDraw(dt, playing) {
    if (!dustResize()) return;
    var w = npDust.clientWidth, h = npDust.clientHeight;
    var color = npTheme === 'day' ? '#5e88b8' : (npAccentColor || '#c8dcf8');
    dustCtx.clearRect(0, 0, w, h);
    dustCtx.fillStyle = color;
    for (var i = 0; i < dustDots.length; i++) {
      var d = dustDots[i];
      if (playing) {
        d.y -= d.v * dt;
        d.phase += dt * 0.0009;
        if (d.y < -8) { d.y = h + 8; d.x = Math.random() * w; }
      }
      var x = d.x + Math.sin(d.phase) * d.amp * 7;
      /* 上下边缘淡出，别在半空突然出现或消失 */
      var edge = Math.min(1, Math.min(d.y + 10, h - d.y) / 70);
      dustCtx.globalAlpha = d.a * Math.max(0, edge);
      dustCtx.beginPath();
      dustCtx.arc(x, d.y, d.r, 0, Math.PI * 2);
      dustCtx.fill();
    }
    dustCtx.globalAlpha = 1;
  }
  function dustStart() {
    if (dustRaf || !dustCanDraw()) return;
    dustLast = 0;
    dustRaf = requestAnimationFrame(dustLoop);
  }
  function dustStop() {
    if (dustRaf) { cancelAnimationFrame(dustRaf); dustRaf = 0; }
  }
  function dustLoop(ts) {
    dustRaf = 0;
    if (!npOpen || document.hidden || !audio || audio.paused) return;
    var dt = dustLast ? Math.min(48, ts - dustLast) : 16;
    dustLast = ts;
    dustDraw(dt, true);
    dustRaf = requestAnimationFrame(dustLoop);
  }
  function syncNpLoops() {
    if (!npOpen || document.hidden) {
      specStop();
      dustStop();
      return;
    }
    var playing = !!(audio && !audio.paused);
    if (playing) {
      if (analyser && !specRaf) specRaf = requestAnimationFrame(specLoop);
      dustStart();
    } else {
      specStop();
      dustStop();
      /* 暂停时绘一帧静止画布后即停帧，避免 rAF 60fps 空转 */
      if (analyser) drawSpecFrame();
      if (dustCanDraw()) dustDraw(0, false);
    }
  }

  /* 从封面里挑一个能当强调色的平均色 */
  function pickAccent(url) {
    var img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = function () {
      if (url !== npAccentFor) return;
      try {
        var c = document.createElement('canvas');
        c.width = 24;
        c.height = 24;
        var ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 24, 24);
        var d = ctx.getImageData(0, 0, 24, 24).data;

        var r = 0, g = 0, b = 0, n = 0;
        for (var i = 0; i < d.length; i += 4) {
          var lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
          /* 过黑过白的不算。它们在模糊背景里贡献的是灰，不是颜色，
             混进来会把主色拉脏 */
          if (lum < 34 || lum > 220) continue;
          r += d[i];
          g += d[i + 1];
          b += d[i + 2];
          n++;
        }
        if (!n) return;

        r = Math.round(r / n);
        g = Math.round(g / n);
        b = Math.round(b / n);

        /* 往白里提 34%：暗背景上的强调色得够亮才看得见 */
        r = Math.round(r + (255 - r) * 0.34);
        g = Math.round(g + (255 - g) * 0.34);
        b = Math.round(b + (255 - b) * 0.34);

        npAccentColor = 'rgb(' + r + ',' + g + ',' + b + ')';
        mpAccentRgb = r + ', ' + g + ', ' + b;
        if (npEl) npEl.style.setProperty('--np-accent', npAccentColor);
        if (mpAmbientEl) mpAmbientEl.style.setProperty('--mp-chroma-rgb', mpAccentRgb);
        if (pageEl) pageEl.style.setProperty('--mp-chroma-rgb', mpAccentRgb);
      } catch (e) {
        /* canvas 被污染就守着默认色，不影响播放 */
      }
    };
    img.src = url;
  }



  document.addEventListener('keydown', function (e) {
    if (!npOpen) {
      if (!pageEl || e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.code !== 'Space') return;
      if (e.target.isContentEditable || e.target.closest('button, a, input, select, textarea, [role="button"], [role="dialog"]')) return;
      e.preventDefault();
      if (!e.repeat) togglePlay();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (npEl.classList.contains('queue-on')) npToggleQueue(false); else closeNp(); return;
    }
    if (e.key === 'Tab') {
      var region = npEl.classList.contains('queue-on') ? npEl.querySelector('.np-drawer') : npEl;
      var list = Array.from(region.querySelectorAll('button:not([disabled]), input, [tabindex="0"]')).filter(function (n) { return n.tabIndex >= 0 && n.offsetParent && !n.closest('[inert]'); });
      if (!list.length) return;
      if (e.shiftKey && document.activeElement === list[0]) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === list[list.length - 1]) { e.preventDefault(); list[0].focus(); }
      return;
    }
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable || e.target === npBar) return;
    if (e.key === ' ' && tag === 'BUTTON') return; // native activation must not toggle twice
    if (e.repeat) return;
    npWakeAudio();
    if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
  });

  function syncRoute() {
    var onMusic = isMusicPage();
    document.body.classList.toggle('music-page', onMusic);
    if (mpAmbientRaf) { cancelAnimationFrame(mpAmbientRaf); mpAmbientRaf = 0; }
    if (onMusic) {
      ensurePlaylist();
      ensureMpAmbient();
      // PJAX 切换会把 #article-container 整个换掉，旧引用失效时重建
      if (!document.getElementById('music-page')) {
        pageEl = null;
        rowsEl = null;
        renderMusicPage();
      }
      if (mpAmbientEl && !mpAmbientEl.classList.contains('is-active')) {
        void mpAmbientEl.offsetWidth;
        mpAmbientRaf = requestAnimationFrame(function () {
          mpAmbientRaf = 0;
          if (mpAmbientEl && isMusicPage()) mpAmbientEl.classList.add('is-active');
        });
      }
      toggleOpen(true);
    } else {
      if (mpAmbientEl) mpAmbientEl.classList.remove('is-active');
      pageEl = null;
      rowsEl = null;
      mountLyric();
    }
    syncWaveLoop();
  }

  function init() {
    if (document.getElementById('music-dock')) return;
    try {
      var savedFont = localStorage.getItem(FONT_KEY);
      if (savedFont) musicFont = savedFont;
      var savedAmb = localStorage.getItem(AMBIENT_KEY);
      if (savedAmb === '0' || savedAmb === 'false') musicAmbientOn = false;
    } catch (e) {}
    applyMusicFont(musicFont);
    applyMusicAmbient(musicAmbientOn);
    build();
    bind();
    restorePos();
    initAudio();
    applySavedPl();
    syncRoute();
    if (!isMusicPage() && (readState(readSavedPl()) || readState())) restorePlaylistAfterLoad();

    /* 移动端切后台、桌面端关标签页，都不一定触发 pause，这里兜一次底 */
    window.addEventListener('pagehide', function () { saveState(true); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) saveState(true);
      syncProgressLoop();
      syncNpLoops();
      syncWaveLoop();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  document.addEventListener('pjax:complete', syncRoute);
})();
