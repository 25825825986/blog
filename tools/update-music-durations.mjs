// node tools/update-music-durations.mjs
// 歌单接口缺少时长时，为静态站点补齐公开曲目的时长（秒）。只请求 JSON，
// 不读取音频，也不把临时播放链接、歌词或歌单信息写进构建产物。
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

const config = await readFile(new URL('../_config.butterfly.yml', import.meta.url), 'utf8')
const player = await readFile(new URL('../source/js/music-player.js', import.meta.url), 'utf8')
const base = config.match(/__BLOG_API_BASE__=['"](https:\/\/[^'"]+)/)?.[1]
const uid = player.match(/var PLAYLIST_UID = '(\d+)'/)?.[1]
if (!base || !uid) throw Error('未找到歌单配置')

async function json(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'error' })
  if (!res.ok) {
    throw Error('元数据接口没有返回 JSON，HTTP ' + res.status)
  }
  return res.json()
}

const api = base + '/meting/?server=netease&type='
const lists = await json(api + 'playlists&uid=' + uid)
const ids = new Set()
for (const list of lists) {
  await wait(550)
  const tracks = await json(api + 'playlist&id=' + encodeURIComponent(list.id))
  for (const { songId } of tracks) {
    if (/^\d+$/.test(songId)) ids.add(Number(songId))
  }
}
if (!ids.size) throw Error('没有找到曲目，保留原文件')

const durations = {}
const keys = Array.from(ids)
for (let i = 0; i < keys.length; i += 80) {
  await wait(350)
  const url = new URL('https://music.163.com/api/song/detail/')
  url.searchParams.set('ids', JSON.stringify(keys.slice(i, i + 80)))
  const { songs } = await json(url)
  for (const { id, duration } of songs) {
    if (ids.has(id) && duration > 0) durations[id] = Math.floor(duration / 1000)
  }
}
console.log('已取得时长', Object.keys(durations).length, '/', ids.size)
if (!Object.keys(durations).length) throw Error('没有取得时长，保留原文件')
await writeFile(new URL('../source/js/music-durations.json', import.meta.url), JSON.stringify(durations, null, 2) + '\n')
