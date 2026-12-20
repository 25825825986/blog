/*!
 * 夜间主题 · 星空与流星背景
 *
 * 仅在 data-theme="dark" 且页面可见时运行单一 rAF 循环；
 * 切回浅色主题、页面切后台或系统开启 prefers-reduced-motion 时立即停帧并清画布。
 */
;(function () {
  'use strict'

  var canvas = document.getElementById('universe')
  if (!canvas) return

  var ctx = canvas.getContext('2d')
  if (!ctx) return

  var reduceMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduceMotion) return

  var SPEED = 0.05
  var COLOR_GIANT = '180,184,240'
  var COLOR_STAR = '226,225,142'
  var COLOR_COMET = '226,225,224'

  var W = 0
  var H = 0
  var starCount = 0
  var stars = []
  var firstPass = true
  var running = false
  var rafId = 0
  var resizeTimer = null

  function chance (pct) {
    return Math.floor(Math.random() * 1000) + 1 < pct * 10
  }

  function rand (min, max) {
    return Math.random() * (max - min) + min
  }

  function Star () {
    this.reset()
  }

  Star.prototype.reset = function () {
    this.giant = chance(3)
    this.comet = !this.giant && !firstPass && chance(10)
    this.x = rand(0, Math.max(10, W - 10))
    this.y = rand(0, H)
    this.r = rand(1.1, 2.6)
    var cometFlag = this.comet ? 1 : 0
    this.dx = rand(SPEED, 6 * SPEED) + cometFlag * SPEED * rand(50, 120) + 2 * SPEED
    this.dy = -rand(SPEED, 6 * SPEED) - cometFlag * SPEED * rand(50, 120)
    this.fadingOut = null
    this.fadingIn = true
    this.opacity = 0
    this.opacityThresh = rand(0.2, 1 - 0.4 * cometFlag)
    this.do = rand(0.0005, 0.002) + 0.001 * cometFlag
  }

  Star.prototype.fadeIn = function () {
    if (this.fadingIn) {
      this.fadingIn = !(this.opacity > this.opacityThresh)
      this.opacity += this.do
    }
  }

  Star.prototype.fadeOut = function () {
    if (this.fadingOut) {
      this.fadingOut = !(this.opacity < 0)
      this.opacity -= this.do / 2
      if (this.x > W || this.y < 0) {
        this.fadingOut = false
        this.reset()
      }
    }
  }

  Star.prototype.move = function () {
    this.x += this.dx
    this.y += this.dy
    if (this.fadingOut === false) this.reset()
    if (this.x > W - W / 4 || this.y < 0) this.fadingOut = true
  }

  Star.prototype.draw = function () {
    if (this.opacity <= 0) return

    if (this.giant) {
      ctx.beginPath()
      ctx.fillStyle = 'rgba(' + COLOR_GIANT + ',' + this.opacity + ')'
      ctx.arc(this.x, this.y, 2, 0, Math.PI * 2, false)
      ctx.fill()
    } else if (this.comet) {
      ctx.beginPath()
      ctx.fillStyle = 'rgba(' + COLOR_COMET + ',' + this.opacity + ')'
      ctx.arc(this.x, this.y, 1.5, 0, Math.PI * 2, false)
      ctx.fill()
      /* 用 fillRect 逐段绘制尾迹，避免 rect()+fill() 累积路径重复重绘 */
      for (var t = 0; t < 20; t++) {
        var alpha = this.opacity * (1 - t / 20)
        if (alpha <= 0) break
        ctx.fillStyle = 'rgba(' + COLOR_COMET + ',' + alpha + ')'
        ctx.fillRect(this.x - (this.dx / 4) * t, this.y - (this.dy / 4) * t - 2, 2, 2)
      }
    } else {
      ctx.fillStyle = 'rgba(' + COLOR_STAR + ',' + this.opacity + ')'
      ctx.fillRect(this.x, this.y, this.r, this.r)
    }
  }

  function resize () {
    W = window.innerWidth
    H = window.innerHeight
    starCount = Math.round(W * 0.216)
    canvas.width = W
    canvas.height = H

    while (stars.length < starCount) stars.push(new Star())
    if (stars.length > starCount) stars.length = starCount
  }

  function drawFrame () {
    ctx.clearRect(0, 0, W, H)
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i]
      s.move()
      s.fadeIn()
      s.fadeOut()
      s.draw()
    }
  }

  function isDark () {
    return document.documentElement.getAttribute('data-theme') === 'dark'
  }

  function tick () {
    if (!running) return
    drawFrame()
    rafId = window.requestAnimationFrame(tick)
  }

  function start () {
    if (running || document.hidden || !isDark()) return
    running = true
    rafId = window.requestAnimationFrame(tick)
  }

  function stop (clear) {
    running = false
    if (rafId) {
      window.cancelAnimationFrame(rafId)
      rafId = 0
    }
    if (clear) ctx.clearRect(0, 0, W, H)
  }

  function sync () {
    if (isDark() && !document.hidden) start()
    else stop(!isDark())
  }

  resize()
  setTimeout(function () { firstPass = false }, 50)

  new MutationObserver(sync).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme']
  })

  document.addEventListener('visibilitychange', sync)

  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(resize, 180)
  })

  sync()
})()
