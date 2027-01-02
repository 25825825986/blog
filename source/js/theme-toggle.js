/*!
 * 顶部导航主题切换按钮
 *
 * 主题把 #darkmode 放在右下角「设置」折叠面板（#rightside-config-hide）里，
 * 要先点齿轮展开才能点到。这里在运行时把它搬到顶部导航右侧、紧挨搜索按钮，
 * 并接管它的点击切换，让按钮脱离 #rightside 后仍保持完整的明暗切换行为。
 *
 * 不改 themes/：按钮节点和 id 都原样保留，auto-theme.js（按时段自动切换）、
 * motion.js（圆形扩散切屏）、live2d.js（看板娘 set_theme）、music-player.js
 * 仍然通过 #darkmode 找到并点击它。
 *
 * PJAX 会替换 #body-wrap（含导航）和 #rightside-config-hide（含按钮），
 * 所以首次加载与每次 pjax:complete 都要重新挂载一次。
 */
;(function () {
  'use strict'

  /* 与主题 main.js 的 handleThemeChange 保持一致：通知注册了主题变化回调的
     插件（评论、图表等）同步切换配色。 */
  function runThemeChangeHooks (mode) {
    var hooks = window.globalFn && window.globalFn.themeChange
    if (!hooks) return

    Object.keys(hooks).forEach(function (key) {
      var fn = hooks[key]
      if (typeof fn !== 'function') return

      if (key === 'disqus' || key === 'disqusjs') {
        setTimeout(function () { fn(mode) }, 300)
      } else {
        fn(mode)
      }
    })
  }

  /* 手动偏好仅持续到下一次本地时间边界（08:00 / 19:00）。
     直接保存 Butterfly 兼容的数据结构，避免浮点天数和两次读钟之间的误差。 */
  function saveManualTheme (mode) {
    try {
      var now = new Date()
      var next = new Date(now.getTime())
      var hour = now.getHours()
      if (hour >= 19) next.setDate(next.getDate() + 1)
      next.setHours(hour >= 8 && hour < 19 ? 19 : 8, 0, 0, 0)
      // Butterfly 的 get() 用 > 判断过期；减 1ms 让边界整点也立即失效。
      localStorage.setItem('theme', JSON.stringify({ value: mode, expiry: next.getTime() - 1, boundaryVersion: 1 }))
    } catch (e) {}
  }

  /* 复刻主题 rightSideFn.darkmode 的切换流程：
     activate -> Snackbar 提示（若开启）-> 保存手动偏好 -> 回调 */
  function applyTheme (mode, isAuto) {
    var html = document.documentElement
    var btf = window.btf

    if (btf && typeof btf.activateDarkMode === 'function' && typeof btf.activateLightMode === 'function') {
      mode === 'dark' ? btf.activateDarkMode() : btf.activateLightMode()
    } else {
      html.setAttribute('data-theme', mode)
    }

    if (typeof GLOBAL_CONFIG !== 'undefined' && GLOBAL_CONFIG.Snackbar !== undefined &&
      btf && typeof btf.snackbarShow === 'function') {
      btf.snackbarShow(mode === 'dark' ? GLOBAL_CONFIG.Snackbar.day_to_night : GLOBAL_CONFIG.Snackbar.night_to_day)
    }

    if (!isAuto) saveManualTheme(mode)

    runThemeChangeHooks(mode)
  }

  function toggleTheme (isAuto) {
    var html = document.documentElement
    var current = html.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
    applyTheme(current === 'dark' ? 'light' : 'dark', isAuto)
  }

  /* 文案跟着当前模式走：按钮上显示的是「下一站」而不是含糊的「切换」 */
  function syncButton (btn) {
    if (!btn) return
    var dark = document.documentElement.getAttribute('data-theme') === 'dark'
    var label = dark ? '切换到日间模式' : '切换到夜间模式'
    btn.title = label
    btn.setAttribute('aria-label', label)
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false')
  }

  function bindToggle (btn) {
    if (btn.dataset.themeToggleBound === '1') return
    btn.dataset.themeToggleBound = '1'

    btn.addEventListener('click', function () {
      toggleTheme(btn.dataset.autoThemeSwitch === '1')
      syncButton(btn)
    })
  }

  function mount () {
    var btn = document.getElementById('darkmode')
    if (!btn) return

    bindToggle(btn)

    var nav = document.getElementById('nav')
    var menus = document.getElementById('menus')
    if (!nav || !menus) return

    if (!nav.contains(btn)) {
      /* 右侧操作区：把搜索按钮包进来，主题按钮放最左，搜索仍然贴最右。
         #menus 在 custom.css 里是 display: contents，.nav-right 直接作为 #nav 的网格项。 */
      var wrapper = menus.querySelector('.nav-right')
      if (!wrapper) {
        wrapper = document.createElement('div')
        wrapper.className = 'nav-right'

        var search = document.getElementById('search-button')
        if (search && search.parentNode === menus) {
          menus.insertBefore(wrapper, search)
          wrapper.appendChild(search)
        } else {
          menus.appendChild(wrapper)
        }
      }

      wrapper.insertBefore(btn, wrapper.firstChild)
    }

    syncButton(btn)
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount)
  } else {
    mount()
  }

  document.addEventListener('pjax:complete', mount)

  /* 自动切换（auto-theme.js）或别的脚本直接改 data-theme 时也要同步文案 */
  if (window.MutationObserver) {
    new MutationObserver(function () {
      syncButton(document.querySelector('#nav #darkmode') || document.getElementById('darkmode'))
    }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    })
  }
})()
