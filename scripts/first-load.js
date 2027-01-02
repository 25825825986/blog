/*!
 * 首次加载：合并同目录且顺序固定的站内 CSS；只延迟首页折叠线下的文章封面。
 * 不修改 Butterfly 子模块，不改 CSS 规则；页面上若不再是这组连续链接，
 * 自动退回原链接。固定路径 + 内容指纹查询参数，避免旧 HTML 在部署后请求 404。
 */
'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const files = ['bg-noise', 'custom', 'music', 'effects', 'clock-card', 'live2d']
const linkPattern = new RegExp(files.map(name =>
  '<link rel="stylesheet" href="/css/' + name + '\\.css(?:\\?[^"]*)?"\\s*/?>'
).join('\\s*'))

// 兼容已上线的旧 HTML（Pages 的缓存仍可能引用第一版内容指纹文件名）。
const bundlePath = 'css/site-extras.css'
const legacyPath = 'css/site-extras.1e60ab19e97d.css'
// 合并条件不成立时，旧 HTML 的合并链接仍能按原顺序加载各独立样式。
const fallbackCss = files.map(name => '@import url("./' + name + '.css");').join('\n')

let bundle = null

hexo.extend.filter.register('before_generate', () => {
  bundle = null
  try {
    const parts = files.map(name => fs.readFileSync(path.join(hexo.source_dir, 'css', name + '.css'), 'utf8'))
    // 合并不同 @import / @charset / @namespace 可能改变样式含义，发现就回退。
    if (parts.some(css => /^\s*@(import|charset|namespace)\b/im.test(css))) return
    const css = parts.join('\n')
    const hash = crypto.createHash('sha256').update(css).digest('hex').slice(0, 12)
    bundle = { href: bundlePath + '?v=' + hash, css }
  } catch (e) {
    hexo.log.warn('[first-load] 样式合并失败，保留独立样式：' + e.message)
  }
})

hexo.extend.generator.register('site-extras', () => {
  const css = bundle ? bundle.css : fallbackCss
  return [{ path: bundlePath, data: css }, { path: legacyPath, data: css }]
})

function lazyHomeCovers (html) {
  if (!/<header\b[^>]*class="[^"]*\bfull_page\b[^"]*"[^>]*id="page-header"/.test(html) ||
      !html.includes('id="recent-posts"')) return html
  const covers = new Set()
  html.replace(/<img\b[^>]*>/gi, tag => {
    if (/\bclass="[^"]*\bpost-bg\b/.test(tag)) {
      const src = /\bsrc="([^"]+)"/.exec(tag)
      if (src) covers.add(src[1])
    }
    return tag
  })
  let first = true
  return html.replace(/<img\b[^>]*>/gi, tag => {
    const src = /\bsrc="([^"]+)"/.exec(tag)
    if (!src || !covers.has(src[1])) return tag
    const isCard = /\bclass="[^"]*\bpost-bg\b/.test(tag)
    // 保留首张文章封面原有的预加载行为，禁用全站 lazyload 的旧结论不变。
    if (isCard && first) { first = false; return tag }
    const attrs = []
    if (!/\bloading\s*=/.test(tag)) attrs.push('loading="lazy"')
    if (!/\bdecoding\s*=/.test(tag)) attrs.push('decoding="async"')
    if (!/\bfetchpriority\s*=/.test(tag)) attrs.push('fetchpriority="low"')
    return attrs.length ? tag.replace(/\s*\/?>$/, closing => ' ' + attrs.join(' ') + closing) : tag
  })
}

hexo.extend.filter.register('after_render:html', str => {
  if (!str) return str
  const html = bundle ? str.replace(linkPattern, '<link rel="stylesheet" href="/' + bundle.href + '">') : str
  // 站内小头像用 WebP，分享卡片仍保留原图。
  const withOriginalSocialImage = html.replace(/(<meta (?:property="og:image"|name="twitter:image") content="[^"]*\/img\/)avatar-ui\.webp(?=")/g, '$1avatar.jpg')
  return lazyHomeCovers(withOriginalSocialImage)
})
