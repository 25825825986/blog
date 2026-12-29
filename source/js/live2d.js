/* ── 看板娘 ────────────────────────────────────────────────────────────────
   右下角一个 Live2D 小人，点开能说话。人设走站里那份 skill 的访客版。

   几处刻意的选择：
   - 全部 DOM 由脚本创建，不改主题模板，也不改 layout.pug。
   - 首屏之后才加载，模型 1.8 MB + 引擎 770 KB，不能拖慢首屏。
   - 手机上先显示头像入口，点开时才加载模型。
   - 容器 pointer-events: none，只有人物躯干那一小块热区可点。
   ------------------------------------------------------------------------ */
(function () {
  'use strict';

  if (window.__l2dBooted) return;
  window.__l2dBooted = true;

  var CFG = {
    vendor: '/live2d/vendor/',
    model: '/live2d/models/feiyu/feiyu.model3.json',
    preview: '/live2d/models/feiyu/preview.webp',
    api: (window.__BLOG_API_BASE__ || '') + '/api/chat',
    delay: 2600,
    turns: 7
  };

  var shareHash = '#meet-fengyue';
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  var compact = window.matchMedia('(max-width: 768px), (max-height: 480px)');

  /* ── 站主身份 ──────────────────────────────────────────────────────

     在 URL 后面加 #l2d-owner=口令 认领一次，之后记在 localStorage。
     用 hash 不用 query：hash 不会发到服务器，也不会进访问日志。
     认领完立刻把 hash 抹掉，免得留在浏览器历史里。 */
  var OWNER_KEY = 'l2d-owner-v1';
  var ownerToken = '';

  (function readOwner() {
    var m = String(location.hash || '').match(/l2d-owner=([A-Za-z0-9_-]{8,64})/);
    if (m) {
      ownerToken = m[1];
      try { localStorage.setItem(OWNER_KEY, ownerToken); } catch (e) {}
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      return;
    }
    try { ownerToken = localStorage.getItem(OWNER_KEY) || ''; } catch (e) {}
  })();

  /* 访客标识：本地随机生成一个 v- 开头的 id，只用来让看板娘记得常客。
     不关联 IP、不跨设备，清掉 localStorage 就换一个新身份。 */
  var VISITOR_KEY = 'l2d-visitor-v1';
  var visitorId = '';
  (function readVisitor() {
    try {
      visitorId = localStorage.getItem(VISITOR_KEY) || '';
      if (/^v-[A-Za-z0-9_-]{8,40}$/.test(visitorId)) return;
      var arr = new Uint8Array(8);
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
      else for (var i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
      var hex = '';
      for (var k = 0; k < arr.length; k++) hex += ('0' + arr[k].toString(16)).slice(-2);
      visitorId = 'v-' + hex;
      localStorage.setItem(VISITOR_KEY, visitorId);
    } catch (e) { visitorId = ''; }
  })();

  /* 当前上下文，每次都带给后端。她要知道你在哪个页面、在听什么。 */
  function pageContext() {
    var song = '', playing = false;
    var mp = window.__mp;
    if (mp && mp.audio && mp.audio.src) {
      playing = !mp.audio.paused;
      var t = document.querySelector('.music-dock__title');
      song = t ? String(t.textContent || '').trim() : '';
    }
    return { page: location.pathname, song: song, playing: playing };
  }

  /* 执行一个工具调用。

     原生 function calling：后端把模型返回的 tool_calls 翻译成
     SSE 里的 event: act，这里只负责根据 name + args 做事。
     全部是浏览器里的可逆操作，服务端不执行任何东西。 */
  function runTool(name, args) {
    args = args || {};

    if (name === 'set_theme') {
      var mode = args.mode === 'light' ? 'light' : 'dark';
      var isDark = mode === 'dark';
      var current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
      var darkBtn = document.getElementById('darkmode');
      /* 走 Butterfly 原生切换与 saveToLocal（JSON + expiry），
         避免直接写裸字符串被 Butterfly 下次启动时 JSON.parse 失败删掉，
         也不额外挂 .dark 类导致后续手动切浅色时残留。 */
      if (darkBtn && current !== mode) {
        darkBtn.click();
      } else {
        if (window.btf && window.btf.activateDarkMode && window.btf.activateLightMode) {
          isDark ? window.btf.activateDarkMode() : window.btf.activateLightMode();
        } else {
          document.documentElement.setAttribute('data-theme', mode);
        }
        if (window.btf && window.btf.saveToLocal) {
          window.btf.saveToLocal.set('theme', mode, 2);
        } else {
          try {
            localStorage.setItem('theme', JSON.stringify({ value: mode, expiry: Date.now() + 2 * 86400000 }));
          } catch (e) {}
        }
      }
      return true;
    }

    if (name === 'control_music') {
      var mp = window.__mp;
      if (!mp || !mp.audio) return false;
      if (args.action === 'play') {
        if (mp.control) return !!mp.control('play');
        if (!mp.audio.src) return false;
        mp.audio.play().catch(function () {});
        return true;
      }
      if (args.action === 'pause') {
        if (mp.control) return !!mp.control('pause');
        mp.audio.pause();
        return true;
      }
      if (args.action === 'next' && mp.control) return !!mp.control('next');
      if (args.action === 'prev' && mp.control) return !!mp.control('prev');
      return false;
    }

    if (name === 'toggle_lyric') {
      var show = args.show !== false;
      if (window.__mp && window.__mp.control) {
        window.__mp.control('lyric', show);
      } else {
        document.body.classList.toggle('lyric-on', show);
      }
      return true;
    }

    if (name === 'reset_position') {
      try { localStorage.removeItem('l2d-pos-v1'); } catch (e) {}
      if (typeof setPos === 'function') setPos(0, 0, true);
      return true;
    }

    return false;
  }

  /* 流式渲染时把 [[ACT:xxx]] 截掉，别让标记在气泡里闪一下 */
  function stripAct(s) {
    var i = s.indexOf('[[');
    return i >= 0 ? s.slice(0, i) : s;
  }

  var LOG_KEY = 'l2d-log-v1';

  var STATE = {
    booting: false,
    ready: false,
    open: false,
    ambient: false,
    busy: false,
    speaking: false,
    interacted: false,
    history: []
  };

  /* 刷新后还留着上次聊到哪。关掉标签页就清 */
  STATE.history = loadLog();

  /* 被摸头的反应。轻一点，别一惊一乍：她只是被人顺手摸了一下。 */
  var PATS = [
    '嗯？怎么了',
    '头发要被你揉乱了',
    '唔，轻轻的呀',
    '都这么大了还摸头',
    '你手有点凉，多歇会儿',
    '我一直在这儿呢'
  ];

  var GREETINGS = [
    '来啦，坐会儿慢慢看',
    '嗯，我在这儿呢',
    '有想翻的文章，跟我说一声就行',
    '今天想看看什么，还是先听首歌'
  ];

  var el = {};
  var app = null;
  var model = null;
  var raf = 0;
  var anim = null;
  var lastReact = 0;
  var mix = {};        /* 参数 → 当前叠加量 */
  var lastTick = 0;
  var hover = 0;       /* 悬停强度 0..1，单独一条平滑曲线 */
  var hoverOn = false;
  var hoverTimer = 0;

  /* 拖动：pos 是「从右下角往左上偏多少」，永远 >= 0。
     不用 left/top，是因为容器本来就是 right:0; bottom:0，
     换成 left/top 还要在 resize 时重算；而 translate 不参与布局，
     拖的时候不会触发重排，气泡和热区作为 .l2d 的 absolute 子节点
     也会自动跟着走。 */
  var DRAG = { minDist: 4, key: 'l2d-pos-v1' };
  var pos = { x: 0, y: 0 };
  var drag = { on: false, id: 0, sx: 0, sy: 0, ox: 0, oy: 0,
               moved: false, justDragged: false };

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  /* ── 动作 ──────────────────────────────────────────────────────────────
     这套模型作者只给了表情，没有 motion 文件。本来可以自己写 motion3.json，
     但 pixi-live2d-display 一旦开始播 motion 就会跳过自动眨眼——她会一直
     瞪着不眨眼。所以动作直接在主循环里用缓动函数推参数：每帧写一次，
     Cubism 下一帧自己重置回默认值，互不干扰，眨眼照常。

     参数方向是实测出来的：AngleY 正 = 低头、负 = 抬头；AngleX 正 = 转向
     画面左侧；AngleZ 正 = 向左歪头。身体角度和手臂都是物理输出，写了也会
     被物理覆盖，所以只用头部和五官。 */
  function smooth(u, a, b) {
    if (u <= a) return 0;
    if (u >= b) return 1;
    var x = (u - a) / (b - a);
    return x * x * (3 - 2 * x);
  }

  function hold(u, a, b) {
    return smooth(u, 0, a) * (1 - smooth(u, b, 1));
  }

  var ANIMS = {
    /* 先转向访客，再眨眼。动作写入模型的差值，睁眼的默认值是 1。 */
    welcome: { dur: 1.65, fn: function (u) {
      var lean = hold(u, .28, .64);
      var wink = smooth(u, .21, .29) * (1 - smooth(u, .39, .48));
      return {
        ParamAngleZ: 9 * lean, ParamAngleY: -4 * lean,
        ParamBodyAngleZ: 3 * Math.sin(Math.PI * u),
        ParamEyeLOpen: -wink, ParamEyeSmile: .7 * lean,
        ParamMouthForm: .55 * lean, ParamBrowRY: .22 * lean
      };
    } },
    /* 点头：先快后慢地低一下 */
    nod: { dur: 1.05, fn: function (u) {
      var b = Math.sin(Math.PI * u);
      b = b * b;
      return { ParamAngleY: 15 * b, ParamAngleZ: -1.6 * b };
    } },

    /* 摇头：左右各一个来回，两头淡入淡出 */
    shake: { dur: 1.5, fn: function (u) {
      var env = Math.sin(Math.PI * u);
      var x = 13 * Math.sin(2 * Math.PI * 1.7 * u) * env;
      return { ParamAngleX: x, ParamAngleZ: -x * 0.18 };
    } },

    /* 歪头：抬起来停一会儿，眼睛跟着往左上瞟 */
    tilt: { dur: 2.6, fn: function (u) {
      var h = hold(u, 0.16, 0.78);
      return {
        ParamAngleZ: 16 * h,
        ParamAngleX: 3.5 * h,
        ParamEyeBallY: 0.32 * h,
        ParamEyeBallX: -0.2 * h,
        ParamBrowLY: 0.22 * h
      };
    } },

    /* 思考：歪头 + 眼睛往右上 + 抿嘴 */
    think: { dur: 2.8, fn: function (u) {
      var h = hold(u, 0.14, 0.82);
      return {
        ParamAngleZ: 10 * h,
        ParamAngleY: -4.5 * h,
        ParamEyeBallY: 0.5 * h,
        ParamEyeBallX: 0.3 * h,
        ParamBrowLY: 0.3 * h,
        ParamBrowRY: 0.3 * h,
        ParamMouthForm: 0.2 * h
      };
    } },

    /* 惊讶：抬头、张嘴、挑眉，带一点抖 */
    surprise: { dur: 1.0, fn: function (u) {
      var b = Math.sin(Math.PI * Math.pow(u, 0.72));
      return {
        ParamAngleY: -11 * b,
        ParamAngleZ: 2.2 * Math.sin(4 * Math.PI * u) * b,
        ParamMouthOpenY: 0.5 * b,
        ParamBrowLY: 0.85 * b,
        ParamBrowRY: 0.85 * b
      };
    } },

    /* 打盹：慢慢低头闭眼，最后惊醒抬头 */
    sleepy: { dur: 3.6, fn: function (u) {
      var wake = smooth(u, 0.84, 0.94);
      var k = smooth(u, 0.06, 0.42) * (1 - wake);
      var shut = smooth(u, 0.3, 0.5) * (1 - smooth(u, 0.86, 0.93));
      return {
        ParamAngleY: 13 * k,
        ParamAngleZ: 5 * k,
        ParamEyeLOpen: -0.94 * shut,
        ParamEyeROpen: -0.94 * shut,
        ParamMouthOpenY: 0.12 * shut
      };
    } },

    /* 开心：闭眼笑，微微抬头 */
    happy: { dur: 1.5, fn: function (u) {
      var b = Math.sin(Math.PI * u);
      var e = Math.min(1, b * 1.6);
      return {
        ParamAngleY: -5 * b,
        ParamEyeSmile: 0.9 * e,
        ParamEyeLOpen: -0.9 * e,
        ParamEyeROpen: -0.9 * e,
        ParamMouthOpenY: 0.22 * b,
        ParamMouthForm: 0.55 * b
      };
    } },

    /* 瞽一眼：眼球先过去，头慢半拍跟上，眼睛先收回来 */
    glance: { dur: 2.2, fn: function (u) {
      var eye = smooth(u, 0.02, 0.16) * (1 - smooth(u, 0.70, 0.86));
      var head = smooth(u, 0.16, 0.44) * (1 - smooth(u, 0.74, 0.96));
      return {
        ParamEyeBallX: -0.72 * eye,
        ParamEyeBallY: 0.2 * eye,
        ParamAngleX: -12 * head,
        ParamAngleY: -3 * head,
        ParamAngleZ: 3 * head
      };
    } },

    /* 叹气：低头、眼睛半闭、嘴角往下、眉毛内侧压 */
    sigh: { dur: 3.0, fn: function (u) {
      var h = hold(u, 0.20, 0.70);
      return {
        ParamAngleY: 11 * h,
        ParamAngleZ: -3.5 * h,
        ParamEyeLOpen: -h,
        ParamEyeROpen: -h,
        ParamMouthForm: -0.55 * h,
        ParamBrowLAngle: 0.3 * h,
        ParamBrowRAngle: 0.3 * h,
        ParamBrowLY: -0.2 * h,
        ParamBrowRY: -0.2 * h
      };
    } },

    /* 鼓嘴：把头别开、嘴角往下拉、眼睛耷下来 */
    pout: { dur: 2.6, fn: function (u) {
      var h = hold(u, 0.14, 0.80);
      return {
        ParamAngleX: 14 * h,
        ParamAngleY: 3 * h,
        ParamAngleZ: 6 * h,
        ParamMouthForm: -0.8 * h,
        ParamMouthX: 0.35 * h,
        ParamBrowLY: -0.35 * h,
        ParamBrowRY: -0.35 * h
      };
    } },

    /* 吓一跳：猛地抬头、挑眉、张嘴，然后带一点抖地回落 */
    startle: { dur: 0.9, fn: function (u) {
      var env = u < 0.14 ? u / 0.14 : Math.pow(1 - (u - 0.14) / 0.86, 2);
      return {
        ParamAngleY: -18 * env,
        ParamAngleZ: 4.5 * Math.sin(7 * Math.PI * u) * env,
        ParamMouthOpenY: 0.45 * env,
        ParamBrowLY: 1 * env,
        ParamBrowRY: 1 * env
      };
    } },

    /* 害羞：低头别开脸、脸红、眼神往下躲 */
    shy: { dur: 3.0, fn: function (u) {
      var h = hold(u, 0.18, 0.78);
      return {
        ParamAngleY: 8 * h,
        ParamAngleX: -11 * h,
        ParamAngleZ: 7 * h,
        ParamEyeBallX: -0.5 * h,
        ParamEyeBallY: -0.3 * h,
        PARAM_EXP4: h,
        ParamMouthForm: 0.35 * h,
        ParamBrowLY: 0.2 * h,
        ParamBrowRY: 0.2 * h
      };
    } },

    /* 打哈欠：仰头、闭眼、张大嘴 */
    yawn: { dur: 3.4, fn: function (u) {
      var open = smooth(u, 0.10, 0.30) * (1 - smooth(u, 0.72, 0.86));
      var shut = smooth(u, 0.14, 0.34) * (1 - smooth(u, 0.74, 0.88));
      return {
        ParamAngleY: -13 * open,
        ParamAngleZ: 3 * open,
        ParamEyeLOpen: -shut,
        ParamEyeROpen: -shut,
        ParamMouthOpenY: 0.8 * open,
        ParamBrowLY: 0.45 * open,
        ParamBrowRY: 0.45 * open
      };
    } },

    /* 伸懒腰：仰头闭眼、眉毛抬起，末尾轻轻一抖 */
    stretch: { dur: 3.2, fn: function (u) {
      var h = hold(u, 0.18, 0.78);
      var shiver = Math.sin(14 * Math.PI * u) * hold(u, 0.72, 0.92) * 0.9;
      return {
        ParamAngleY: -13 * h,
        ParamAngleZ: 3.5 * h + shiver,
        ParamEyeLOpen: -0.96 * h,
        ParamEyeROpen: -0.96 * h,
        ParamMouthForm: 0.35 * h,
        ParamBrowLY: 0.5 * h,
        ParamBrowRY: 0.5 * h
      };
    } },

    /* 东张西望：头先往左，停一下，再往右，眼神比头快半拍 */
    lookAround: { dur: 3.8, fn: function (u) {
      var left = hold(u, 0.10, 0.42);
      var right = hold(u, 0.50, 0.86);
      var look = right - left;
      var eyeLead = hold(u, 0.04, 0.34) - hold(u, 0.44, 0.80);
      return {
        ParamAngleX: 15 * look,
        ParamAngleZ: 2.2 * look,
        ParamEyeBallX: -0.55 * look + 0.12 * eyeLead,
        ParamBrowLY: 0.18 * Math.abs(look),
        ParamBrowRY: 0.18 * Math.abs(look)
      };
    } },

    /* 哼歌：跟着拍子轻轻点头，眼睛弯起来，嘴微张 */
    hum: { dur: 3.6, fn: function (u) {
      var env = Math.sin(Math.PI * u);
      var beat = Math.sin(2 * Math.PI * 3.2 * u);
      return {
        ParamAngleY: 3.2 * beat * env,
        ParamAngleZ: 2.6 * Math.sin(2 * Math.PI * 1.6 * u) * env,
        ParamEyeSmile: 0.55 * env,
        ParamMouthForm: 0.5 * env,
        ParamMouthOpenY: (0.16 + 0.1 * Math.abs(beat)) * env
      };
    } },

    /* 偷看：低着头，眼睛从下往上看你，一边眉毛挑起来 */
    peek: { dur: 2.8, fn: function (u) {
      var h = hold(u, 0.16, 0.82);
      return {
        ParamAngleY: 9 * h,
        ParamAngleX: 7 * h,
        ParamAngleZ: -4 * h,
        ParamEyeBallY: 0.45 * h,
        ParamEyeBallX: -0.35 * h,
        ParamBrowLY: 0.42 * h,
        ParamMouthForm: -0.15 * h
      };
    } },

    /* 慢慢摇：放松地左右晃，眼睛带着笑 */
    sway: { dur: 3.4, fn: function (u) {
      var env = Math.sin(Math.PI * u);
      var w = Math.sin(2 * Math.PI * 1.2 * u);
      return {
        ParamAngleZ: 6.5 * w * env,
        ParamAngleX: 3 * w * env,
        ParamEyeSmile: 0.35 * env,
        ParamMouthForm: 0.3 * env,
        ParamEyeBallY: 0.12 * env
      };
    } },

    /* 笑眯眼：《》眼 + 嘴角上扬，头轻轻一歪 */
    squint: { dur: 1.6, fn: function (u) {
      var b = Math.sin(Math.PI * u);
      var e = Math.min(1, b * 1.5);
      return {
        PARAM_EXP5: -0.9 * e,
        ParamEyeSmile: 0.7 * e,
        ParamAngleY: -3 * b,
        ParamAngleZ: 5 * b,
        ParamMouthForm: 0.65 * b
      };
    } },

    /* 瞪大眼：O_O 眼 + 挑眉 + 微微抬头 */
    wide: { dur: 1.3, fn: function (u) {
      var b = Math.sin(Math.PI * Math.pow(u, 0.75));
      return {
        PARAM_EXP5: 0.9 * b,
        ParamBrowLY: 0.75 * b,
        ParamBrowRY: 0.75 * b,
        ParamAngleY: -5 * b,
        ParamMouthOpenY: 0.22 * b
      };
    } },

    /* 晕乎乎：X_X 眼、头左右晃，嘴角耷拉 */
    dizzy: { dur: 2.2, fn: function (u) {
      var env = Math.sin(Math.PI * u);
      var w = Math.sin(2 * Math.PI * 2.6 * u);
      return {
        PARAM_EXP6: 0.95 * env,
        ParamAngleZ: 9 * w * env,
        ParamAngleX: 4 * w * env,
        ParamMouthForm: -0.45 * env,
        ParamBrowLY: -0.25 * env,
        ParamBrowRY: -0.25 * env
      };
    } },

    /* 无语脸黑：脸黑一下 + 别开头 */
    annoyed: { dur: 2.4, fn: function (u) {
      var h = hold(u, 0.16, 0.78);
      return {
        PARAM_EXP3: 0.8 * h,
        ParamAngleX: 11 * h,
        ParamAngleY: 4 * h,
        ParamMouthForm: -0.55 * h,
        ParamBrowLY: -0.3 * h,
        ParamBrowRY: -0.3 * h
      };
    } },

    /* 打瞌睡流口水：头一点一点，眼睛闭着，嘴角挂一点 */
    drool: { dur: 4.2, fn: function (u) {
      var h = hold(u, 0.12, 0.86);
      var nod = Math.sin(2 * Math.PI * 2 * u);
      return {
        PARAM_EXP7: 0.85 * h,
        ParamAngleY: 11 * h + 3 * nod * h,
        ParamAngleZ: 4 * h,
        ParamEyeLOpen: -0.95 * h,
        ParamEyeROpen: -0.95 * h,
        ParamMouthOpenY: 0.12 * h
      };
    } }
  };

  /* 点她的时候随机挑一个。nod / tilt / glance 权重高一点，太爱演反而吵。 */
  var REACTIONS = [
    'nod', 'nod', 'nod', 'tilt', 'tilt', 'glance', 'glance',
    'shake', 'sigh', 'pout', 'surprise', 'startle', 'shy', 'yawn', 'happy', 'sleepy',
    'squint', 'wide', 'dizzy', 'annoyed'
  ];
  var lastReaction = '';

  function react(name) {
    var a = ANIMS[name];
    if (!a || reduced.matches) return;
    lastReact = Date.now();
    anim = { t0: performance.now(), dur: a.dur * 1000, fn: a.fn };
  }

  function reactRandom() {
    var n = pick(REACTIONS);
    if (n === lastReaction) n = pick(REACTIONS);
    lastReaction = n;
    react(n);
  }

  /* 没人理她的时候，隔十几二十秒自己动一下，像 Hiyori 那几段循环待机。
     不常驻：常驻会一直压着光标跟随，鼠标一动她就僵在那里。 */
  var QUIET = [
    'glance', 'glance', 'sigh', 'tilt', 'tilt', 'yawn', 'pout',
    'lookAround', 'lookAround', 'hum', 'sway', 'peek', 'stretch',
    'squint', 'drool'
  ];
  var idleTimer = 0;

  function scheduleIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () {
      if (STATE.ready && !document.hidden && !STATE.open && !STATE.busy && !el.root.classList.contains('is-parked') && !anim && Date.now() - lastReact > 6000) {
        react(pick(QUIET));
      }
      scheduleIdle();
    }, 11000 + Math.random() * 13000);
  }

  var scriptCache = {};
  var domGlobalBound = false;
  var modelGlobalBound = false;
  var bootRetried = false;

  /* 站点是静态托管的：部署换成新的那一刻，或者网络抖一下，
     某个脚本就可能拿不到。以前一次失败就永久停在「转圈 + 触发按钮」，
     得手动点一下才恢复。这里退避重试一次，带个查询串绕开失败缓存。 */
  function loadScript(src, attempt) {
    attempt = attempt || 0;
    var key = attempt ? src + '#' + attempt : src;
    if (scriptCache[key]) return scriptCache[key];

    scriptCache[key] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = attempt ? src + '?r=' + attempt : src;
      s.async = false;
      s.onload = function () {
        if (attempt) scriptCache[src] = scriptCache[key];
        resolve();
      };
      s.onerror = function () {
        s.remove();
        delete scriptCache[key];
        if (attempt < 1) {
          setTimeout(function () {
            loadScript(src, attempt + 1).then(resolve, reject);
          }, 700);
          return;
        }
        reject(new Error('脚本加载失败 ' + src));
      };
      document.head.appendChild(s);
    });
    return scriptCache[key];
  }

  var previewTries = 0;

  /* 静态图同样会被瞬时 404 打到。失败就退避重试几次；
     最终仍失败则清掉 src —— 让那块地方空着，也别留一个破损图标。 */
  function loadPreview() {
    var img = el.preview;
    if (!img) return;

    img.onerror = function () {
      if (previewTries >= 3) {
        img.onerror = null;
        img.removeAttribute('src');
        return;
      }
      previewTries++;
      var wait = previewTries === 1 ? 700 : (previewTries === 2 ? 2000 : 5000);
      setTimeout(function () {
        img.src = CFG.preview + '?r=' + previewTries;
      }, wait);
    };

    if (!img.getAttribute('src')) img.src = CFG.preview;
  }

  function debounce(fn, ms) {
    var t = 0;
    return function () {
      clearTimeout(t);
      t = setTimeout(fn, ms);
    };
  }

  /* 她得知道自己在哪一页。pjax 换页后 location 会变，所以每次现算。 */
  function contextLine() {
    var title = (document.title || '').split('|')[0].trim();
    var path = location.pathname;
    if (path.indexOf('/post/') === 0 && title) {
      return '《' + title + '》，不急，慢慢看就好';
    }
    if (path.indexOf('/music') === 0) return pageContext().playing ? '这首听着还合耳吗' : '放首歌吧，我陪你听一会儿';
    if (path.indexOf('/archives') === 0) return '以前的都在这儿了，按时间收好的';
    if (path === '/' || path === '/index.html') return ownerToken ? '过来啦，先歇会儿，还是看点什么' : '我是风月，过来坐会儿吧，看篇文章或听首歌都好';
    return pick(GREETINGS);
  }

  function icon(body) {
    return '<svg aria-hidden="true" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">' + body + '</svg>';
  }

  var icons = {
    chat: icon('<path d="M15.6 8.6c0 3.2-2.9 5.8-6.6 5.8-1 0-2-.2-2.8-.6L2.4 15.2l1-3.2a5.3 5.3 0 0 1-1-3.4c0-3.2 2.9-5.8 6.6-5.8s6.6 2.6 6.6 5.8Z"/><path d="M6.4 8.6h.01M9 8.6h.01M11.6 8.6h.01" stroke-width="1.8"/>'),
    pat: icon('<path d="M9 14.8S3.2 11.2 3.2 6.8A3.3 3.3 0 0 1 9 4.7a3.3 3.3 0 0 1 5.8 2.1c0 4.4-5.8 8-5.8 8Z"/><path d="M14.3 2.5v2M13.3 3.5h2" stroke-width="1.2"/>'),
    book: icon('<path d="M2.8 4.4C4.9 3.6 7.3 3.8 9 5c1.7-1.2 4.1-1.4 6.2-.6v9.2c-2.1-.8-4.5-.6-6.2.6-1.7-1.2-4.1-1.4-6.2-.6V4.4Z"/><path d="M9 5v9.2"/>'),
    music: icon('<path d="M7.5 13.4V4.5l7.2-1.5v8.8"/><circle cx="5.4" cy="13.4" r="2.1"/><circle cx="12.6" cy="11.8" r="2.1"/>'),
    moon: icon('<path d="M14.2 10.6A5.6 5.6 0 0 1 7.4 3.8a5.8 5.8 0 1 0 6.8 6.8Z"/><path d="M13.5 3.6v2.2M12.4 4.7h2.2" stroke-width="1.2"/>'),
    sun: icon('<circle cx="9" cy="9" r="3.2"/><path d="M9 2.4v1.5M9 14.1v1.5M2.4 9h1.5M14.1 9h1.5M4.3 4.3l1.1 1.1M12.6 12.6l1.1 1.1M13.7 4.3l-1.1 1.1M5.4 12.6l-1.1 1.1"/>'),
    fold: icon('<path d="M13.4 10.4A5 5 0 0 1 7.6 4.6a5.2 5.2 0 1 0 5.8 5.8Z"/>'),
    share: icon('<path d="M5.4 12.6 12.6 5.4M7 5.4h5.6V11"/>'),
    close: icon('<path d="M5.2 5.2 12.8 12.8M12.8 5.2 5.2 12.8"/>'),
    arrow: icon('<path d="M3.8 9h10.4M10 5.2 13.8 9 10 12.8"/>')
  };

  var musicBound = false;
  var patMoodTimer = 0;

  function bindMusicSync() {
    if (musicBound) return;
    var player = window.__mp && window.__mp.audio;
    if (!player) return;
    musicBound = true;
    ['play', 'pause', 'loadedmetadata', 'emptied'].forEach(function (ev) {
      player.addEventListener(ev, syncShortcuts);
    });
    var dockTitle = document.querySelector('.music-dock__title');
    if (dockTitle) {
      new MutationObserver(syncShortcuts).observe(dockTitle, {
        childList: true, characterData: true, subtree: true
      });
    }
  }

  function flashPatMood() {
    clearTimeout(patMoodTimer);
    patMoodTimer = setTimeout(function () {
      patMoodTimer = 0;
      syncShortcuts();
    }, 3200);
    syncShortcuts();
  }

  function buildDom() {
    var root = document.createElement('div');
    root.className = 'l2d';
    root.id = 'l2d';
    root.innerHTML =
      '<div class="l2d-canvas">' +
      '  <img class="l2d-preview" alt="" decoding="async">' +
      '</div>' +
      '<div class="l2d-bar" aria-hidden="true"><i></i></div>' +
      '<div class="l2d-head" role="button" aria-label="摸摸头"></div>' +
      '<div class="l2d-hit" role="button" tabindex="0" aria-label="和风月说话"></div>' +
      '<button class="l2d-invite" type="button" aria-controls="l2d-chat">' + icons.chat + '和我聊聊</button>' +
      '<div class="l2d-ambient" role="region" aria-label="风月静伴光带" hidden>' +
      '  <span class="l2d-ambient-ava" aria-hidden="true"></span>' +
      '  <span class="l2d-ambient-meta">' +
      '    <strong class="l2d-ambient-title">风月 · 守在窗边</strong>' +
      '    <span class="l2d-ambient-sub">轻点展开汐月手札</span>' +
      '  </span>' +
      '  <button class="l2d-ambient-open" type="button">展开手札</button>' +
      '  <button class="l2d-ambient-close" type="button" title="收起静伴光带" aria-label="收起静伴光带">' + icons.close + '</button>' +
      '</div>' +
      '<section class="l2d-bubble" id="l2d-chat" aria-label="和风月酌酒聊天" hidden>' +
      '  <div class="l2d-quick" role="group" aria-label="伴读快捷操作">' +
      '    <button type="button" class="l2d-orb is-warm" data-quick="pat" aria-label="摸摸头">' + icons.pat + '<span class="l2d-tip">摸摸头</span></button>' +
      '    <button type="button" class="l2d-orb" data-quick="read" aria-label="挑一篇文章">' + icons.book + '<span class="l2d-tip">挑一篇</span></button>' +
      '    <button type="button" class="l2d-orb" data-quick="music" aria-label="听首歌">' + icons.music + '<span class="l2d-tip">听首歌</span></button>' +
      '    <button type="button" class="l2d-orb" data-quick="theme" aria-label="切换昼夜">' + icons.moon + '<span class="l2d-tip">月夜</span></button>' +
      '    <i class="l2d-tassel" aria-hidden="true"></i>' +
      '  </div>' +
      '  <div class="l2d-paper" data-mood="idle">' +
      '    <div class="l2d-aura" aria-hidden="true"></div>' +
      '    <svg class="l2d-watermark" aria-hidden="true" viewBox="0 0 136 102" fill="none" stroke="currentColor" stroke-width="1.35">' +
      '      <path d="M18 80 C48 74, 72 56, 90 28 C96 18, 108 14, 122 17 C110 26, 106 38, 108 50 C118 48, 126 50, 130 57 C116 62, 102 60, 90 52 C74 72, 50 84, 18 80 Z"/>' +
      '      <circle cx="38" cy="26" r="13" stroke-dasharray="3 3"/>' +
      '      <path d="M40 16 A11 11 0 1 0 48 33 A9 9 0 1 1 40 16 Z" fill="currentColor" opacity="0.45"/>' +
      '    </svg>' +
      '    <div class="l2d-card-head">' +
      '      <span class="l2d-avatar-ring" aria-hidden="true"><span class="l2d-avatar"></span></span>' +
      '      <div class="l2d-headmeta">' +
      '        <div class="l2d-title-row">' +
      '          <span class="l2d-who">汐月手札</span>' +
      '          <span class="l2d-mood-pill">✦ 在窗边</span>' +
      '        </div>' +
      '        <span class="l2d-sub">风月守在窗边</span>' +
      '      </div>' +
      '      <div class="l2d-head-btns">' +
      '        <button class="l2d-fold" type="button" title="折成静伴光带" aria-label="折成静伴光带">' + icons.fold + '</button>' +
      '        <button class="l2d-share" type="button" title="复制本页的看板娘邀请链接" aria-label="复制本页的看板娘邀请链接">' + icons.share + '</button>' +
      '        <button class="l2d-close" type="button" title="收起手札" aria-label="收起对话框">' + icons.close + '</button>' +
      '      </div>' +
      '    </div>' +
      '    <div class="l2d-log" role="log" aria-label="对话记录" aria-live="polite"></div>' +
      '    <div class="l2d-notice" role="status" hidden></div>' +
      '    <div class="l2d-wave" aria-hidden="true">' +
      '      <svg viewBox="0 0 390 20" fill="none">' +
      '        <path class="l2d-wave-a" d="M0 10 Q 32 2, 65 10 T 130 10 T 195 10 T 260 10 T 325 10 T 390 10"/>' +
      '        <path class="l2d-wave-b" d="M0 11 Q 48 19, 96 11 T 192 11 T 288 11 T 390 11"/>' +
      '      </svg>' +
      '    </div>' +
      '  </div>' +
      '  <form class="l2d-form">' +
      '    <input class="l2d-input" type="text" maxlength="120" autocomplete="off" enterkeyhint="send" placeholder="在手札里写一句给风月…" aria-label="对风月说的话">' +
      '    <button class="l2d-send" type="submit" aria-label="发送"><span>寄出</span><i aria-hidden="true">✦</i></button>' +
      '  </form>' +
      '</section>' +
      '<button class="l2d-trigger" type="button" hidden title="和风月聊聊" aria-label="和风月聊天" aria-controls="l2d-chat">' +
      '  <span class="l2d-avatar" aria-hidden="true"></span><span class="l2d-label">聊聊</span>' +
      '</button>';

    document.body.appendChild(root);

    el.root = root;
    el.canvas = root.querySelector('.l2d-canvas');
    el.preview = root.querySelector('.l2d-preview');
    el.head = root.querySelector('.l2d-head');
    el.hit = root.querySelector('.l2d-hit');
    el.bubble = root.querySelector('.l2d-bubble');
    el.paper = root.querySelector('.l2d-paper');
    el.moodPill = root.querySelector('.l2d-mood-pill');
    el.wave = root.querySelector('.l2d-wave');
    el.ambient = root.querySelector('.l2d-ambient');
    el.ambientTitle = root.querySelector('.l2d-ambient-title');
    el.ambientSub = root.querySelector('.l2d-ambient-sub');
    el.log = root.querySelector('.l2d-log');
    el.log.addEventListener('scroll', function () {
      followLog = el.log.scrollHeight - el.log.scrollTop - el.log.clientHeight < 24;
    }, { passive: true });
    el.invite = root.querySelector('.l2d-invite');
    el.sub = root.querySelector('.l2d-sub');
    el.notice = root.querySelector('.l2d-notice');
    el.quick = root.querySelector('.l2d-quick');
    el.pat = el.quick.querySelector('[data-quick=pat]');
    el.read = el.quick.querySelector('[data-quick=read]');
    el.music = el.quick.querySelector('[data-quick=music]');
    el.theme = el.quick.querySelector('[data-quick=theme]');
    el.live = null;          /* 正在流式写入的那个 .l2d-say */
    el.form = root.querySelector('.l2d-form');
    el.input = root.querySelector('.l2d-input');
    el.send = root.querySelector('.l2d-send');
    el.fold = root.querySelector('.l2d-fold');
    el.close = root.querySelector('.l2d-close');
    el.trigger = root.querySelector('.l2d-trigger');

    el.hit.setAttribute('aria-controls', 'l2d-chat');
    el.hit.setAttribute('aria-expanded', 'false');
    el.invite.addEventListener('click', onPoke);
    el.fold.addEventListener('click', foldToAmbient);
    root.querySelector('.l2d-share').addEventListener('click', shareChat);
    root.querySelector('.l2d-ambient-open').addEventListener('click', function () { openBubble(); });
    root.querySelector('.l2d-ambient-close').addEventListener('click', function (e) {
      e.stopPropagation();
      closeAmbient(true);
    });
    el.ambient.addEventListener('click', function (e) {
      if (e.target.closest('.l2d-ambient-close')) return;
      openBubble();
    });
    el.pat.addEventListener('click', onPat);
    el.read.addEventListener('click', recommendPost);
    el.theme.addEventListener('click', function () {
      runTool('set_theme', { mode: isDark() ? 'light' : 'dark' });
      react('nod');
    });
    el.music.addEventListener('click', function () {
      bindMusicSync();
      var playing = window.__mp && window.__mp.audio && !window.__mp.audio.paused;
      if (runTool('control_music', { action: playing ? 'pause' : 'play' })) {
        react(playing ? 'nod' : 'hum');
        setTimeout(syncShortcuts, 120);
      } else showNotice('歌单还没准备好，稍后再试试。');
    });
    new MutationObserver(syncShortcuts).observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-theme']
    });
    bindMusicSync();
    syncShortcuts();
    if (STATE.history.length) rebuildLog();

    el.hit.addEventListener('click', onPoke);
    el.hit.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPoke(e); }
    });

    /* 摸头：头顶单独一块热区，因为它不在身体热区的范围内。
       这块不给 tabindex——摸头是彩蛋，键盘用户走身体热区就好，
       多一个 Tab 停靠点反而让人迷惑。 */
    el.head.addEventListener('click', onPat);

    /* 悬停：两块热区各绑一对，用 80ms 延迟关闭避免从头顶滑到身体时
       中间那一下 leave 把状态抖断。 */
    [el.head, el.hit].forEach(function (node) {
      node.addEventListener('pointerenter', onHoverIn);
      node.addEventListener('pointerleave', onHoverOut);

      /* 拖动。两块热区都能拖，拖的是整个容器。
         setPointerCapture 之后 move/up 会一直发到按下时那个节点，
         拖出热区、拖到屏幕边上都不会断。 */
      node.addEventListener('pointerdown', onDragStart);
      node.addEventListener('pointermove', onDragMove);
      node.addEventListener('pointerup', onDragEnd);
      node.addEventListener('pointercancel', onDragEnd);
    });
    el.form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (STATE.busy || !el.input.value.trim()) return;
      var q = el.input.value;
      el.input.value = '';
      ask(q);
    });
    el.close.addEventListener('click', function () { closeBubble(true); });
    el.trigger.addEventListener('click', function (event) {
      drag.justDragged = false;
      boot();
      onPoke(event);
    });

    if (!domGlobalBound) {
      domGlobalBound = true;
      document.addEventListener('click', function (e) {
        if (!STATE.open || !el.root) return;
        if (el.root.contains(e.target) || el.trigger.contains(e.target) || e.target.id === 'darkmode') return;
        closeBubble();
      });

      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && STATE.open && !e.isComposing) closeBubble(true);
      });
    }
  }

  function isDark() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  }

  function syncShortcuts() {
    if (!el.theme || !el.music) return;
    bindMusicSync();
    var dark = isDark();
    var themeLabel = dark ? '白天' : '月夜';
    el.theme.innerHTML = (dark ? icons.sun : icons.moon) + '<span class="l2d-tip">' + themeLabel + '</span>';
    el.theme.setAttribute('aria-label', dark ? '切到白天' : '切到夜间');

    var ctx = pageContext();
    var playing = ctx.playing;
    var song = ctx.song;
    var musicLabel = playing ? '暂停歌' : '听首歌';
    el.music.querySelector('.l2d-tip').textContent = musicLabel;
    el.music.setAttribute('aria-label', playing ? '暂停音乐' : '听首歌');
    el.music.classList.toggle('is-active', playing);

    var mood = 'idle';
    var pill = '✦ 在窗边';
    var sub = '风月守在窗边';
    if (STATE.busy) {
      mood = 'think';
      pill = STATE.speaking ? '✦ 回复中' : '✦ 思考中';
      sub = STATE.speaking ? '风月正在落笔…' : '风月正在想…';
    } else if (patMoodTimer) {
      mood = 'pat';
      pill = '♡ 轻声回应';
      sub = playing && song ? ('风月守在窗边 · 《' + song + '》') : '风月守在窗边';
    } else if (playing) {
      mood = 'music';
      pill = '♪ 伴听中';
      sub = song ? ('风月守在窗边 · 《' + song + '》') : '风月守在窗边 · 音乐伴听';
    }
    if (el.paper) el.paper.setAttribute('data-mood', mood);
    if (el.moodPill) el.moodPill.textContent = pill;
    if (el.sub) el.sub.textContent = sub;
    if (el.wave) el.wave.classList.toggle('is-playing', playing);
    if (el.ambient) {
      el.ambient.classList.toggle('is-playing', playing);
      el.ambientTitle.textContent = playing ? '风月 · 正在伴听' : '风月 · 守在窗边';
      el.ambientSub.textContent = playing
        ? ('♪ ' + (song || '轻柔伴听中') + ' ∿∿∿')
        : '轻点展开汐月手札';
    }
  }

  var noticeTimer = 0;
  function showNotice(text, keep) {
    clearTimeout(noticeTimer);
    el.notice.textContent = text;
    el.notice.hidden = !text;
    if (text && !keep) noticeTimer = setTimeout(function () { el.notice.hidden = true; }, 3000);
  }

  // 只使用站点公开路径，不复制查询参数、原片段或会话信息。
  async function shareChat() {
    var canonical = document.querySelector('link[rel=canonical]');
    var base = canonical ? new URL(canonical.href).origin : location.origin;
    var link = base + location.pathname + shareHash;
    try {
      await navigator.clipboard.writeText(link);
      showNotice('邀请链接已复制，打开就能和我聊天。');
      react('happy');
    } catch (err) {
      showNotice('长按或选中链接复制', true);
      var field = document.createElement('input');
      field.readOnly = true;
      field.setAttribute('aria-label', '看板娘邀请链接');
      field.value = link;
      el.notice.appendChild(field);
      field.select();
    }
  }

  // 文章来自 Hexo 的本地搜索索引。点击推荐时不调用对话服务。
  var posts = null, lastPost = '';
  async function recommendPost() {
    el.read.disabled = true;
    try {
      if (!posts) {
        var res = await fetch('/search.xml');
        if (!res.ok) throw Error('index');
        var doc = new DOMParser().parseFromString(await res.text(), 'application/xml');
        posts = Array.from(doc.querySelectorAll('entry')).map(function (entry) {
          return { url: entry.querySelector('url').textContent, title: entry.querySelector('title').textContent };
        }).filter(function (p) { return p.url.startsWith('/post/') && p.title; });
      }
      var other = posts.filter(function (p) { return p.url !== location.pathname; });
      var post = pick(other.length > 1 ? other.filter(function (p) { return p.url !== lastPost; }) : other);
      if (!post) throw Error('empty');
      if (!STATE.open) return;
      lastPost = post.url;
      var old = el.log.querySelector('.l2d-post');
      if (old) old.remove();
      var card = document.createElement('a');
      card.className = 'l2d-post';
      card.href = post.url;
      var left = document.createElement('span');
      left.className = 'l2d-post-left';
      left.insertAdjacentHTML('beforeend', icons.book);
      left.appendChild(document.createTextNode(post.title));
      card.appendChild(left);
      card.insertAdjacentHTML('beforeend', icons.arrow);
      el.log.appendChild(card);
      el.read.querySelector('.l2d-tip').textContent = '换一篇';
      el.read.setAttribute('aria-label', '换一篇文章');
      scrollLog();
      react('tilt');
    } catch (err) {
      posts = null;
      showNotice('暂时没找到文章。');
      var archive = document.createElement('a');
      archive.href = '/archives/';
      archive.textContent = '去归档看看';
      el.notice.appendChild(archive);
    } finally { el.read.disabled = false; }
  }

  var closeTimer = 0;
  var ambientTimer = 0;

  function openBubble() {
    clearTimeout(closeTimer);
    clearTimeout(ambientTimer);
    if (STATE.ambient) {
      STATE.ambient = false;
      el.ambient.classList.remove('is-open');
      el.ambient.hidden = true;
      el.root.classList.remove('has-ambient');
    }
    STATE.open = true;
    syncShortcuts();
    el.root.classList.add('has-chat');
    el.hit.setAttribute('aria-expanded', 'true');
    el.bubble.hidden = false;
    el.bubble.inert = false;
    updatePlacement();
    requestAnimationFrame(function () {
      if (!STATE.open) return;
      el.bubble.classList.add('is-open');
      scrollLog();
    });
  }

  function closeBubble(restoreFocus) {
    STATE.open = false;
    el.hit.setAttribute('aria-expanded', 'false');
    el.bubble.classList.remove('is-open');
    el.bubble.inert = true;
    showNotice('');
    clearTimeout(closeTimer);
    closeTimer = setTimeout(function () {
      el.bubble.hidden = true;
      el.root.classList.remove('has-chat');
      updatePlacement();
      if (restoreFocus) (el.trigger.hidden ? el.hit : el.trigger).focus({ preventScroll: true });
    }, reduced.matches ? 0 : 180);
  }

  function foldToAmbient() {
    STATE.interacted = true;
    STATE.open = false;
    STATE.ambient = true;
    el.hit.setAttribute('aria-expanded', 'false');
    el.bubble.classList.remove('is-open');
    el.bubble.inert = true;
    showNotice('');
    syncShortcuts();
    clearTimeout(closeTimer);
    clearTimeout(ambientTimer);
    closeTimer = setTimeout(function () {
      el.bubble.hidden = true;
      el.root.classList.remove('has-chat');
      if (!STATE.ambient) return;
      el.root.classList.add('has-ambient');
      el.ambient.hidden = false;
      updatePlacement();
      requestAnimationFrame(function () {
        if (!STATE.ambient) return;
        el.ambient.classList.add('is-open');
      });
    }, reduced.matches ? 0 : 160);
  }

  function closeAmbient(restoreFocus) {
    STATE.ambient = false;
    el.ambient.classList.remove('is-open');
    clearTimeout(ambientTimer);
    ambientTimer = setTimeout(function () {
      el.ambient.hidden = true;
      el.root.classList.remove('has-ambient');
      updatePlacement();
      if (restoreFocus) (el.trigger.hidden ? el.hit : el.trigger).focus({ preventScroll: true });
    }, reduced.matches ? 0 : 180);
  }

  /* ── 消息流 ───────────────────────────────────────────────────────

     一张纸，按时间往上堆消息。她靠左，你靠右。

     渲染不用 innerHTML 拼字符串：一是别养成习惯，二是流式时每秒重建
     十几次，建 DOM 节点比反复解析字符串稳。

     Markdown 只认三种：**粗体**、`行内代码`、- 列表。
     模型实际会写的也就这些，认全了反而容易把正常文本误判成语法。 */

  function inline(node, s) {
    var re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
    var last = 0;
    var m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) node.appendChild(document.createTextNode(s.slice(last, m.index)));
      if (m[1] != null) {
        var b = document.createElement('strong');
        b.textContent = m[1];
        node.appendChild(b);
      } else {
        var c = document.createElement('code');
        c.textContent = m[2];
        node.appendChild(c);
      }
      last = m.index + m[0].length;
    }
    if (last < s.length) node.appendChild(document.createTextNode(s.slice(last)));
  }

  function renderRich(node, text) {
    node.textContent = '';
    var lines = String(text || '').split('\n');
    var list = null;
    var para = [];

    function flush() {
      if (!para.length) return;
      var p = document.createElement('p');
      inline(p, para.join('\n'));
      node.appendChild(p);
      para = [];
    }

    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      var m;

      if ((m = ln.match(/^\s*[-*]\s+(.+)$/))) {
        flush();
        if (!list || list.tagName !== 'UL') {
          list = document.createElement('ul');
          node.appendChild(list);
        }
        var li = document.createElement('li');
        inline(li, m[1]);
        list.appendChild(li);
        continue;
      }

      if ((m = ln.match(/^\s*\d+[.)]\s+(.+)$/))) {
        flush();
        if (!list || list.tagName !== 'OL') {
          list = document.createElement('ol');
          node.appendChild(list);
        }
        var li2 = document.createElement('li');
        inline(li2, m[1]);
        list.appendChild(li2);
        continue;
      }

      list = null;
      if (!ln.trim()) { flush(); continue; }
      para.push(ln);
    }
    flush();
  }

  var followLog = true;
  function scrollLog() {
    followLog = true;
    el.log.scrollTop = el.log.scrollHeight;
  }

  function pushMsg(role, text, ephemeral, metaLabel) {
    var wrap = document.createElement('div');
    wrap.className = 'l2d-msg ' + (role === 'user' ? 'is-me' : 'is-her') +
      (ephemeral ? ' is-ephemeral' : '');
    if (role !== 'user') {
      var meta = document.createElement('div');
      meta.className = 'l2d-meta';
      meta.textContent = metaLabel || '✦ 轻声说';
      wrap.appendChild(meta);
    }
    var body = document.createElement('div');
    body.className = 'l2d-say';
    wrap.appendChild(body);
    el.log.appendChild(wrap);

    /* 只留最近 8 条。气泡就那么高，堆多了也看不见，
       反而把滚动距离拉得很长 */
    while (el.log.children.length > 8) el.log.removeChild(el.log.firstChild);

    renderRich(body, text || '');
    scrollLog();
    return body;
  }

  /* 她说一句完整的话（不是流式）：打招呼、摸头回应、报错。

     ephemeral 的不会进 STATE.history，也不会进会话存储。点她一下、
     摸她一下蹦出来的那句话，不算聊天——下次发消息前会被清掉。 */
  function say(text, ephemeral, metaLabel) {
    el.live = null;
    if (ephemeral) {
      /* 连点几下只留最新一句，不堆 */
      var old = el.log.querySelectorAll('.is-ephemeral');
      for (var i = 0; i < old.length; i++) old[i].remove();
    }
    return pushMsg('assistant', text, ephemeral, metaLabel);
  }

  /* 她动过手的痕迹，一行小胶囊。
     name 是 __note 时直接用 args.text——服务端检索用这个通道。 */
  function noteAct(name, args) {
    if (!el.live || !el.live.parentNode) return;
    var map = {
      search_posts: '翻了翻站里的文章',
      set_theme: args && args.mode === 'light' ? '把页面切到白天了' : '把页面切到夜间了',
      control_music: args && args.action === 'pause' ? '把歌暂停了'
        : args && args.action==='prev'?'切到上一首了':args && args.action==='next'?'换了一首':'把歌放起来了',
      toggle_lyric: args && args.show === false ? '把字幕收起来了' : '把字幕放出来了',
      reset_position: '挪回角落了'
    };
    var label = name === '__note'
      ? String((args && args.text) || '')
      : (map[name] || '');
    if (!label) return;

    var wrap = el.live.parentNode;
    var box = wrap.querySelector('.l2d-acts');
    if (!box) {
      box = document.createElement('div');
      box.className = 'l2d-acts';
      wrap.insertBefore(box, el.live);
    }
    for (var i = 0; i < box.children.length; i++) {
      if (box.children[i].textContent === label) return;
    }
    var chip = document.createElement('span');
    chip.textContent = label;
    box.appendChild(chip);
    if (followLog) scrollLog();
  }

  /* 历史放 sessionStorage：刷新还在，关掉标签页就清。
     用 localStorage 的话，几个月后她还会提起你早忘了的事。 */
  function saveLog() {
    try {
      sessionStorage.setItem(LOG_KEY, JSON.stringify(STATE.history.slice(-20)));
    } catch (e) {}
  }

  function loadLog() {
    try {
      var a = JSON.parse(sessionStorage.getItem(LOG_KEY) || '[]');
      if (!Array.isArray(a)) return [];
      return a.filter(function (m) {
        return m && (m.role === 'user' || m.role === 'assistant') &&
          typeof m.content === 'string' && m.content;
      }).slice(-20);
    } catch (e) {
      return [];
    }
  }

  function rebuildLog() {
    el.log.textContent = '';
    STATE.history.forEach(function (m) {
      pushMsg(m.role === 'user' ? 'user' : 'assistant', m.content);
    });
  }

  function remember(q, a) {
    STATE.history.push({ role: 'user', content: q });
    STATE.history.push({ role: 'assistant', content: a });
    if (STATE.history.length > 20) STATE.history = STATE.history.slice(-20);
    saveLog();
  }

  function onPoke(event) {
    if (drag.justDragged) { drag.justDragged = false; return; }
    STATE.interacted = true;
    if (!STATE.open) {
      openBubble();
      if (!STATE.busy && (!el.log.children.length || el.log.querySelector('.is-ephemeral'))) {
        say(contextLine(), true, '✦ 轻声迎上来');
      }
      if (!STATE.busy) react('welcome');
    } else if (!STATE.busy) {
      reactRandom();
    }

    // 手机先让访客选操作，主动点输入框时再弹出键盘。
    if (event && !compact.matches) el.input.focus({ preventScroll: true });
  }

  function onHoverIn() {
    /* 拖着走的时候别抬眼看你，手一抖就会在拖和看之间反复横跳 */
    if (drag.on) return;
    clearTimeout(hoverTimer);
    hoverOn = true;
  }

  function onHoverOut() {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(function () { hoverOn = false; }, 80);
  }

  /* ── 拖动 ──────────────────────────────────────────────────────────────
     她默认钉在右下角，但那块地方有时候正好压着正文、按钮或者返回顶部。
     拖开就行，位置存本地，下次进来还在那儿。

     拖动和点击靠位移阈值分开：超过 4px 才算拖，否则还是点击。
     拖过之后的那个 click 必须吞掉，不然一松手就弹出气泡。 */
  // 桌面聊天窗（含左缘侧畔星链）在人物左侧。拖到最左、最上时仍要能看到星链、输入框和头顶入口。
  function clampPos(x, y) {
    var w = el.root.offsetWidth;
    var maxX = Math.max(0, window.innerWidth - w * .88 - 462);
    var maxY = Math.max(0, window.innerHeight - Math.max(el.root.offsetHeight + 112, 566));
    return {
      x: Math.min(Math.max(0, x), maxX),
      y: Math.min(Math.max(0, y), maxY)
    };
  }

  function setPos(x, y, save) {
    if (compact.matches) return;
    var p = clampPos(x, y);
    pos.x = p.x;
    pos.y = p.y;

    /* 回到原点就把 transform 摘掉，不写一个 0,0 的 translate */
    el.root.style.transform = (pos.x || pos.y)
      ? 'translate3d(' + (-pos.x).toFixed(1) + 'px,' + (-pos.y).toFixed(1) + 'px,0)'
      : '';

    if (save) {
      try {
        localStorage.setItem(DRAG.key, JSON.stringify({
          x: Math.round(pos.x), y: Math.round(pos.y)
        }));
      } catch (e) {}
    }
  }

  function loadPos() {
    try {
      var raw = localStorage.getItem(DRAG.key);
      if (!raw) return;
      var o = JSON.parse(raw);
      /* 换了小屏进来时原来的位置可能已经在屏幕外，setPos 里会再夹一道 */
      if (o && isFinite(o.x) && isFinite(o.y)) setPos(o.x, o.y);
    } catch (e) {}
  }

  function onDragStart(e) {
    if (compact.matches) return;
    /* 只认左键。触摸和笔没有 button 概念，不拦 */
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    drag.on = true;
    drag.id = e.pointerId;
    drag.sx = e.clientX;
    drag.sy = e.clientY;
    drag.ox = pos.x;
    drag.oy = pos.y;
    drag.moved = false;
    drag.justDragged = false;

    /* 拖动时把「抬眼看你」压下去，不然她一路仰着头被你拖 */
    hoverOn = false;
    clearTimeout(hoverTimer);

    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
  }

  function onDragMove(e) {
    if (!drag.on || e.pointerId !== drag.id) return;

    var dx = e.clientX - drag.sx;
    var dy = e.clientY - drag.sy;

    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) < DRAG.minDist) return;
      drag.moved = true;
      el.root.classList.add('is-dragging');
    }

    /* 鼠标往左走 dx 是负的，她也要往左，所以是 ox - dx */
    setPos(drag.ox - dx, drag.oy - dy);
  }

  function onDragEnd(e) {
    if (!drag.on) return;
    drag.on = false;
    el.root.classList.remove('is-dragging');
    schedulePlacement();

    if (drag.moved) {
      /* 留给紧跟其后的那个 click：吞掉它，别一松手就开气泡 */
      drag.justDragged = true;
      setPos(pos.x, pos.y, true);
    }

    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) {}

    /* 松手时指针可能还停在她身上，把悬停接回来 */
    if (el.hit.matches(':hover') || el.head.matches(':hover')) {
      clearTimeout(hoverTimer);
      hoverOn = true;
    }
  }

  function onPat() {
    if (drag.justDragged) { drag.justDragged = false; return; }
    if (STATE.busy) return;
    STATE.interacted = true;

    /* 摸头时把悬停压下去。不然「抬眼看你」和「闭眼笑」叠在一起，
       头会先抬再笑，反而怪。动作做完鼠标没动，也就不会重新触发。 */
    hoverOn = false;
    clearTimeout(hoverTimer);

    if (!STATE.open) openBubble();
    say(pick(PATS), true, '♡ 轻声回应');
    flashPatMood();
    react(Math.random() < 0.55 ? 'happy' : 'shy');

    /* 不抢焦点：摸头是顺手一下，不是要跟她说话。 */
  }

  function boot() {
    if (STATE.booting || STATE.ready) return;
    STATE.booting = true;

    if (!el.root) buildDom();
    loadPos();

    /* 在模型就绪前复用头像的预览图。 */
    loadPreview();
    el.root.classList.add('is-on');
    if (reduced.matches) {
      STATE.booting = false;
      return;
    }

    loadScript(CFG.vendor + 'pixi.min.js')
      .then(function () { return loadScript(CFG.vendor + 'cubismcore5.min.js'); })
      .then(function () { return loadScript(CFG.vendor + 'cubism4.min.js'); })
      .then(initModel)
      .then(function () {
        STATE.ready = true;
        STATE.booting = false;
        el.root.classList.add('is-ready');
        el.root.classList.remove('is-failed');
        updatePlacement();
        onVisibility();
        if (STATE.open && !STATE.busy) react('welcome');
        else maybeGreet();
        scheduleIdle();
      })
      .catch(function (err) {
        STATE.booting = false;
        console.warn('[l2d]', err && err.message);
        /* 模型失败时仍可用静态图聊天，稍后重试一次。 */
        el.root.classList.add('is-failed');
        updatePlacement();
        if (!bootRetried) {
          bootRetried = true;
          setTimeout(function () {
            el.root.classList.remove('is-failed');
            updatePlacement();
          }, 6000);
        }
      });
  }

  function initModel() {
    if (app) {
      try { app.destroy(true); } catch (e) {}
      app = null;
      model = null;
    }
    var w = el.canvas.clientWidth || 280;
    var h = el.canvas.clientHeight || 400;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    app = new PIXI.Application({
      width: w,
      height: h,
      resolution: dpr,
      autoDensity: true,
      backgroundAlpha: 0,
      antialias: true,
      powerPreference: 'low-power'
    });
    el.canvas.appendChild(app.view);
    app.view.style.width = '100%';
    app.view.style.height = '100%';

    return PIXI.live2d.Live2DModel.from(CFG.model, { autoInteract: false })
      .then(function (m) {
        model = m;
        app.stage.addChild(m);
        layout();

        /* 三件事都写在渲染前，顺序不能乱：Cubism 每帧会把参数重置回默认值，
           设一次不保持，只能每帧按住。

           时机很关键。库里的 update 是这样跑的：动作 → 表情 → 眨眼 → 物理
           → 发 beforeModelUpdate → coreModel.update() 算网格 → loadParameters()
           把参数还原。所以写在 ticker 或渲染前都会被还原掉，眼睛闭不上、
           嘴张不开。beforeModelUpdate 是唯一“物理算完、网格还没算”的缝隙。

           1) 水印：作者把「带水印 / 无水印」做成两套部件，靠 Paramcol_3 切。
           2) 动作：见上面 ANIMS。
           3) 口型：说话时驱动 ParamMouthOpenY。放最后，说话时口型优先。 */
        var core = null;
        var mouthPhase = 0;
        var wasSpeaking = false;
        try { core = m.internalModel.coreModel; } catch (e) {}

        /* 调试钩子：控制台里能直接摸参数，验收脚本也靠它。 */
        window.__l2d = { app: app, model: m, core: core };

        if (core) {
          m.internalModel.on('beforeModelUpdate', function () {
            try { core.setParameterValueById('Paramcol_3', 1); } catch (e) {}

            /* 动作是「叠加」在模型算出来的姿势上的，不是覆盖。

               直接覆盖会出两个问题，看着就是头在闪：
               1) 模型每帧先算完光标跟随和呼吸，我们再把头角度盖成 0 起步，
                  动作一结束又弹回视线角度——起落各跳一下；
               2) 上一个动作没放完就被下一个打断时，头先归零再起。

               所以只写差值，而且用一个 70ms 左右的时间常数淡入淡出：
               打断时从当前叠加量直接往新目标走，中间不经过 0。 */
            var now = performance.now();
            var dt = lastTick ? Math.min(now - lastTick, 120) : 16.7;
            lastTick = now;
            var ease = 1 - Math.exp(-dt / 70);

            var target = null;
            if (anim) {
              var u = (now - anim.t0) / anim.dur;
              if (u >= 1) anim = null;
              else target = anim.fn(u);
            }

            /* 悬停：抬眼看你。走单独一条 180ms 曲线，比动作的 70ms 慢，
               不然鼠标一扫过去她就像被弹了一下。 */
            hover += ((hoverOn ? 1 : 0) - hover) * (1 - Math.exp(-dt / 180));
            if (hover > 0.003) {
              if (!target) target = {};
              target.ParamAngleY = (target.ParamAngleY || 0) - 5 * hover;
              target.ParamAngleZ = (target.ParamAngleZ || 0) + 2.2 * hover;
              target.ParamEyeBallY = (target.ParamEyeBallY || 0) + 0.14 * hover;
              target.ParamBrowLY = (target.ParamBrowLY || 0) + 0.34 * hover;
              target.ParamBrowRY = (target.ParamBrowRY || 0) + 0.34 * hover;
              target.ParamMouthForm = (target.ParamMouthForm || 0) + 0.1 * hover;
            }

            var k;
            if (target) {
              for (k in target) if (!(k in mix)) mix[k] = 0;
            }

            for (k in mix) {
              var tv = (target && k in target) ? target[k] : 0;
              mix[k] += (tv - mix[k]) * ease;
              if (Math.abs(mix[k]) < 0.002 && tv === 0) {
                delete mix[k];
                continue;
              }
              try {
                /* 叠加不能超范围：光标停在角落时 focus 已经 +20°，再叠 18° 就破了。 */
                var idx = core.getParameterIndex(k);
                var v = core.getParameterValueById(k) + mix[k];
                if (idx >= 0) {
                  var lo = core.getParameterMinimumValue(idx);
                  var hi = core.getParameterMaximumValue(idx);
                  if (v < lo) v = lo;
                  if (v > hi) v = hi;
                }
                core.setParameterValueById(k, v);
              } catch (e) {}
            }

            if (STATE.speaking) {
              wasSpeaking = true;
              mouthPhase += dt * .0204;
              var v = Math.abs(Math.sin(mouthPhase)) * (0.45 + 0.35 * Math.abs(Math.sin(mouthPhase * 0.41)));
              try { core.setParameterValueById('ParamMouthOpenY', v * 0.7); } catch (e) {}
            } else if (wasSpeaking) {
              wasSpeaking = false;
              try { core.setParameterValueById('ParamMouthOpenY', 0); } catch (e) {}
            }
          });
        }

        if (!modelGlobalBound) {
          modelGlobalBound = true;
          bindFocus();
          document.addEventListener('visibilitychange', onVisibility);
          window.addEventListener('resize', debounce(function () {
            resize();
          }, 220));
        }
      });
  }

  function layout() {
    if (!model || !app) return;
    var w = app.renderer.width / app.renderer.resolution;
    var h = app.renderer.height / app.renderer.resolution;
    var im = model.internalModel;
    var scale = (h * 0.99) / im.originalHeight;
    model.anchor.set(0.5, 1);
    model.scale.set(scale);
    model.x = w * 0.5;
    model.y = h;
  }

  function resize() {
    if (!app || !model) return;
    var w = el.canvas.clientWidth;
    var h = el.canvas.clientHeight;
    if (!w || !h) return;
    app.renderer.resize(w, h);
    layout();
    /* 窗口变小后存的位置可能已经在屏幕外，重新夹一道 */
    if (el.root) setPos(pos.x, pos.y);
  }

  function onVisibility() {
    if (!app) return;
    if (document.hidden || reduced.matches || el.root.classList.contains('is-parked')) app.ticker.stop();
    else app.ticker.start();
  }

  /* 视线跟随。

     不用 model.focus()。它收的是舞台坐标，内部走 toModelPosition → 归一化
     → atan2 → 取单位向量，所以：
       1) 传 -1..1 这种归一化值，等于说「画布左上角附近的某个点」，方向恒定
          指向左上，她会一直斜着眼看左边；
       2) 它永远返回单位向量，算不出「正前方」，focus(0,0) 同样指左上。

     直接驱动 focusController，它收的才是 -1..1：x 正 = 看画面右侧，
     y 正 = 低头（ParamAngleY 正为低头，实测）。方向按模型中心算，
     这样鼠标在她右边她就往右看，而不是按视口中心算。 */
  function bindFocus() {
    document.addEventListener('pointermove', function (e) {
      if (!model || !app || reduced.matches || el.root.classList.contains('is-parked')) return;
      if (raf) return;
      var cx = e.clientX, cy = e.clientY;
      raf = requestAnimationFrame(function () {
        raf = 0;
        try {
          var r = app.view.getBoundingClientRect();
          var ox = r.left + r.width * 0.5;
          var oy = r.top + r.height * 0.5;

          /* 按「到哪一侧边界」分别归一化，不能用视口半宽除：
             她在右下角，右边只剩一百多像素，统一除半宽的话鼠标推到最右
             也只有 0.1 的偏移，看着像没反应。 */
          var dx = cx - ox, dy = cy - oy;
          var fx = dx >= 0 ? dx / Math.max(1, window.innerWidth - ox)
                           : dx / Math.max(1, ox);
          var fy = dy >= 0 ? dy / Math.max(1, window.innerHeight - oy)
                           : dy / Math.max(1, oy);

          model.internalModel.focusController.focus(fx * 0.85, fy * 0.85);
        } catch (err) {}
      });
    }, { passive: true });

    /* 鼠标移出窗口时把视线收回正前方。这里必须是 focusController 的 (0,0)，
       走 model.focus 会得到左上角。 */
    function recenter() {
      if (!model) return;
      try { model.internalModel.focusController.focus(0, 0); } catch (err) {}
    }

    document.addEventListener('pointerout', function (e) {
      if (e.relatedTarget || e.toElement) return;
      recenter();
    });

    window.addEventListener('blur', recenter);
  }

  // 普通访客看到邀请即可。保留站主原先的私人问候。
  function maybeGreet() {
    if (!ownerToken || STATE.interacted || shouldPark(true)) return;
    try {
      if (sessionStorage.getItem('l2d-greeted')) return;
      sessionStorage.setItem('l2d-greeted', '1');
    } catch (e) {}
    setTimeout(function () {
      if (STATE.open || STATE.interacted || shouldPark(true)) return;
      fetch(CFG.api.replace(/\/chat$/, '/greet'), {
        method: 'POST', headers: { 'X-L2D-Owner': ownerToken }
      }).then(function (r) { return r.json(); }).then(function (j) {
        var line = j && String(j.text || '').trim();
        if (!line || STATE.open || STATE.interacted || shouldPark(true)) return;
        openBubble();
        say(line);
        STATE.history.push({ role: 'assistant', content: line });
        saveLog();
        react('happy');
        setTimeout(function () {
          if (!STATE.busy && !STATE.interacted) closeBubble();
        }, 6200);
      }).catch(function () {});
    }, 1600);
  }

  function setBusy(b) {
    STATE.busy = b;
    /* 思考等待首字期间不动嘴，收到流式正文后再开启 speaking；结束时统一收口。 */
    if (!b) STATE.speaking = false;
    el.send.disabled = b;
    syncShortcuts();
  }

  var tabId='';
  try {
    var tabBytes=window.crypto.getRandomValues(new Uint8Array(12));
    tabId='tab-'+Array.from(tabBytes,function(x){return x.toString(16).padStart(2,'0');}).join('');
  }catch(e){}
  function ask(raw) {
    var q = String(raw || '').trim();
    if (!q || STATE.busy) return;
    if (q.length > 120) q = q.slice(0, 120);

    if (!STATE.open) openBubble();
    STATE.interacted = true;

    setBusy(true);
    react('think');

    /* 逗她时蹦出来的话不算对话，发消息前清掉 */
    var eph = el.log.querySelectorAll('.is-ephemeral');
    for (var i = 0; i < eph.length; i++) eph[i].remove();

    /* 先把你的话放上去，再给她留个位置放三个点。
       她开口之前气泡不能空着，那会让人以为没发出去。 */
    pushMsg('user', q);
    el.live = pushMsg('assistant', '');
    el.live.innerHTML = '<span class="l2d-thinking"><i></i><i></i><i></i></span>';

    var msgs=STATE.history.slice(-CFG.turns*2);
    while(msgs.length && msgs[0].role!=='user')msgs.shift();
    msgs.push({role:'user',content:q});

    var headers = { 'Content-Type': 'application/json' };
    if (ownerToken) headers['X-L2D-Owner'] = ownerToken;

    fetch(CFG.api, {
      method: 'POST',
      headers: headers,
      body:JSON.stringify({messages:msgs,context:pageContext(),visitor_id:visitorId||undefined,tab_id:ownerToken?tabId:undefined})
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          var msg = '';
          try { msg = JSON.parse(t).error || ''; } catch (e) { msg = ''; }
          throw new Error(msg || ('HTTP ' + res.status));
        });
      }
      return readStream(res);
    }).then(function (out) {
      var text = String((out && out.text) || '');
      var acts = (out && out.acts) || 0;

      setBusy(false);
      react('nod');

      /* 工具已经在前端执行完了（readStream 里读 event: act）。
         这里只处理文字。偶尔模型还会写 [[ACT:]] 旧标记，剔掉就行。 */
      var clean = text.replace(/\[\[ACT:[a-z:]+\]\]/gi, '').trim();

      if (clean) {
        renderRich(el.live, clean);
        remember(q, clean);
      } else if (acts > 0) {
        /* 只调了工具、一句没说——气泡不能空着 */
        renderRich(el.live, '好，弄了');
        remember(q, '好，弄了');
      } else {
        /* 她一个字没吐。把占位那条拆掉，换一句实话 */
        if (el.live && el.live.parentNode) el.live.parentNode.remove();
        el.live = null;
        say('……我走神了，再说一遍？');
      }
      if (followLog) scrollLog();
    }).catch(function (err) {
      setBusy(false);
      if (el.live && el.live.parentNode) el.live.parentNode.remove();
      el.live = null;
      say(errorLine(err));
    });
  }

  function readStream(res) {
    var reader=res.body && res.body.getReader && typeof TextDecoder!=='undefined' ? res.body.getReader() : null;
    var decoder = reader ? new TextDecoder() : null;
    var buf = '';
    var full = '';
    var evt = '';          /* 当前 SSE 事件名，遇到空行重置 */
    var acted=0,actions=[],failed='';
    function verify(o){
      var a=window.__mp && window.__mp.audio, before=a && a.src, arg=o.args||{};
      var start=Date.now();
      var ok=false;
      try{ok=runTool(o.name,arg);}catch(e){}
      return new Promise(function(resolve){
        function check(){
          var done=ok;
          if(o.name==='control_music'){
            done=ok && a && (arg.action==='pause'?a.paused:(!a.paused && !a.error && a.readyState>=2 && (arg.action==='play'||a.src!==before)));
          }else if(o.name==='set_theme')done=ok && document.documentElement.getAttribute('data-theme')===arg.mode;
          else if(o.name==='toggle_lyric')done=ok && document.body.classList.contains('lyric-on')===(arg.show!==false);
          if(done){acted++;noteAct(o.name,arg);resolve();return;}
          if(ok && Date.now()-start<3500){setTimeout(check,100);return;}
          failed=o.name==='control_music'?'这次没确认播放器的状态，看看左下角吧':'这下没确认成功，麻烦看一眼页面';
          resolve();
        }
        check();
      });
    }

    function processLine(line) {
      if (!line) { evt = ''; return; }
      if (line.charAt(0) === ':') return;

      /* 事件名。后端推工具调用时是 event: act + data: {...} */
      if (line.indexOf('event:') === 0) {
        evt = line.slice(6).trim();
        return;
      }

      if (line.indexOf('data:') !== 0) return;

      var payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;

      if (evt === 'act') {
        try {
          var o = JSON.parse(payload);
          if(o && o.name)actions.push(o);
        } catch (e) {}
        return;
      }

      /* 服务端自己检索的痕迹。前端不执行任何东西，只记一笔 */
      if (evt === 'note') {
        try {
          var n = JSON.parse(payload);
          if (n && n.t) noteAct('__note', { text: String(n.t) });
        } catch (e) {}
        return;
      }

      try {
        var j = JSON.parse(payload);
        var d = j.choices && j.choices[0] && j.choices[0].delta;
        var t = d && d.content;
        if (t) {
          var firstChunk = !STATE.speaking;
          STATE.speaking = true;
          if (firstChunk) syncShortcuts();
          full += t;
          if (el.live) {
            renderRich(el.live, stripAct(full));
            if (full === t && el.live.animate && !reduced.matches) {
              el.live.animate([{ opacity: .4 }, { opacity: 1 }], { duration: 140 });
            }
          }
          if (followLog) scrollLog();
        }
      } catch (e) {}
    }

    function complete(){
      return actions.reduce(function(p,o){return p.then(function(){return verify(o);});},Promise.resolve()).then(function(){
        return {text:failed || full, acts:acted};
      });
    }
    function pump(){
      return reader.read().then(function (r) {
        if (r.done) {
          buf += decoder.decode();
          if (buf) processLine(buf.replace(/\r$/, ''));
          return complete();
        }
        buf += decoder.decode(r.value, { stream: true });

        var idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          var line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          processLine(line);
        }
        return pump();
      });
    }

    if(!reader) return res.text().then(function(t){
      t.split(/\r?\n/).forEach(processLine);
      return complete();
    });
    return pump();
  }

  function errorLine(err) {
    var m = String((err && err.message) || '');
    if (m.indexOf('no-key') >= 0) return '我现在有点迷糊，暂时接不上话，晚点再来找我吧';
    if (m.indexOf('quota') >= 0) return '今天聊了好久了，歇歇吧，明天再接着说';
    if (m.indexOf('rate') >= 0) return '慢一点呀，我差点没跟上，等我一下';
    return '刚才好像走神断线了，等会儿再叫我吧';
  }

  // 只在模型有空间时自动展示。收起不改变用户拖动保存的位置。
  var placementFrame = 0;
  function shouldPark(withBubble) {
    if (document.body.classList.contains('music-page') || compact.matches) return true;
    var content = document.getElementById('content-inner');
    if (!content) return false;
    var bounds = content.getBoundingClientRect();
    var modelBox = el.root.getBoundingClientRect();
    var left = withBubble ? modelBox.right - modelBox.width * .88 - 456 : modelBox.left;
    return bounds.top < modelBox.bottom && bounds.bottom > modelBox.top - 48 &&
      bounds.left < modelBox.right && bounds.right > left;
  }

  function updatePlacement() {
    if (!el.root || drag.on) return;
    var host = document.getElementById('blog-info');
    if (host && el.trigger.parentNode !== host) host.prepend(el.trigger);
    var active = (STATE.open || STATE.ambient) && STATE.interacted;
    var parked = !active && shouldPark(false);
    if (STATE.open && !STATE.interacted && (parked || shouldPark(true))) closeBubble();
    var changed = parked !== el.root.classList.contains('is-parked');
    el.root.classList.toggle('is-parked', parked);
    el.trigger.hidden = !parked;
    el.hit.tabIndex = parked ? -1 : 0;
    document.body.classList.toggle('l2d-on', el.root.classList.contains('is-on') && !parked);
    if (changed) onVisibility();
    if (!parked && !STATE.booting && !STATE.ready && !el.root.classList.contains('is-failed') &&
        !(reduced.matches && el.root.classList.contains('is-on'))) boot();
  }

  function schedulePlacement() {
    if (placementFrame) return;
    placementFrame = requestAnimationFrame(function () {
      placementFrame = 0;
      updatePlacement();
    });
  }

  function syncViewport() {
    var view = window.visualViewport;
    var height = view ? view.height : window.innerHeight;
    var bottom = view ? Math.max(0, window.innerHeight - height - view.offsetTop) : 0;
    el.root.style.setProperty('--chat-height', Math.round(height) + 'px');
    el.root.style.setProperty('--keyboard', Math.round(bottom) + 'px');
    el.root.classList.toggle('low-space', height < 530);
  }

  function openInvitation() {
    if (location.hash !== shareHash) return false;
    history.replaceState(history.state, '', location.pathname + location.search);
    boot();
    drag.justDragged = false;
    onPoke();
    return true;
  }

  function schedule() {
    buildDom();
    loadPos();
    syncViewport();
    window.addEventListener('scroll', schedulePlacement, { passive: true });
    window.addEventListener('resize', function () {
      syncViewport();
      schedulePlacement();
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncViewport);
      window.visualViewport.addEventListener('scroll', syncViewport);
    }
    window.addEventListener('hashchange', openInvitation);
    reduced.addEventListener('change', function () {
      onVisibility();
      schedulePlacement();
    });
    if (openInvitation()) return;
    if (shouldPark(false)) updatePlacement();
    else setTimeout(updatePlacement, CFG.delay);
  }

  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule);

  document.addEventListener('pjax:complete', function () {
    if (el.root && !el.root.isConnected) {
      document.body.appendChild(el.root);
    }
    if (!el.root || openInvitation()) return;
    if (STATE.open) closeBubble();
    if (STATE.ambient && document.body.classList.contains('music-page')) closeAmbient();
    syncShortcuts();
    schedulePlacement();
  });
})();
