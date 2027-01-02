/*!
 * 在 Butterfly 首屏内联引导代码读取偏好之前，迁移旧版保存的 2 天手动偏好。
 * 不增加请求，不修改主题子模块；新版数据沿用 Butterfly 的 value / expiry 结构。
 */
'use strict'

function readBoundaryTheme () {
  try {
    const raw = localStorage.getItem('theme')
    if (!raw) return
    const saved = JSON.parse(raw)
    if (!saved || !['dark', 'light'].includes(saved.value) || !Number.isFinite(saved.expiry)) {
      localStorage.removeItem('theme')
      return
    }
    if (saved.boundaryVersion !== 1) {
      // 旧版切换按钮约定 TTL=2 天，因此可以还原原始点击时间。
      const written = new Date(saved.expiry - 2 * 86400000)
      const hour = written.getHours()
      if (hour >= 19) written.setDate(written.getDate() + 1)
      written.setHours(hour >= 8 && hour < 19 ? 19 : 8, 0, 0, 0)
      saved.expiry = written.getTime() - 1
      saved.boundaryVersion = 1
      // 先判断是否过期，再持久化，避免写回过期的记录。
      if (Date.now() <= saved.expiry) localStorage.setItem('theme', JSON.stringify(saved))
    }
    if (Date.now() > saved.expiry) {
      localStorage.removeItem('theme')
      return
    }
    return saved.value
  } catch (e) {
    try { localStorage.removeItem('theme') } catch (ignored) {}
  }
}

hexo.extend.filter.register('after_render:html', html => {
  if (!html) return html
  return html.replace("const theme = saveToLocal.get('theme')",
    'const theme = (' + readBoundaryTheme.toString() + ')()')
})
