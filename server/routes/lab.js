const express = require('express');
const os = require('os');
const fs = require('fs');
const { db } = require('../db');
const { requireActive } = require('../permissions');

const router = express.Router();

// ---------- 天气（met.no 为主，wttr.in 兜底，都免 key） ----------
const PANGJIN = { name: '盘锦', lat: 41.13, lon: 122.07 };
const weatherCache = { at: 0, data: null };

const SYMBOL = [
  ['thunder', ['雷阵雨', '⛈️']],
  ['heavyrain', ['大雨', '🌧️']],
  ['lightrain', ['小雨', '🌦️']],
  ['rainshowers', ['阵雨', '🌦️']],
  ['rain', ['雨', '🌧️']],
  ['heavysnow', ['大雪', '🌨️']],
  ['lightsnow', ['小雪', '🌨️']],
  ['snowshowers', ['阵雪', '🌨️']],
  ['snow', ['雪', '🌨️']],
  ['sleet', ['雨夹雪', '🌨️']],
  ['fog', ['雾', '🌫️']],
  ['partlycloudy', ['多云', '⛅']],
  ['cloudy', ['阴', '☁️']],
  ['fair', ['晴间多云', '🌤️']],
  ['clear', ['晴', '☀️']],
];

function weatherOfCode(code) {
  const c = String(code || '').toLowerCase().replace(/_(day|night|polartwilight)$/, '');
  for (const [key, val] of SYMBOL) {
    if (c.includes(key)) return val;
  }
  return ['说不准', '🌡️'];
}

function outfitOf(temp, raining) {
  if (raining) return '带伞，别硬扛';
  if (temp <= -5) return '羽绒服 + 帽子，出门快点走';
  if (temp <= 5) return '厚外套，围巾可以安排';
  if (temp <= 12) return '外套加毛衣，早晚凉';
  if (temp <= 18) return '薄外套或卫衣就行';
  if (temp <= 25) return '长袖刚好，室内备件薄的';
  if (temp <= 30) return '短袖，注意防晒';
  return '尽量少在太阳底下站';
}

function dayLabel(dateStr) {
  const t = Date.parse(`${dateStr}T00:00:00+08:00`);
  const nowYmd = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const today = Date.parse(`${nowYmd}T00:00:00+08:00`);
  const diff = Math.round((t - today) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return wd[new Date(t).getUTCDay()];
}

async function fetchMetNo(lat, lon) {
  const resp = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`, {
    headers: { 'User-Agent': 'XingheWorkbench/1.0 (personal self-hosted)' },
    signal: AbortSignal.timeout(9000),
  });
  if (!resp.ok) throw new Error(`met.no ${resp.status}`);
  const raw = await resp.json();
  const series = (raw.properties && raw.properties.timeseries) || [];
  if (!series.length) throw new Error('met.no 没有数据');
  const now = Date.now();
  const pickAt = (list, target) => list.reduce((best, cur) => (
    Math.abs(Date.parse(cur.time) - target) < Math.abs(Date.parse(best.time) - target) ? cur : best
  ), list[0]);
  const current = pickAt(series, now);
  const cd = (current.data.instant && current.data.instant.details) || {};
  const next1 = (current.data.next_1_hours && current.data.next_1_hours.summary) || {};
  const code = next1.symbol_code || (current.data.next_6_hours && current.data.next_6_hours.summary.symbol_code) || '';
  const [label, emoji] = weatherOfCode(code);
  const raining = /rain|thunder|sleet/.test(String(code).toLowerCase());

  const byDay = {};
  series.forEach((point) => {
    const day = String(point.time).slice(0, 10);
    const temp = point.data && point.data.instant && point.data.instant.details
      ? Number(point.data.instant.details.air_temperature) : NaN;
    if (!Number.isFinite(temp)) return;
    const rec = byDay[day] = byDay[day] || { min: temp, max: temp, rain: 0, codes: [] };
    rec.min = Math.min(rec.min, temp);
    rec.max = Math.max(rec.max, temp);
    const n1 = point.data.next_1_hours;
    if (n1) {
      rec.rain += Number((n1.details && n1.details.precipitation_amount) || 0);
      if (n1.summary && n1.summary.symbol_code) rec.codes.push(n1.summary.symbol_code);
    }
  });
  const days = Object.keys(byDay).slice(0, 4).map((day) => {
    const rec = byDay[day];
    const noonCode = rec.codes[Math.floor(rec.codes.length / 2)] || code;
    const [dl, de] = weatherOfCode(noonCode);
    return {
      date: day,
      label: dayLabel(day),
      text: dl,
      emoji: de,
      max: Math.round(rec.max),
      min: Math.round(rec.min),
      rain: Math.round(rec.rain * 10) / 10,
    };
  });

  return {
    ok: true,
    city: PANGJIN.name,
    source: 'met.no',
    temp: Math.round(Number(cd.air_temperature)),
    feels: Math.round(Number(cd.air_temperature)),
    humidity: Math.round(Number(cd.relative_humidity || 0)),
    wind: Math.round(Number(cd.wind_speed || 0)),
    label,
    emoji,
    outfit: outfitOf(Number(cd.air_temperature), raining),
    days,
    updatedAt: Date.now(),
  };
}

async function fetchWttr(lat, lon) {
  const resp = await fetch(`https://wttr.in/~${lat},${lon}?format=j1&lang=zh`, {
    headers: { 'User-Agent': 'XingheWorkbench/1.0' },
    signal: AbortSignal.timeout(9000),
  });
  if (!resp.ok) throw new Error(`wttr.in ${resp.status}`);
  const raw = await resp.json();
  const cur = (raw.current_condition || [])[0] || {};
  const temp = Number(cur.temp_C);
  const desc = (cur.lang_zh && cur.lang_zh[0] && cur.lang_zh[0].value) || (cur.weatherDesc && cur.weatherDesc[0] && cur.weatherDesc[0].value) || '天气';
  const rainy = /雨|雪|雷/.test(desc);
  const days = (raw.weather || []).slice(0, 4).map((w) => {
    const d = new Date(`${w.date}T12:00:00+08:00`);
    const code = (w.hourly && w.hourly[4] && w.hourly[4].lang_zh && w.hourly[4].lang_zh[0].value) || desc;
    const wmo = /雷/.test(code) ? '⛈️' : /雪/.test(code) ? '🌨️' : /雨/.test(code) ? '🌧️' : /阴/.test(code) ? '☁️' : /云/.test(code) ? '⛅' : '☀️';
    return {
      date: w.date,
      label: dayLabel(w.date),
      text: code,
      emoji: wmo,
      max: Number(w.maxtempC),
      min: Number(w.mintempC),
      rain: 0,
    };
  });
  return {
    ok: true,
    city: PANGJIN.name,
    source: 'wttr.in',
    temp: Math.round(temp),
    feels: Math.round(Number(cur.FeelsLikeC || temp)),
    humidity: Number(cur.humidity || 0),
    wind: Math.round(Number(cur.windspeedKmph || 0) / 3.6),
    label: desc,
    emoji: rainy ? '🌧️' : '🌤️',
    outfit: outfitOf(temp, rainy),
    days,
    updatedAt: Date.now(),
  };
}

router.get('/weather', requireActive, async (req, res) => {
  try {
    if (weatherCache.data && Date.now() - weatherCache.at < 30 * 60000) {
      return res.json(weatherCache.data);
    }
    const lat = Number(req.query.lat) || PANGJIN.lat;
    const lon = Number(req.query.lon) || PANGJIN.lon;
    let data = null;
    let lastErr = null;
    try { data = await fetchMetNo(lat, lon); } catch (err) { lastErr = err; }
    if (!data) {
      try { data = await fetchWttr(lat, lon); } catch (err) { lastErr = err; }
    }
    if (!data) throw lastErr || new Error('天气源都不可用');
    weatherCache.at = Date.now();
    weatherCache.data = data;
    res.json(data);
  } catch (err) {
    res.json({ ok: false, city: PANGJIN.name, error: '天气暂时取不到', detail: String(err.message || err).slice(0, 80) });
  }
});

// ---------- 服务器状态 ----------
router.get('/system', requireActive, (req, res) => {
  try {
    const cpus = os.cpus() || [];
    const load = os.loadavg();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    let disk = null;
    try {
      const st = fs.statfsSync('/opt/meeting');
      const blockSize = Number(st.bsize);
      disk = {
        total: blockSize * Number(st.blocks),
        free: blockSize * Number(st.bavail),
      };
    } catch (err) { disk = null; }
    let dbSize = null;
    try { dbSize = fs.statSync('/opt/meeting/data/meeting.db').size; } catch (err) { dbSize = null; }
    const procMem = process.memoryUsage();
    res.json({
      ok: true,
      host: os.hostname(),
      platform: `${os.platform()} ${os.arch()}`,
      node: process.version,
      uptime: Math.round(os.uptime()),
      processUptime: Math.round(process.uptime()),
      cpu: {
        cores: cpus.length,
        model: cpus[0] ? cpus[0].model.trim() : '',
        load1: Number(load[0].toFixed(2)),
        usage: cpus.length ? Math.min(100, Math.round((load[0] / cpus.length) * 100)) : 0,
      },
      memory: {
        total: totalMem,
        used: totalMem - freeMem,
        percent: Math.round(((totalMem - freeMem) / totalMem) * 100),
      },
      process: {
        rss: procMem.rss,
        heapUsed: procMem.heapUsed,
      },
      disk,
      dbSize,
      at: Date.now(),
    });
  } catch (err) {
    res.json({ ok: false, error: '状态读取失败' });
  }
});

// ---------- 资讯订阅 ----------
const FEEDS = [
  { key: 'sspai', name: '少数派', url: 'https://sspai.com/feed' },
  { key: 'ithome', name: 'IT之家', url: 'https://www.ithome.com/rss/' },
  { key: 'v2ex', name: 'V2EX', url: 'https://www.v2ex.com/index.xml' },
];
const feedCache = new Map();

function pick(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!m) return '';
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').trim();
}

function parseFeed(xml, limit) {
  const items = [];
  const blocks = xml.split(/<item[\s>]/i).slice(1);
  const entries = blocks.length ? blocks : xml.split(/<entry[\s>]/i).slice(1);
  entries.forEach((b) => {
    const title = pick(b, 'title');
    if (!title) return;
    let link = pick(b, 'link');
    if (!link) {
      const alt = b.match(/<link[^>]*href="([^"]+)"[^>]*>/i);
      link = alt ? alt[1] : '';
    }
    const date = pick(b, 'pubDate') || pick(b, 'updated') || pick(b, 'published');
    const summary = pick(b, 'description') || pick(b, 'summary');
    items.push({ title: title.slice(0, 90), link, date, summary: summary.slice(0, 90) });
  });
  return items.slice(0, limit);
}

router.get('/feeds', requireActive, async (req, res) => {
  const key = String(req.query.key || 'sspai');
  const src = FEEDS.find((f) => f.key === key) || FEEDS[0];
  try {
    const cached = feedCache.get(src.key);
    if (cached && Date.now() - cached.at < 15 * 60000) return res.json({ ok: true, feed: src, items: cached.items });
    const resp = await fetch(src.url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) XingheWorkbench/1.0' },
      signal: AbortSignal.timeout(9000),
    });
    if (!resp.ok) throw new Error(`源返回 ${resp.status}`);
    const xml = await resp.text();
    const items = parseFeed(xml, 8);
    feedCache.set(src.key, { at: Date.now(), items });
    res.json({ ok: true, feed: src, items });
  } catch (err) {
    res.json({ ok: false, feed: src, items: [], error: '这个源暂时拉不到', detail: String(err.message || err).slice(0, 80) });
  }
});

router.get('/feeds/list', requireActive, (req, res) => {
  res.json({ items: FEEDS.map((f) => ({ key: f.key, name: f.name })) });
});

// ---------- 看板娘台词 ----------
router.get('/companion', requireActive, (req, res, next) => {
  try {
    const now = new Date(Date.now() + 8 * 3600000);
    const hour = now.getUTCHours();
    const today = now.toISOString().slice(0, 10);
    const lines = [];
    const greet = hour < 6 ? '这么晚还在，别熬坏了眼睛。'
      : hour < 11 ? '早上好，先把今天最重要的一件挑出来。'
        : hour < 14 ? '中午了，饭吃了没？别对着屏幕啃面包。'
          : hour < 18 ? '下午容易犯困，起来走两步再回来。'
            : hour < 22 ? '天黑了，收个尾就下班吧。' : '夜里安静，适合做点自己的事。';
    lines.push({ mood: hour >= 22 || hour < 6 ? 'sleepy' : 'happy', text: greet });

    try {
      const mine = db.prepare("SELECT COUNT(*) AS n FROM reservations WHERE user_id = ? AND date = ? AND status != 'cancelled'").get(req.user.id, today);
      if (mine && mine.n > 0) lines.push({ mood: 'busy', text: `今天你有 ${mine.n} 场会，记得提前 5 分钟进会议室。` });
      else lines.push({ mood: 'happy', text: '今天没有会议，整块时间可以留给自己。' });
    } catch (err) { /* ignore */ }

    try {
      const pat = db.prepare('SELECT COUNT(*) AS n FROM pet_logs WHERE user_id = ? AND action_date = ?').get(req.user.id, today);
      if (pat && pat.n === 0) lines.push({ mood: 'curious', text: '下面那只小家伙今天还没人理，去喂它一口？' });
      else lines.push({ mood: 'happy', text: '小宠物今天被你照顾过了，心情很好。' });
    } catch (err) { /* ignore */ }

    const pool = [
      '会议间隙记得喝口水，别一坐就是三小时。',
      '今天能少开一个会，就多留一小时给自己。',
      '订会议室这种事，扔给左边那个页面就行。',
      '番茄钟还没响，说明你还在专注，挺好。',
      '外面的天我替你看过了，出门前抬一眼就行。',
      '别急着一次做完，先做那件已经拖了三天的。',
      '今天想摸鱼也行，先把要紧的十分钟干完。',
    ];
    const pick = pool.slice().sort(() => Math.random() - 0.5).slice(0, 3);
    pick.forEach((text, i) => lines.push({ mood: ['happy', 'curious', 'busy'][i % 3], text }));

    res.json({ items: lines });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
