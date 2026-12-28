/*!
 * 无障碍补齐：给没有可访问名称的按钮补 aria-label
 *
 * 主题里有几个按钮只有 class 或 title，读屏软件念出来是「按钮」，没有意义：
 *   - .search-close-button：搜索弹层的关闭按钮，主题 pug 里是空的 <button>
 *   - 带 title 的几个右下角按钮（#darkmode / #go-up 等）：title 在触屏和
 *     部分读屏下不会被当 accessible name 用
 *
 * 不改 themes/：主题升级会把改动冲掉，而且这个文件本来就不该动。
 * 走 after_render:html 改最终 HTML，跟 scripts/tag-cloud.js 同一个思路。
 */

'use strict'

const FIXES = [
  // [匹配用的正则, 要补的 aria-label]
  [/<button class="search-close-button"([^>]*)>/g, '关闭搜索']
]

const TITLED_BUTTON = /<button\b([^>]*\btitle="([^"]+)"[^>]*)>/g

hexo.extend.filter.register('after_render:html', function (str) {
  if (!str || str.indexOf('<button') < 0) return str

  let out = str

  for (const [re, label] of FIXES) {
    out = out.replace(re, (m, attrs) => {
      if (/aria-label=/.test(attrs)) return m
      return `<button class="search-close-button" aria-label="${label}"${attrs}>`
    })
  }

  // title 是英文或太短的就不动，只补中文说明
  out = out.replace(TITLED_BUTTON, (m, attrs, title) => {
    if (/aria-label=/.test(attrs)) return m
    if (!/[一-龥]/.test(title)) return m
    return `<button${attrs} aria-label="${title}">`
  })

  return out
})
