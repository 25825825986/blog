/* ============================================================================
 * source/js/motion.js —— 全站微动效增强（1:1 对齐 demo/motion-prototype.html）
 * ----------------------------------------------------------------------------
 * 1. 首屏入场编排 + 滚动视差（#page-header.full_page #site-info）
 * 2. 顶部 PJAX 进度条 + 内容区淡出微移 + 导航底边阅读进度条 + 导航滑动磨砂胶囊
 * 3. 文章卡片与侧边栏卡片滚动分批入场（IntersectionObserver）
 * 4. 文章卡片磨砂微光跟随（--mx/--my）+ 克制 3D 视差（±1.8°）
 * 5. 昼夜切换圆形扩散（View Transitions API，不支持时优雅降级）
 * 6. 全程 PJAX 兼容，自动尊重 prefers-reduced-motion: reduce
 * ========================================================================== */
(function () {
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var pjaxBar = null;
  var readBar = null;
  var scrollRaf = 0;
  var revealIO = null;
  var navPill = null;

  /* ── 1. 顶部 PJAX 进度条 + 内容淡出微移 ─────────────────────────────────── */
  function ensurePjaxBar() {
    if (pjaxBar && pjaxBar.isConnected) return pjaxBar;
    pjaxBar = document.createElement('div');
    pjaxBar.className = 'site-pjax-bar';
    pjaxBar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(pjaxBar);
    return pjaxBar;
  }

  function startPjaxBar() {
    if (reduced) return;
    var bar = ensurePjaxBar();
    bar.classList.remove('is-done');
    void bar.offsetWidth;
    bar.classList.add('is-loading');
    var content = document.getElementById('content-inner');
    if (content) content.classList.add('is-pjax-out');
  }

  function finishPjaxBar() {
    var content = document.getElementById('content-inner');
    if (content) content.classList.remove('is-pjax-out');
    if (!pjaxBar) return;
    pjaxBar.classList.remove('is-loading');
    pjaxBar.classList.add('is-done');
    setTimeout(function () {
      if (pjaxBar) pjaxBar.classList.remove('is-done');
    }, 360);
  }

  /* ── 2. 首屏入场编排 ───────────────────────────────────────────────────── */
  function mountHeroChoreo() {
    if (reduced) return;
    var header = document.querySelector('#page-header.full_page');
    if (!header) return;
    var info = header.querySelector('#site-info');
    if (!info || info.dataset.choreoBound === '1') return;
    info.dataset.choreoBound = '1';

    var s1 = info.querySelector('#site-title');
    var s2 = info.querySelector('#site-subtitle');
    var s3 = info.querySelector('#site_social_icons');
    if (s1) s1.classList.add('hero-stage', 'hero-stage-1');
    if (s2) s2.classList.add('hero-stage', 'hero-stage-2');
    if (s3) s3.classList.add('hero-stage', 'hero-stage-3');
  }

  /* ── 3. 导航底边阅读进度条 + 首屏滚动视差 ───────────────────────────────── */
  function mountReadProgress() {
    var nav = document.getElementById('nav');
    if (!nav) return;
    readBar = nav.querySelector('.site-read-progress');
    if (!readBar) {
      readBar = document.createElement('span');
      readBar.className = 'site-read-progress';
      readBar.setAttribute('aria-hidden', 'true');
      nav.appendChild(readBar);
    }
    updateScrollEffects();
  }

  function updateScrollEffects() {
    scrollRaf = 0;
    var y = window.scrollY || 0;

    if (readBar) {
      var doc = document.documentElement;
      var max = doc.scrollHeight - window.innerHeight;
      var ratio = max > 40 ? Math.min(1, Math.max(0, y / max)) : 0;
      readBar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
      readBar.classList.toggle('is-visible', y > 36 && !document.body.classList.contains('music-page'));
    }

    if (!reduced) {
      var heroInfo = document.querySelector('#page-header.full_page #site-info');
      if (heroInfo) {
        var vh = window.innerHeight || 800;
        if (y <= vh) {
          var p = Math.min(1, Math.max(0, y / (vh * 0.65)));
          heroInfo.style.transform =
            'translate3d(0,' + (p * 36).toFixed(1) + 'px,0) scale(' + (1 - p * 0.04).toFixed(3) + ')';
          heroInfo.style.opacity = String(Math.max(0, 1 - p * 1.15).toFixed(3));
        }
      }
    }
  }

  function onScroll() {
    if (!scrollRaf) scrollRaf = requestAnimationFrame(updateScrollEffects);
  }

  /* ── 4. 导航栏滑动磨砂胶囊（Sliding Pill） ──────────────────────────────── */
  function mountNavPill() {
    if (reduced) return;
    var container = document.querySelector('#nav .menus_items');
    if (!container) return;
    document.body.classList.add('has-nav-pill');
    if (container.dataset.pillBound === '1') return;
    container.dataset.pillBound = '1';
    container.style.position = 'relative';

    navPill = document.createElement('span');
    navPill.className = 'nav-slide-pill';
    navPill.setAttribute('aria-hidden', 'true');
    container.insertBefore(navPill, container.firstChild);

    function movePill(target) {
      if (!target || !navPill) return;
      var cRect = container.getBoundingClientRect();
      var iRect = target.getBoundingClientRect();
      if (!iRect.width || !iRect.height) return;
      navPill.style.width = iRect.width.toFixed(1) + 'px';
      navPill.style.height = iRect.height.toFixed(1) + 'px';
      navPill.style.transform =
        'translate3d(' + (iRect.left - cRect.left).toFixed(1) + 'px,' +
        (iRect.top - cRect.top).toFixed(1) + 'px,0)';
      navPill.style.opacity = '1';
    }

    var items = container.querySelectorAll('.menus_item');
    items.forEach(function (item) {
      var trigger = item.querySelector(':scope > a.site-page, :scope > span.site-page') || item;
      item.addEventListener('mouseenter', function () { movePill(trigger); });
      trigger.addEventListener('focus', function () { movePill(trigger); });
    });

    container.addEventListener('mouseleave', function () {
      if (navPill) navPill.style.opacity = '0';
    });
  }

  /* ── 5. 滚动分批入场（IntersectionObserver） ───────────────────────────── */
  function mountReveal() {
    if (reduced || !('IntersectionObserver' in window)) return;
    if (revealIO) { revealIO.disconnect(); revealIO = null; }

    var targets = document.querySelectorAll('#recent-posts .recent-post-item, #aside-content .card-widget');
    if (!targets.length) return;

    var vh = window.innerHeight || 800;
    var pending = [];
    targets.forEach(function (el) {
      if (el.classList.contains('is-revealed')) return;
      var rect = el.getBoundingClientRect();
      if (rect.top < vh * 0.96) {
        el.classList.add('is-revealed');
      } else {
        el.classList.add('is-reveal-pending');
        pending.push(el);
      }
    });

    if (!pending.length) return;
    var batchIdx = 0;
    var batchTimer = 0;
    revealIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        el.style.transitionDelay = Math.min(batchIdx * 70, 280) + 'ms';
        batchIdx++;
        clearTimeout(batchTimer);
        batchTimer = setTimeout(function () { batchIdx = 0; }, 160);
        el.classList.add('is-revealed');
        el.classList.remove('is-reveal-pending');
        revealIO.unobserve(el);
        setTimeout(function () { el.style.transitionDelay = ''; }, 780);
      });
    }, { rootMargin: '0px 0px -36px 0px', threshold: 0.12 });

    pending.forEach(function (el) { revealIO.observe(el); });
  }

  /* ── 6. 磨砂卡片微光跟随 + 克制 3D 视差（±1.8°） ───────────────────────── */
  function bindCardGlow() {
    if (reduced || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)) return;

    var postCards = document.querySelectorAll('#recent-posts .recent-post-item');
    postCards.forEach(function (card) {
      if (card.dataset.glowBound === '1') return;
      card.dataset.glowBound = '1';
      card.addEventListener('pointermove', function (e) {
        var r = card.getBoundingClientRect();
        var x = e.clientX - r.left;
        var y = e.clientY - r.top;
        card.style.setProperty('--mx', x.toFixed(1) + 'px');
        card.style.setProperty('--my', y.toFixed(1) + 'px');

        var rx = ((y / r.height) - 0.5) * -3.6;
        var ry = ((x / r.width) - 0.5) * 3.6;
        card.style.transform =
          'perspective(1000px) translateY(-5px) rotateX(' + rx.toFixed(2) + 'deg) rotateY(' + ry.toFixed(2) + 'deg)';
      });
      card.addEventListener('pointerleave', function () {
        card.style.transform = '';
      });
    });

    var sideCards = document.querySelectorAll('#aside-content .card-widget');
    sideCards.forEach(function (card) {
      if (card.dataset.glowBound === '1') return;
      card.dataset.glowBound = '1';
      card.addEventListener('pointermove', function (e) {
        var r = card.getBoundingClientRect();
        card.style.setProperty('--mx', (e.clientX - r.left).toFixed(1) + 'px');
        card.style.setProperty('--my', (e.clientY - r.top).toFixed(1) + 'px');
      });
    });
  }

  /* ── 7. 昼夜切换圆形扩散（View Transitions API） ───────────────────────── */
  function bindThemeRipple() {
    if (reduced || typeof document.startViewTransition !== 'function') return;
    var btn = document.getElementById('darkmode');
    if (!btn || btn.dataset.rippleBound === '1') return;
    btn.dataset.rippleBound = '1';

    btn.addEventListener('click', function (e) {
      // 自动时段切换必须同步完成；人工点击仍保留圆形扩散动画。
      if (btn.dataset.autoThemeSwitch === '1' || btn.dataset.rippleRunning === '1') return;
      e.preventDefault();
      e.stopImmediatePropagation();

      var x = e.clientX || window.innerWidth - 36;
      var y = e.clientY || window.innerHeight - 96;
      var endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      );

      var vt = document.startViewTransition(function () {
        btn.dataset.rippleRunning = '1';
        btn.click();
        btn.dataset.rippleRunning = '';
      });

      vt.ready.then(function () {
        document.documentElement.animate(
          {
            clipPath: [
              'circle(0px at ' + x + 'px ' + y + 'px)',
              'circle(' + endRadius.toFixed(1) + 'px at ' + x + 'px ' + y + 'px)'
            ]
          },
          {
            duration: 520,
            easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)'
          }
        );
      }).catch(function () {});
    }, true);
  }

  function hydrate() {
    mountHeroChoreo();
    mountReadProgress();
    mountNavPill();
    mountReveal();
    bindCardGlow();
    bindThemeRipple();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', hydrate);
  } else {
    hydrate();
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  document.addEventListener('pjax:send', startPjaxBar);
  document.addEventListener('pjax:complete', function () {
    finishPjaxBar();
    hydrate();
  });
})();
