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
      api('/pomodoro/stats').then((data) => { if (alive) setPomo(data); }).catch(() => {});
    };
    loadPomo();
    const onFocusDone = () => loadPomo();
    document.addEventListener('mrb:pomodoro', onFocusDone);
    return () => {
      alive = false;
      document.removeEventListener('mrb:pomodoro', onFocusDone);
    };
  }, []);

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
          <div className="card-title">番茄时间</div>
          <span className="hint">侧边栏每完成一个 25 分钟专注，这里自动累计</span>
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
            <span className="hint">{doneCount}/{tasks.length} 已完成</span>
          </div>
          <div className="card-body">
            {loading ? (
              <div className="empty">正在加载…</div>
            ) : tasks.length === 0 ? (
              <div className="empty">这一天还没有待办，在下方添加第一条吧</div>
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
