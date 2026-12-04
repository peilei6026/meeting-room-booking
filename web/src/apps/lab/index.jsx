import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { toast } from '../../lib/ui.jsx';

const FEED_TABS = [
  { key: 'sspai', name: '少数派' },
  { key: 'ithome', name: 'IT之家' },
  { key: 'v2ex', name: 'V2EX' },
];

function fmtBytes(n) {
  if (!n && n !== 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = Number(n);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function fmtUptime(sec) {
  const s = Number(sec) || 0;
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  if (d > 0) return `${d} 天 ${h} 小时`;
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分钟`;
}

function fmtFeedTime(str) {
  const t = Date.parse(str);
  if (!t) return '';
  const d = new Date(t + 8 * 3600000);
  const pad = (x) => String(x).padStart(2, '0');
  const today = new Date(Date.now() + 8 * 3600000);
  const sameDay = d.toISOString().slice(0, 10) === today.toISOString().slice(0, 10);
  return sameDay ? `今天 ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function Bar({ percent, tone }) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  return <div className="lab-bar"><i className={tone || ''} style={{ width: `${p}%` }} /></div>;
}

function LabPage() {
  const [weather, setWeather] = useState(null);
  const [sys, setSys] = useState(null);
  const [feedKey, setFeedKey] = useState('sspai');
  const [feed, setFeed] = useState({ ok: true, items: [], loading: true });
  const [lines, setLines] = useState([]);
  const [lineIdx, setLineIdx] = useState(0);
  const [busy, setBusy] = useState(false);

  function loadWeather() {
    return api('/lab/weather').then(setWeather).catch(() => setWeather({ ok: false, error: '天气暂时取不到' }));
  }
  function loadSys() {
    return api('/lab/system').then(setSys).catch(() => {});
  }
  function loadLines() {
    return api('/lab/companion').then((d) => { setLines(d.items || []); setLineIdx(0); }).catch(() => {});
  }
  function loadFeed(key) {
    setFeed((f) => ({ ...f, loading: true }));
    api(`/lab/feeds?key=${key}`)
      .then((d) => setFeed({ ok: d.ok, items: d.items || [], error: d.error, loading: false }))
      .catch(() => setFeed({ ok: false, items: [], error: '这个源暂时拉不到', loading: false }));
  }

  useEffect(() => {
    loadWeather();
    loadSys();
    loadLines();
  }, []);

  useEffect(() => {
    loadFeed(feedKey);
  }, [feedKey]);

  async function refreshAll() {
    if (busy) return;
    setBusy(true);
    try {
      await Promise.all([loadWeather(), loadSys(), loadLines()]);
      loadFeed(feedKey);
      toast('都刷新了一遍', 'success');
    } finally {
      setBusy(false);
    }
  }

  function nextLine() {
    if (!lines.length) return;
    setLineIdx((i) => (i + 1) % lines.length);
  }

  const currentLine = lines[lineIdx];

  return (
    <div className="lab-page">
      <div className="page-head">
        <div>
          <h1>小站</h1>
          <p className="sub">天气、机器、资讯，还有一只只会说一句话的小人。</p>
        </div>
        <button className="btn btn-sm" type="button" onClick={refreshAll} disabled={busy}>
          {busy ? '刷新中…' : '全部刷新'}
        </button>
      </div>

      <div className="lab-grid">
        <section className="card lab-weather">
          <div className="card-head">
            <div>
              <div className="card-title">今天的天</div>
              <div className="card-sub">{weather && weather.ok ? `${weather.city} · 数据来自 met.no` : '盘锦 · 实时天气'}</div>
            </div>
            {weather && weather.ok ? <span className="badge badge-gray">{weather.label}</span> : null}
          </div>
          {weather && weather.ok ? (
            <div className="lab-weather-body">
              <div className="lab-now">
                <div className="lab-now-emoji">{weather.emoji}</div>
                <div className="lab-now-main">
                  <div className="lab-now-temp">{weather.temp}<i>°</i></div>
                  <div className="lab-now-desc">{weather.label}</div>
                </div>
                <div className="lab-now-meta">
                  <div><span>体感</span><b>{weather.feels}°</b></div>
                  <div><span>湿度</span><b>{weather.humidity}%</b></div>
                  <div><span>风速</span><b>{weather.wind} m/s</b></div>
                </div>
              </div>
              <div className="lab-outfit">今天穿什么：{weather.outfit}</div>
              <div className="lab-forecast">
                {(weather.days || []).map((d) => (
                  <div key={d.date} className="lab-fday">
                    <span className="lab-fday-name">{d.label}</span>
                    <span className="lab-fday-emoji">{d.emoji}</span>
                    <span className="lab-fday-temp">{d.max}° <i>/ {d.min}°</i></span>
                    <span className="lab-fday-text">{d.text}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="card-body lab-empty">{weather ? weather.error : '正在取天气…'}</div>
          )}
        </section>

        <section className="card lab-system">
          <div className="card-head">
            <div>
              <div className="card-title">这台机器</div>
              <div className="card-sub">{sys ? `${sys.host} · ${sys.platform}` : '正在读状态…'}</div>
            </div>
            {sys ? <span className="badge badge-gray">已跑 {fmtUptime(sys.uptime)}</span> : null}
          </div>
          {sys && sys.ok ? (
            <div className="card-body lab-sys-body">
              <div className="lab-gauge">
                <div className="lab-gauge-head"><span>CPU</span><b>{sys.cpu.usage}%</b></div>
                <Bar percent={sys.cpu.usage} tone={sys.cpu.usage > 85 ? 'warn' : ''} />
                <div className="lab-gauge-foot">{sys.cpu.cores} 核 · 1 分钟负载 {sys.cpu.load1}</div>
              </div>
              <div className="lab-gauge">
                <div className="lab-gauge-head"><span>内存</span><b>{sys.memory.percent}%</b></div>
                <Bar percent={sys.memory.percent} tone={sys.memory.percent > 90 ? 'warn' : ''} />
                <div className="lab-gauge-foot">{fmtBytes(sys.memory.used)} / {fmtBytes(sys.memory.total)}</div>
              </div>
              <div className="lab-gauge">
                <div className="lab-gauge-head"><span>磁盘</span><b>{sys.disk ? Math.round(((sys.disk.total - sys.disk.free) / sys.disk.total) * 100) + '%' : '—'}</b></div>
                <Bar percent={sys.disk ? ((sys.disk.total - sys.disk.free) / sys.disk.total) * 100 : 0} />
                <div className="lab-gauge-foot">{sys.disk ? `${fmtBytes(sys.disk.total - sys.disk.free)} / ${fmtBytes(sys.disk.total)}` : '读不到磁盘信息'}</div>
              </div>
              <div className="lab-sys-facts">
                <div><span>数据库</span><b>{fmtBytes(sys.dbSize)}</b></div>
                <div><span>进程内存</span><b>{fmtBytes(sys.process.rss)}</b></div>
                <div><span>Node</span><b>{sys.node}</b></div>
                <div><span>本服务已跑</span><b>{fmtUptime(sys.processUptime)}</b></div>
              </div>
            </div>
          ) : (
            <div className="card-body lab-empty">{sys ? '状态读不出来' : '正在读状态…'}</div>
          )}
        </section>

        <section className="card lab-feeds">
          <div className="card-head">
            <div>
              <div className="card-title">随便看看</div>
              <div className="card-sub">三个源，随手刷两眼，别刷太久</div>
            </div>
            <div className="lab-tabs">
              {FEED_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`lab-tab${feedKey === t.key ? ' is-on' : ''}`}
                  onClick={() => setFeedKey(t.key)}
                >{t.name}</button>
              ))}
            </div>
          </div>
          <div className="card-body lab-feed-body">
            {feed.loading ? <div className="lab-empty">正在拉取…</div> : null}
            {!feed.loading && !feed.ok ? <div className="lab-empty">{feed.error || '这个源暂时拉不到'}</div> : null}
            {!feed.loading && feed.ok && feed.items.length ? (
              <ul className="lab-feed-list">
                {feed.items.map((it) => (
                  <li key={`${it.title}-${it.link}`}>
                    <a href={it.link} target="_blank" rel="noreferrer">
                      <span className="lab-feed-title">{it.title}</span>
                      <span className="lab-feed-time">{fmtFeedTime(it.date)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            {!feed.loading && feed.ok && !feed.items.length ? <div className="lab-empty">这个源今天没更新</div> : null}
          </div>
        </section>

        <section className="card lab-companion">
          <div className="card-head">
            <div>
              <div className="card-title">看板娘</div>
              <div className="card-sub">她只会说一句，说完就等你点下一句</div>
            </div>
            <button className="btn btn-sm" type="button" onClick={nextLine} disabled={!lines.length}>换一句</button>
          </div>
          <div className="lab-comp-body">
            {currentLine ? (
              <div className={`lab-bubble mood-${currentLine.mood}`}>
                <span className="lab-bubble-name">小星</span>
                {currentLine.text}
              </div>
            ) : <div className="lab-empty">她还没睡醒</div>}
            <img className="lab-comp-img" src="assets/img/companion.png" alt="看板娘小星" />
          </div>
        </section>
      </div>
    </div>
  );
}

let reactRoot = null;

export function mount(el) {
  reactRoot = createRoot(el);
  reactRoot.render(<LabPage />);
}

export function unmount() {
  if (reactRoot) {
    reactRoot.unmount();
    reactRoot = null;
  }
}
