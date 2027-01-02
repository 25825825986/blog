/*!
 * 按访问者本地时间自动切换明暗主题
 *
 * 08:00 进入明色，19:00 进入暗色。首屏由 Butterfly 的
 * darkmode.autoChangeMode 提前设定，避免页面闪烁；这里只负责
 * 页面持续打开、跨过时间边界时同步主题。
 *
 * 手动切换仍可在两个边界之间生效，到下一个边界会恢复自动模式。
 */
;(function () {
  'use strict'

  var LIGHT_START = 8
  var DARK_START = 19

  var timer = null
  var scheduledMode = null
  var scheduledBoundary = null

  function desiredMode (date) {
    var hour = date.getHours()
    return hour >= LIGHT_START && hour < DARK_START ? 'light' : 'dark'
  }

  function currentMode () {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'
  }

  function clearManualMode () {
    try {
      localStorage.removeItem('theme')
    } catch (e) {}
  }

  function switchMode (mode) {
    if (currentMode() === mode) return

    var button = document.getElementById('darkmode')
    if (button) {
      // 定时切换须同步完成，避免扩散动画延后写入手动主题偏好。
      button.dataset.autoThemeSwitch = '1'
      try {
        button.click()
      } finally {
        delete button.dataset.autoThemeSwitch
      }
      return
    }

    if (window.btf && window.btf.activateDarkMode && window.btf.activateLightMode) {
      mode === 'dark' ? window.btf.activateDarkMode() : window.btf.activateLightMode()
    }
  }

  function nextBoundary (now) {
    var boundary = desiredMode(now) === 'light' ? DARK_START : LIGHT_START
    var next = new Date(now.getTime())

    next.setHours(boundary, 0, 0, 0)
    if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1)

    return next
  }

  function applyAutoMode () {
    var mode = desiredMode(new Date())

    scheduledMode = mode
    switchMode(mode)
    // 清掉手动覆盖；也兼容缓存里仍使用旧版切换按钮的页面。
    clearManualMode()
  }

  function scheduleNextBoundary () {
    if (timer !== null) window.clearTimeout(timer)

    var now = new Date()
    scheduledBoundary = nextBoundary(now).getTime()
    var wait = scheduledBoundary - now.getTime()
    timer = window.setTimeout(function () {
      var current = new Date()
      if (current.getTime() >= scheduledBoundary || desiredMode(current) !== scheduledMode) applyAutoMode()
      scheduleNextBoundary()
    }, Math.max(1, wait))
  }

  /* theme-color 跟着主题走：地址栏/状态栏颜色和页面反差太大很难看。
     首屏那个内联脚本已经设过一次，这里只负责运行中切换后的同步。 */
  function syncThemeColor () {
    try {
      var meta = document.querySelector('meta[name="theme-color"]')
      if (!meta) return
      var dark = document.documentElement.getAttribute('data-theme') === 'dark'
      meta.setAttribute('content', dark ? '#1c1f24' : '#ffffff')
    } catch (e) {}
  }

  scheduledMode = desiredMode(new Date())
  scheduleNextBoundary()
  syncThemeColor()

  if (window.MutationObserver) {
    try {
      new MutationObserver(syncThemeColor).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
      })
    } catch (e) {}
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return
    var now = new Date()
    if (now.getTime() >= scheduledBoundary || desiredMode(now) !== scheduledMode) {
      applyAutoMode()
      scheduleNextBoundary()
    }
  })
})()
