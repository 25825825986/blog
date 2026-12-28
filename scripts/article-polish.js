/*!
 * 文章正文打磨：表格横向滚动 + 图片尺寸占位
 *
 * 两个都是真问题，不是洁癖：
 *
 * 1. 表格在窄屏会被挤成竖条。主题 CSS 里早就有 `.table-wrap`
 *    （overflow-x: scroll），但没有任何东西把 <table> 包进去，
 *    所以这个类一直是死代码。《地理信息接口测试》那篇有 7 列的表，
 *    手机上每列只剩一个字宽。
 *
 * 2. 正文图片没有 width/height，浏览器要等图下载完才知道占多高，
 *    读到那儿时整页会往下跳一下（CLS）。补上真实宽高就能提前留位。
 *
 * 为什么不用主题自带的 lazyload：
 *   站点在 _config.butterfly.yml 里实测过并关掉了（开了首屏反而更慢）。
 *   这里只加 decoding="async"，它不影响预加载扫描器，只是让解码不卡主线程。
 */

'use strict'

const fs = require('fs')
const path = require('path')

/* ── 图片真实尺寸 ────────────────────────────────────────────────────
   不引 image-size，自己读文件头，够用且零依赖。读不出来就原样不动。 */

function readPng(buf) {
  if (buf.length < 24) return null
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) }
}

function readGif(buf) {
  if (buf.length < 10) return null
  return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) }
}

function readJpeg(buf) {
  let i = 2
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue }
    const marker = buf[i + 1]
    // SOF0..SOF15，跳过 DHT(C4)/JPG(C8)/DAC(CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }
    }
    const len = buf.readUInt16BE(i + 2)
    if (len < 2) return null
    i += 2 + len
  }
  return null
}

function readWebp(buf) {
  if (buf.length < 30) return null
  const chunk = buf.toString('ascii', 12, 16)
  if (chunk === 'VP8X') {
    return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) }
  }
  if (chunk === 'VP8 ') {
    return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff }
  }
  if (chunk === 'VP8L') {
    const bits = buf.readUInt32LE(21)
    return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 }
  }
  return null
}

function readSvg(buf) {
  const head = buf.toString('utf8', 0, Math.min(buf.length, 2048))
  const vb = /viewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(head)
  if (vb) return { w: Math.round(parseFloat(vb[1])), h: Math.round(parseFloat(vb[2])) }
  const w = /\bwidth\s*=\s*["']([\d.]+)/i.exec(head)
  const h = /\bheight\s*=\s*["']([\d.]+)/i.exec(head)
  if (w && h) return { w: Math.round(parseFloat(w[1])), h: Math.round(parseFloat(h[1])) }
  return null
}

function imageSize(file) {
  let buf
  try {
    buf = fs.readFileSync(file)
  } catch (e) {
    return null
  }
  if (buf.length < 12) return null

  try {
    if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return readPng(buf)
    if (buf.toString('ascii', 0, 3) === 'GIF') return readGif(buf)
    if (buf[0] === 0xff && buf[1] === 0xd8) return readJpeg(buf)
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return readWebp(buf)
    if (/<svg[\s>]/i.test(buf.toString('utf8', 0, Math.min(buf.length, 512)))) return readSvg(buf)
  } catch (e) {
    return null
  }
  return null
}

/* 把 /img/xxx.webp 这样的站内路径解析成磁盘文件。 */
function resolveLocal(src) {
  if (!src || src.charAt(0) !== '/') return null
  const clean = src.split('?')[0].split('#')[0]
  if (clean.indexOf('..') >= 0) return null
  const base = hexo.base_dir
  const candidates = [
    path.join(base, 'source', clean),
    path.join(base, 'public', clean)
  ]
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile()) return c
    } catch (e) { /* 试下一个 */ }
  }
  return null
}

const IMG_TAG = /<img\b[^>]*>/gi

function addAttr(tag, name, value) {
  return tag.replace(/\s*\/?>$/, closing => ` ${name}="${value}"${closing}`)
}

function polishImages(html) {
  return html.replace(IMG_TAG, tag => {
    let out = tag

    /* 作者已经写了 width 或 height 就一律不动。
       典型是正文里的 SVG 写了 width="100%"（想让它跟着容器走），
       再塞一个真实像素宽高会多出重复属性，height 还会把图压变形。 */
    if (/\bwidth\s*=/i.test(out) || /\bheight\s*=/i.test(out)) {
      return /\bdecoding\s*=/i.test(out) ? out : addAttr(out, 'decoding', 'async')
    }

    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(out)
    if (srcMatch) {
      const file = resolveLocal(srcMatch[1])
      const size = file ? imageSize(file) : null
      if (size && size.w && size.h) {
        out = addAttr(out, 'width', size.w)
        out = addAttr(out, 'height', size.h)
      }
    }

    if (!/\bdecoding\s*=/i.test(out)) out = addAttr(out, 'decoding', 'async')
    return out
  })
}

/* <table> 包一层 .table-wrap，但跳过代码块。
   highlight.js 的行号布局本身就是 <figure class="highlight"><table>，
   主题给它单独写了 display:block / overflow:auto，包一层会破坏行号对齐。 */
function wrapTables(html) {
  // 先把 figure 整块挖出来，替换成占位符，处理完再填回去
  const figures = []
  const masked = html.replace(/<figure\b[\s\S]*?<\/figure>/gi, m => {
    figures.push(m)
    return `\u0000FIG${figures.length - 1}\u0000`
  })

  const wrapped = masked.replace(/<table\b[\s\S]*?<\/table>/gi, m => `<div class="table-wrap">${m}</div>`)

  return wrapped.replace(/\u0000FIG(\d+)\u0000/g, (_, i) => figures[Number(i)])
}

hexo.extend.filter.register('after_post_render', function (data) {
  if (!data || typeof data.content !== 'string' || !data.content) return data
  let html = data.content
  if (html.indexOf('<table') >= 0) html = wrapTables(html)
  if (html.indexOf('<img') >= 0) html = polishImages(html)
  data.content = html
  return data
})