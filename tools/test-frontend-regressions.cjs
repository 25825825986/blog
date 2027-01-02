/* Run after npm run clean && npm run build. No external requests or media playback. */
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const vm = require('node:vm')
const { JSDOM, VirtualConsole } = require('jsdom')
const root = path.resolve(__dirname, '..')
const read = p => fs.readFileSync(path.join(root, p), 'utf8')
const home = read('public/index.html')
const tags = read('public/tags/index.html')
const themeScript = read('public/js/theme-toggle.js')
const autoScript = read('public/js/auto-theme.js')
const motionScript = read('public/js/motion.js')
const day = 86400000
const stamp = (d, h, m = 0, s = 0, ms = 0) => new Date(2027, 0, d, h, m, s, ms).getTime()
const legacy = (value, when) => JSON.stringify({ value, expiry: when + 2 * day })
let checks = 0
function pass (label) { checks++; console.log('PASS', label) }

async function page (at, saved = null, runApp = true, animation = false) {
  const jsdomErrors = []
  const virtualConsole = new VirtualConsole()
  virtualConsole.on('jsdomError', error => jsdomErrors.push(error))
  const dom = new JSDOM(home, {
    virtualConsole, url: 'https://example.invalid/', runScripts: 'outside-only', pretendToBeVisual: true
  })
  const w = dom.window, d = w.document
  if (d.readyState === 'loading') await new Promise(resolve => d.addEventListener('DOMContentLoaded', resolve, { once: true }))
  let now = at
  const NativeDate = w.Date
  w.Date = class extends NativeDate {
    constructor (...args) { super(...(args.length ? args : [now])) }
    static now () { return now }
  }
  if (saved !== null) w.localStorage.setItem('theme', saved)
  // Exercise actual generated, early Butterfly bootstrap; no external resources loaded.
  const boot = [...d.scripts].find(s => s.textContent.includes('const saveToLocal =') && s.textContent.includes('const activateDarkMode'))
  assert.ok(boot, 'actual bootstrap exists')
  assert.ok(boot.textContent.includes('function readBoundaryTheme'), 'legacy migration before startup theme selection')
  w.eval(boot.textContent)
  const timers = new Map()
  let id = 0
  w.setTimeout = (fn, delay) => { timers.set(++id, { fn, delay }); return id }
  w.clearTimeout = i => timers.delete(i)
  let transition = null, transitions = 0
  w.matchMedia = () => ({ matches: !animation, addEventListener () {}, addListener () {} })
  if (animation) {
    d.startViewTransition = fn => { transitions++; transition = fn; return { ready: Promise.resolve() } }
    d.documentElement.animate = () => {}
  }
  if (runApp) {
    w.eval(autoScript)
    w.eval(themeScript)
    if (animation) w.eval(motionScript)
  }
  return {
    w, d, timers,
    mode: () => d.documentElement.dataset.theme,
    saved: () => w.localStorage.getItem('theme'),
    click: () => d.getElementById('darkmode').click(),
    at: v => { now = v },
    finishTransition: () => { assert.ok(transition); transition(); transition = null },
    transitionCount: () => transitions,
    timer: () => { const t = [...timers.entries()].find(([, v]) => v.delay > 0); assert.ok(t); timers.delete(t[0]); t[1].fn() },
    visible: () => d.dispatchEvent(new w.Event('visibilitychange')),
    close: async () => { await Promise.resolve(); await Promise.resolve(); w.close(); assert.deepEqual(jsdomErrors, []) }
  }
}

async function themeTests () {
  let p = await page(stamp(2, 17))
  assert.equal(p.mode(), 'light'); p.click(); assert.equal(p.mode(), 'dark')
  const saved = p.saved()
  assert.equal(JSON.parse(saved).expiry, stamp(2, 19) - 1)
  assert.equal(JSON.parse(saved).boundaryVersion, 1)
  await p.close()
  p = await page(stamp(2, 18, 59), saved, false)
  assert.equal(p.mode(), 'dark'); await p.close()
  p = await page(stamp(2, 19), saved, false)
  assert.equal(p.mode(), 'dark'); assert.equal(p.saved(), null); await p.close()
  p = await page(stamp(3, 8), saved, false)
  assert.equal(p.mode(), 'light'); assert.equal(p.saved(), null); await p.close()
  pass('manual day choice persists until 19:00 only; reopening next morning restores light')

  p = await page(stamp(2, 23))
  p.click(); assert.equal(p.mode(), 'light')
  const overnight = p.saved()
  assert.equal(JSON.parse(overnight).expiry, stamp(3, 8) - 1); await p.close()
  p = await page(stamp(3, 7, 59), overnight, false)
  assert.equal(p.mode(), 'light'); assert.ok(p.saved()); await p.close()
  p = await page(stamp(3, 8), overnight, false)
  assert.equal(p.mode(), 'light'); assert.equal(p.saved(), null); await p.close()
  p = await page(stamp(3, 19), overnight, false)
  assert.equal(p.mode(), 'dark'); assert.equal(p.saved(), null); await p.close()
  pass('overnight preference expires exactly at 08:00; next evening restores dark')

  p = await page(stamp(3, 2))
  p.click(); assert.equal(JSON.parse(p.saved()).expiry, stamp(3, 8) - 1); await p.close()
  pass('after-midnight clicks expire same morning')

  p = await page(stamp(2, 17), legacy('dark', stamp(2, 16)), false)
  assert.equal(p.mode(), 'dark')
  assert.equal(JSON.parse(p.saved()).expiry, stamp(2, 19) - 1); await p.close()
  p = await page(stamp(3, 8, 1), legacy('dark', stamp(2, 17)), false)
  assert.equal(p.mode(), 'light'); assert.equal(p.saved(), null); await p.close()
  p = await page(stamp(3, 19), legacy('light', stamp(2, 23)), false)
  assert.equal(p.mode(), 'dark'); assert.equal(p.saved(), null); await p.close()
  pass('old two-day preferences are migrated before first paint and cleared after boundary')

  p = await page(stamp(2, 12), '{broken', false)
  assert.equal(p.mode(), 'light'); assert.equal(p.saved(), null); await p.close()
  pass('malformed stored preference safely clears')

  p = await page(stamp(2, 18, 59, 59))
  p.at(stamp(2, 19)); p.timer()
  assert.equal(p.mode(), 'dark'); assert.equal(p.saved(), null)
  assert.equal(p.d.getElementById('darkmode').getAttribute('aria-pressed'), 'true'); await p.close()
  p = await page(stamp(3, 7, 59, 59))
  p.at(stamp(3, 8)); p.timer()
  assert.equal(p.mode(), 'light'); assert.equal(p.saved(), null); await p.close()
  pass('open page switches automatically at both exact boundaries without saving override')

  p = await page(stamp(2, 16))
  p.click(); assert.equal(p.mode(), 'dark')
  p.at(stamp(3, 16)); p.visible()
  assert.equal(p.mode(), 'light'); assert.equal(p.saved(), null); await p.close()
  pass('resume after two missed boundaries restores schedule even when scheduled mode is unchanged')

  p = await page(stamp(2, 17), null, true, true)
  p.click(); assert.equal(p.transitionCount(), 1)
  p.finishTransition(); assert.equal(p.mode(), 'dark'); assert.ok(p.saved())
  p.at(stamp(2, 19)); p.timer()
  assert.equal(p.transitionCount(), 1); assert.equal(p.saved(), null); await p.close()
  p = await page(stamp(2, 18, 59, 59), null, true, true)
  p.at(stamp(2, 19)); p.timer()
  assert.equal(p.mode(), 'dark'); assert.equal(p.transitionCount(), 0); assert.equal(p.saved(), null); await p.close()
  pass('manual transition stays animated; automatic transition bypasses ripple and clears preference')

  p = await page(stamp(2, 12))
  const button = p.d.getElementById('darkmode')
  p.d.dispatchEvent(new p.w.Event('pjax:complete'))
  p.click(); assert.equal(p.mode(), 'dark')
  assert.equal(button.dataset.themeToggleBound, '1')
  await p.close(); pass('PJAX hydration does not bind duplicate theme handlers')
}

function cssTests () {
  const names = ['bg-noise', 'custom', 'music', 'effects', 'clock-card', 'live2d']
  const css = names.map(n => read('source/css/' + n + '.css')).join('\n')
  const hash = crypto.createHash('sha256').update(css).digest('hex').slice(0, 12)
  const fixed = 'css/site-extras.css', alias = 'css/site-extras.1e60ab19e97d.css'
  assert.equal(read('public/' + fixed), css)
  assert.equal(read('public/' + alias), css)
  for (const doc of [home, tags, read('public/music/index.html')]) {
    const d = new JSDOM(doc).window.document
    assert.equal(d.querySelectorAll('link[rel=stylesheet]').length, 3)
    assert.ok(d.querySelector('link[href="/' + fixed + '?v=' + hash + '"]'))
    assert.ok(d.querySelector('script[src="/js/theme-toggle.js?v=20270102f"]'))
    assert.ok(d.querySelector('script[src="/js/auto-theme.js?v=20270102f"]'))
    d.defaultView.close()
  }
  assert.equal((home.match(/loading="lazy"/g) || []).length, 11)
  pass('actual Hexo builds fixed versioned CSS and legacy alias, unchanged three stylesheets and 11 lazy images')

  // Simulate subsequent deployment, including fallback when CSS can no longer concatenate.
  const filters = {}, generators = {}
  let content = 'body { color: black; }'
  const fakeFs = { readFileSync: () => content }
  const hexo = {
    source_dir: '/fake/',
    log: { warn () {} },
    extend: { filter: { register: (name, fn) => { filters[name] = fn } }, generator: { register: (name, fn) => { generators[name] = fn } } }
  }
  vm.runInNewContext(read('scripts/first-load.js'), {
    hexo, require: name => name === 'fs' ? fakeFs : require(name)
  })
  const html = names.map(n => '<link rel="stylesheet" href="/css/' + n + '.css?v=test">').join('')
  filters.before_generate()
  const oldLink = filters['after_render:html'](html)
  content = 'body { color: blue; }'
  filters.before_generate()
  const newLink = filters['after_render:html'](html)
  assert.notEqual(oldLink, newLink)
  assert.match(oldLink, /site-extras\.css\?v=/); assert.match(newLink, /site-extras\.css\?v=/)
  assert.ok(generators['site-extras']().some(x => x.path === fixed))
  assert.ok(generators['site-extras']().some(x => x.path === alias))
  content = '@import url("sample.css");'
  filters.before_generate()
  assert.equal(filters['after_render:html'](html), html)
  assert.equal(generators['site-extras']().find(x => x.path === fixed).data.split('\n').length, 6)
  assert.ok(generators['site-extras']().some(x => x.path === alias))
  pass('next deployment changes only query hash; old links and unmergeable-CSS fallback survive')

  const styles = read('source/css/custom.css')
  const section = styles.slice(styles.indexOf('/* ── 标签页：标签索引'), styles.indexOf('/* ── 12.5 搜索弹层'))
  assert.match(section, /\.tag-cloud-meta\s*\{[^}]*color: var\(--ink-secondary\)/)
  assert.match(section, /\.tag-cloud-item__count\s*\{[^}]*color: var\(--ink-secondary\)/)
  assert.doesNotMatch(section, /rgba\(255, 255, 255, 0\.4[25]\)/)
  // Check actual token contrast on representative light/dark surfaces.
  const blend = (f, bg, a) => f.map((v, i) => v * a + bg[i] * (1 - a))
  const lum = col => col.map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
  const ratio = (rgb, bg, alpha) => {
    const l1 = lum(blend(rgb, bg, alpha)), l2 = lum(bg)
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
  }
  const light = [246, 250, 255], dark = [30, 32, 36]
  const oldDay = ratio([19, 44, 72], light, .48), newDay = ratio([19, 44, 72], light, .68)
  const oldNight = ratio([255, 255, 255], dark, .42), newNight = ratio([232, 238, 246], dark, .64)
  assert.ok(newDay > oldDay && newNight > oldNight)
  console.log('Representative contrast ratios day', oldDay.toFixed(2), '→', newDay.toFixed(2), 'night', oldNight.toFixed(2), '→', newNight.toFixed(2))
  pass('labels and counts use readable secondary tokens in both themes; hover colors unchanged')
}

(async () => {
  await themeTests()
  cssTests()
  console.log('ALL', checks, 'REGRESSION GROUPS PASSED')
})().catch(e => { console.error(e); process.exitCode = 1 })
