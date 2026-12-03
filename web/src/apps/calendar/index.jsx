import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { toast } from '../../lib/ui.jsx';
import { todayStr, pad2, dateLabel } from '../../lib/format.js';

const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

function parseDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { y, m, d };
}

function monthCells(year, month) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const startWeekday = first.getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [];
  for (let i = 0; i < startWeekday; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push(`${year}-${pad2(month)}-${pad2(d)}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function CalendarPage() {
  const today = todayStr();
  const [selected, setSelected] = useState(today);
  const [{ y, m }, setView] = useState(() => {
    const p = parseDate(today);
    return { y: p.y, m: p.m };
  });
  const [byDate, setByDate] = useState({});
  const [tasks, setTasks] = useState([]);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [pomo, setPomo] = useState(null);
  const [pomoRun, setPomoRun] = useState(null);
  const [formOpen, setFormOpen] = useState(false);

  async function loadMonth(year, month) {
    try {
      const data = await api(`/calendar/month?year=${year}&month=${month}`);
      setByDate(data.byDate || {});
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function loadTasks(date) {
    try {
      const data = await api(`/calendar/tasks?date=${date}`);
      setTasks(data.items || []);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMonth(y, m);
    loadTasks(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [y, m, selected]);

  useEffect(() => {
    let alive = true;
    const loadPomo = () => {
      api('/pomodoro/stats?days=84').then((data) => { if (alive) setPomo(data); }).catch(() => {});
    };
    loadPomo();
    const onFocusDone = () => loadPomo();
    const onState = (e) => setPomoRun(e.detail || null);
    document.addEventListener('mrb:pomodoro', onFocusDone);
    document.addEventListener('mrb:pomodoro-state', onState);
    return () => {
      alive = false;
      document.removeEventListener('mrb:pomodoro', onFocusDone);
      document.removeEventListener('mrb:pomodoro-state', onState);
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        shiftDay(e.key === 'ArrowRight' ? 1 : -1);
      } else if (e.key === 'PageUp' || e.key === 'PageDown') {
        e.preventDefault();
        shiftMonth(e.key === 'PageDown' ? 1 : -1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  function shiftDay(delta) {
    const d = new Date(`${selected}T12:00:00`);
    d.setDate(d.getDate() + delta);
    setSelected(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`);
    setView({ y: d.getFullYear(), m: d.getMonth() + 1 });
  }

  function shiftMonth(delta) {
    setView((prev) => {
      let ny = prev.y;
      let nm = prev.m + delta;
      if (nm < 1) { nm = 12; ny -= 1; }
      if (nm > 12) { nm = 1; ny += 1; }
      return { y: ny, m: nm };
    });
  }

  function backToToday() {
    const p = parseDate(today);
    setView({ y: p.y, m: p.m });
    setSelected(today);
  }

  async function addTask(e) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      await api('/calendar/tasks', {
        method: 'POST',
        body: { date: selected, title: trimmed, note: note.trim() },
      });
      setTitle('');
      setNote('');
      setFormOpen(false);
      toast('已添加待办', 'success');
      loadTasks(selected);
      loadMonth(y, m);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function toggleTask(task) {
    try {
      await api(`/calendar/tasks/${task.id}`, { method: 'PATCH', body: { done: !task.done } });
      loadTasks(selected);
      loadMonth(y, m);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function removeTask(task) {
    try {
      await api(`/calendar/tasks/${task.id}`, { method: 'DELETE' });
      toast('已删除', 'success');
      loadTasks(selected);
      loadMonth(y, m);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  const cells = monthCells(y, m);
  const doneCount = tasks.filter((t) => t.done).length;

  // 近 12 周专注热力：一行一天，7 行一周，颜色深浅按当天专注分钟数分档
  const heatMap = (() => {
    const map = {};
    ((pomo && pomo.byDate) || []).forEach((r) => { map[r.date] = r; });
    return map;
  })();
  const heatDays = (() => {
    const out = [];
    const base = new Date(`${today}T12:00:00`);
    for (let i = 83; i >= 0; i -= 1) {
      const d = new Date(base);
      d.setDate(d.getDate() - i);
      out.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`);
    }
    return out;
  })();
  const heatLevel = (minutes) => {
    if (!minutes) return 0;
    if (minutes < 25) return 1;
    if (minutes < 50) return 2;
    if (minutes < 100) return 3;
    return 4;
  };
  const heatTotal = heatDays.reduce((sum, d) => sum + ((heatMap[d] && heatMap[d].count) || 0), 0);
  const heatBest = (() => {
    let best = 0;
    let cur = 0;
    heatDays.forEach((d) => {
      if ((heatMap[d] && heatMap[d].count) || 0) {
        cur += 1;
        best = Math.max(best, cur);
      } else {
        cur = 0;
      }
    });
    return best;
  })();
  const heatMonth = heatDays.reduce((sum, d) => (d.slice(0, 7) === today.slice(0, 7) ? sum + ((heatMap[d] && heatMap[d].count) || 0) : sum), 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>日历待办</h1>
          <p className="sub">按日期记录每天要做的事，勾选完成后自动归档到当月统计</p>
        </div>
      </div>

      <div className="card pomo-card">
        <div className="card-head">
          <div>
            <div className="card-title">番茄时间</div>
            <div className="card-sub">侧边栏每完成一个 25 分钟专注，这里自动累计</div>
          </div>
          <div className="pomo-actions-inline">
            {pomoRun && pomoRun.running ? (
              <span className="pomo-live">
                专注中 {Math.floor(pomoRun.left / 60000)}:{pad2(Math.floor((pomoRun.left % 60000) / 1000))}
              </span>
            ) : null}
            <button
              className={`btn btn-sm${pomoRun && pomoRun.running ? '' : ' btn-primary'}`}
              type="button"
              onClick={() => { if (window.MRB_POMO) window.MRB_POMO.toggle(); }}
            >
              {pomoRun && pomoRun.running ? '暂停' : '开始一个番茄'}
            </button>
          </div>
        </div>
        <div className="card-body pomo-body">
          <div className="pomo-metric">
            <span className="pomo-num">{pomo ? pomo.todayCount : '–'}<span className="pomo-unit"> 个</span></span>
            <span className="pomo-label">今日番茄</span>
          </div>
          <div className="pomo-metric">
            <span className="pomo-num">{pomo ? pomo.todayMinutes : '–'}<span className="pomo-unit"> 分</span></span>
            <span className="pomo-label">今日专注</span>
          </div>
          <div className="pomo-metric">
            <span className="pomo-num">{pomo ? pomo.weekCount : '–'}<span className="pomo-unit"> 个</span></span>
            <span className="pomo-label">近 7 天番茄</span>
          </div>
          <div className="pomo-metric">
            <span className="pomo-num">{pomo ? pomo.streak : '–'}<span className="pomo-unit"> 天</span></span>
            <span className="pomo-label">连续专注</span>
          </div>
          <div className="pomo-heat-wrap">
            <div className="pomo-heat-top">
              <span>近 12 周专注</span>
              <span className="hint">颜色越深，当天专注越多 · 点格子跳到当天</span>
            </div>
            <div className="pomo-heat-row">
              <div className="pomo-heat-col">
                <div className="pomo-heat" role="group" aria-label="近 12 周专注热力图">
{heatDays.map((date) => {
                const stat = heatMap[date];
                const minutes = stat ? stat.minutes : 0;
                const count = stat ? stat.count : 0;
                return (
                  <button
                    key={date}
                    type="button"
                    className={`pomo-cell lv-${heatLevel(minutes)}`}
                    title={`${date} · ${count} 个番茄 · ${minutes} 分钟`}
                    aria-label={`${date}，${count} 个番茄`}
                    onClick={() => {
                      setSelected(date);
                      const d = new Date(`${date}T12:00:00`);
                      setView({ y: d.getFullYear(), m: d.getMonth() + 1 });
                    }}
                  />
                );
              })}
                </div>
                <div className="pomo-heat-legend">
                  <span>少</span>
                  <i className="lv-0" /><i className="lv-1" /><i className="lv-2" /><i className="lv-3" /><i className="lv-4" />
                  <span>多</span>
                </div>
              </div>
              <div className="pomo-heat-side">
                <div><b>{heatTotal}</b><span>12 周共专注</span></div>
                <div><b>{heatBest}</b><span>天最长连击</span></div>
                <div><b>{heatMonth}</b><span>个本月番茄</span></div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="cal-layout">
        <div className="card">
          <div className="card-body">
            <div className="cal-head">
              <div className="cal-title">{y} 年 {m} 月</div>
              <div className="cal-nav">
                <button type="button" className="btn btn-sm" onClick={() => shiftMonth(-1)} aria-label="上一月">‹</button>
                <button type="button" className="btn btn-sm" onClick={backToToday}>今天</button>
                <button type="button" className="btn btn-sm" onClick={() => shiftMonth(1)} aria-label="下一月">›</button>
              </div>
            </div>
            <div className="cal-grid">
              {WEEK_LABELS.map((w) => <div key={w} className="cal-week">{w}</div>)}
              {cells.map((date, i) => {
                if (!date) return <div key={`blank-${i}`} />;
                const stat = byDate[date];
                const isToday = date === today;
                const isSelected = date === selected;
                const dayNum = Number(date.split('-')[2]);
                const dots = stat
                  ? Array.from({ length: Math.min(stat.total, 4) }, (_, k) => (
                      <span key={k} className={`day-dot${stat.done >= stat.total ? ' done' : ''}`} />
                    ))
                  : null;
                return (
                  <button
                    type="button"
                    key={date}
                    className={`cal-day${isToday ? ' today' : ''}${isSelected ? ' selected' : ''}`}
                    onClick={() => setSelected(date)}
                  >
                    <span className="day-num">{dayNum}</span>
                    {stat ? <div className="day-dots">{dots}</div> : null}
                    {stat ? <span className="day-count">{stat.done}/{stat.total}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="card cal-day-card">
          <div className="card-head">
            <div className="card-title">{dateLabel(selected)}</div>
            <div className="cal-day-actions">
              <span className="hint">{doneCount}/{tasks.length} 已完成</span>
              <button className="btn btn-sm" type="button" onClick={() => setFormOpen((v) => !v)}>
                {formOpen ? '收起' : '添加待办'}
              </button>
            </div>
          </div>
          <div className="card-body">
            {loading ? (
              <div className="empty">正在加载…</div>
            ) : tasks.length === 0 ? (
              formOpen ? null : (
              <div className="empty">
                <strong>这一天还没有待办</strong>
                <span>手动加一条，或从四象限挑一件今天要做的事</span>
                <div className="empty-actions">
                  <button className="btn btn-sm btn-primary" type="button" onClick={() => setFormOpen(true)}>添加待办</button>
                  <button className="btn btn-sm" type="button" onClick={() => { location.hash = '#/quadrant'; }}>去四象限</button>
                </div>
              </div>
              )
            ) : (
              <div className="day-task-list">
                {tasks.map((task) => (
                  <div key={task.id} className={`day-task${task.done ? ' done' : ''}`}>
                    <input
                      type="checkbox"
                      checked={task.done}
                      onChange={() => toggleTask(task)}
                      aria-label="标记完成"
                    />
                    <div className="task-main">
                      <div className="task-title">{task.title}</div>
                      {task.note ? <div className="task-note">{task.note}</div> : null}
                    </div>
                    <button type="button" className="task-del" onClick={() => removeTask(task)} aria-label="删除待办">删除</button>
                  </div>
                ))}
              </div>
            )}

            {formOpen ? (
            <form className="day-task-form" onSubmit={addTask} style={{ flexDirection: 'column' }}>
              <input
                className="input"
                placeholder="要做什么？"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <input
                className="input"
                placeholder="备注（可选）"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary" disabled={!title.trim()}>添加待办</button>
              </div>
            </form>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}

let reactRoot = null;

export function mount(el) {
  if (reactRoot) return;
  reactRoot = createRoot(el);
  reactRoot.render(<CalendarPage />);
}

export function unmount() {
  if (!reactRoot) return;
  reactRoot.unmount();
  reactRoot = null;
}
