/* ============================================================================
 * source/js/motion.js —— 全站微动效增强（PJAX 兼容 + 尊重 prefers-reduced-motion）
 * ----------------------------------------------------------------------------
 * 1. 顶部 PJAX 切换进度条（pjax:send / pjax:complete）
 * 2. 导航栏底边阅读进度条（rAF 节流）
 * 3. 导航栏滑动磨砂胶囊指示器
 * 4. 文章卡片与侧边栏卡片滚动渐进显隐（IntersectionObserver）
 * 5. 卡片微光晕随鼠标轻移（CSS 变量 --mx / --my）
 * 6. 昼夜切换圆形扩散（View Transitions API，不支持时优雅降级）
 * ========================================================================== */
(function () {
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var pjaxBar = null;
  var readBar = null;
  var scrollRaf = 0;
  var revealIO = null;
  var navPill = null;

  /* 1. 顶部 PJAX 进度条 */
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
  }

  function finishPjaxBar() {
    if (!pjaxBar) return;
    pjaxBar.classList.remove('is-loading');
    pjaxBar.classList.add('is-done');
    setTimeout(function () {
      if (pjaxBar) pjaxBar.classList.remove('is-done');
    }, 360);
  }

  /* 2. 导航栏阅读进度条 */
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
    updateReadProgress();
  }

  function updateReadProgress() {
    scrollRaf = 0;
    if (!readBar) return;
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var ratio = max > 40 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    readBar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    readBar.classList.toggle('is-visible', window.scrollY > 36 && !document.body.classList.contains('music-page'));
  }

  function onScroll() {
    if (!scrollRaf) scrollRaf = requestAnimationFrame(updateReadProgress);
  }

  /* 3. 导航栏滑动磨砂胶囊 */
  function mountNavPill() {
    if (reduced) return;
    var container = document.querySelector('#menus .menus_items');
    if (!container || container.dataset.pillBound === '1') return;
    container.dataset.pillBound = '1';
    container.style.position = 'relative';

    navPill = document.createElement('span');
    navPill.className = 'nav-slide-pill';
    navPill.setAttribute('aria-hidden', 'true');
    container.insertBefore(navPill, container.firstChild);

    var items = container.querySelectorAll('.menus_item');
    items.forEach(function (item) {
      item.addEventListener('mouseenter', function () {
        var cRect = container.getBoundingClientRect();
        var iRect = item.getBoundingClientRect();
        navPill.style.width = iRect.width + 'px';
        navPill.style.transform = 'translate3d(' + (iRect.left - cRect.left) + 'px, 0, 0)';
        navPill.style.opacity = '1';
      });
    });

    container.addEventListener('mouseleave', function () {
      navPill.style.opacity = '0';
    });
  }

  /* 4. 文章卡片与侧边栏卡片滚动渐进显隐 */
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
    revealIO = new IntersectionObserver(function (entries) {
      var batchIdx = 0;
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        el.style.transitionDelay = Math.min(batchIdx * 55, 220) + 'ms';
        batchIdx++;
        el.classList.add('is-revealed');
        el.classList.remove('is-reveal-pending');
        revealIO.unobserve(el);
        setTimeout(function () { el.style.transitionDelay = ''; }, 680);
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.04 });

    pending.forEach(function (el) { revealIO.observe(el); });
  }

  /* 5. 卡片微光晕随鼠标轻移 */
  function bindCardGlow() {
    if (reduced || window.matchMedia('(pointer: coarse)').matches) return;
    var cards = document.querySelectorAll('#recent-posts .recent-post-item, #aside-content .card-widget');
    cards.forEach(function (card) {
      if (card.dataset.glowBound === '1') return;
      card.dataset.glowBound = '1';
      card.addEventListener('pointermove', function (e) {
        var r = card.getBoundingClientRect();
        card.style.setProperty('--mx', (e.clientX - r.left).toFixed(1) + 'px');
        card.style.setProperty('--my', (e.clientY - r.top).toFixed(1) + 'px');
      });
    });
  }

  /* 6. 昼夜切换圆形扩散（View Transitions API） */
  function bindThemeRipple() {
    if (reduced || typeof document.startViewTransition !== 'function') return;
    var btn = document.getElementById('darkmode');
    if (!btn || btn.dataset.rippleBound === '1') return;
    btn.dataset.rippleBound = '1';

    btn.addEventListener('click', function (e) {
      if (btn.dataset.rippleRunning === '1') return;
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
