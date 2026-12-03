import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { toast, Modal } from '../../lib/ui.jsx';

const QUADRANTS = [
  { id: 1, title: '重要且紧急', hint: '立刻处理' },
  { id: 2, title: '重要不紧急', hint: '安排整块时间' },
  { id: 3, title: '紧急不重要', hint: '快速处理或委托' },
  { id: 4, title: '不重要不紧急', hint: '尽量少做' },
];

const qtitle = (id) => {
  const q = QUADRANTS.find((item) => item.id === Number(id));
  return q ? q.title : '';
};

function dayStart(value) {
  const d = value instanceof Date ? value : new Date(Number(value));
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function fmtDay(ts) {
  const d = new Date(Number(ts));
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

function toDateInput(ts) {
  const d = new Date(Number(ts));
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

function Card({ task, todayStart, onEdit, onToggle, onDelete, onDragStart }) {
  const done = Boolean(task.done);
  const progress = Number(task.progress) || 0;
  const showBar = !done && progress > 0;
  const overdue = !done && task.dueAt && Number(task.dueAt) < todayStart;

  return (
    <article
      className={`qt-card${done ? ' is-done' : ''}`}
      data-id={task.id}
      data-progress={progress}
      data-done={done ? '1' : '0'}
      draggable
      role="button"
      tabIndex={0}
      aria-label={`任务：${task.title}，点击编辑`}
      title="点击编辑任务"
      onDragStart={(e) => onDragStart(e, task)}
      onClick={() => onEdit(task)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onEdit(task);
        }
      }}
    >
      <button
        className="qt-check"
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? '标记为未完成' : '标记为完成'}
        onClick={(e) => {
          e.stopPropagation();
          onToggle(task);
        }}
      />
      <div className="qt-main">
        <div className="qt-head">
          <div className="qt-title" title={task.title}>{task.title}</div>
          {task.dueAt ? (
            <span className={`qt-due${overdue ? ' overdue' : ''}`} title={`${overdue ? '已逾期' : '截止'} ${fmtDay(task.dueAt)}`}>
              {overdue ? '逾期' : '截止'} {fmtDay(task.dueAt)}
            </span>
          ) : null}
        </div>
        {task.note ? <div className="qt-note" title={task.note}>{task.note}</div> : null}
        {showBar ? (
          <div className="qt-progress">
            <span className="qt-progress-track">
              <i style={{ width: `${progress}%` }} />
            </span>
            <span className="qt-progress-text">{progress}%</span>
          </div>
        ) : null}
      </div>
      <button
        className="qt-del"
        type="button"
        aria-label="删除任务"
        title="删除任务"
        onClick={(e) => {
          e.stopPropagation();
          onDelete(task);
        }}
      >
        ×
      </button>
    </article>
  );
}

function Editor({ task, onClose, onSaved }) {
  const [title, setTitle] = useState(task.title || '');
  const [note, setNote] = useState(task.note || '');
  const [due, setDue] = useState(task.dueAt ? toDateInput(task.dueAt) : '');
  const [quadrant, setQuadrant] = useState(Number(task.quadrant));
  const [progress, setProgress] = useState(Number(task.progress) || 0);
  const [busy, setBusy] = useState(false);

  const quickDate = (kind) => {
    if (kind === 'clear') {
      setDue('');
      return;
    }
    const base = new Date();
    if (kind === 'week') base.setDate(base.getDate() + ((7 - base.getDay()) % 7));
    else base.setDate(base.getDate() + Number(kind));
    setDue(toDateInput(base.getTime()));
  };

  async function save() {
    const t = title.trim();
    if (!t) {
      toast('任务内容不能为空', 'error');
      return;
    }
    const body = {
      title: t,
      note: note.trim(),
      quadrant: Number(quadrant),
      dueAt: due ? new Date(`${due}T00:00:00`).getTime() : null,
    };
    if (progress !== (Number(task.progress) || 0)) body.progress = progress;
    setBusy(true);
    try {
      const res = await api(`/quadrant/tasks/${task.id}`, { method: 'PATCH', body });
      onSaved(res.task, Boolean(task.done));
    } catch (err) {
      toast(err.message, 'error');
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="modal-head">
        <div className="modal-title">编辑任务</div>
        <button className="modal-close" type="button" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="modal-body">
        <div className="field">
          <label>任务内容</label>
          <input className="input" id="edit-title" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label>完成进度</label>
          <div className="qt-pedit">
            <input
              type="range"
              id="edit-progress"
              min={0}
              max={100}
              step={5}
              value={progress}
              aria-label="完成进度"
              onChange={(e) => setProgress(Number(e.target.value))}
            />
            <span className="qt-pedit-val">{progress}%</span>
          </div>
          <div className="qt-pedit-quick">
            {[0, 25, 50, 75, 100].map((n) => (
              <button type="button" key={n} onClick={() => setProgress(n)}>
                {n}%
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label>备注（可选）</label>
          <textarea
            className="input"
            rows={3}
            maxLength={400}
            placeholder="补充说明"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="field">
          <label>截止日期（可选）</label>
          <input className="input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          <div className="qt-due-quick">
            <button type="button" onClick={() => quickDate('0')}>今天</button>
            <button type="button" onClick={() => quickDate('1')}>明天</button>
            <button type="button" onClick={() => quickDate('week')}>本周日</button>
            <button type="button" onClick={() => quickDate('clear')}>清除</button>
          </div>
        </div>
        <div className="field">
          <label>所在象限</label>
          <select className="input" value={quadrant} onChange={(e) => setQuadrant(Number(e.target.value))}>
            {QUADRANTS.map((q) => (
              <option key={q.id} value={q.id}>{q.title}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="modal-foot">
        <button className="btn" type="button" onClick={onClose}>取消</button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={save}>保存</button>
      </div>
    </Modal>
  );
}

function QuadrantPage() {
  const [items, setItems] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState('');
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState('');
  const [selQ, setSelQ] = useState(1);
  const [editing, setEditing] = useState(null);
  const [openDone, setOpenDone] = useState({});
  const [dragOver, setDragOver] = useState(null);
  const [activeCol, setActiveCol] = useState(null);
  const titleRef = useRef(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    let alive = true;
    api('/quadrant/tasks')
      .then((data) => {
        if (!alive) return;
        setItems(data.items || []);
        setLoaded(true);
      })
      .catch((err) => {
        if (!alive) return;
        setFailed(err.message);
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('.modal-mask')) return;
      const key = e.key;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(key)) return;
      if (key === 'Enter') {
        if (!activeCol) return;
        e.preventDefault();
        const btn = document.querySelector(`.qt-col[data-quadrant="${activeCol}"] .qt-add`);
        if (btn) btn.focus();
        return;
      }
      e.preventDefault();
      if (!activeCol) {
        setActiveCol(1);
        return;
      }
      // 按实际排版找最近的列，桌面四列一行、手机单列都能用
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
      if (!dir) return;
      const cols = Array.from(document.querySelectorAll('.qt-col')).map((el) => ({
        id: Number(el.dataset.quadrant),
        r: el.getBoundingClientRect(),
      }));
      const cur = cols.find((c) => c.id === activeCol);
      if (!cur) return;
      let best = null;
      let bestScore = Infinity;
      cols.forEach((c) => {
        if (c.id === cur.id) return;
        const dx = (c.r.left + c.r.width / 2) - (cur.r.left + cur.r.width / 2);
        const dy = (c.r.top + c.r.height / 2) - (cur.r.top + cur.r.height / 2);
        const along = dir[0] ? dx * dir[0] : dy * dir[1];
        if (along <= 1) return;
        const cross = dir[0] ? Math.abs(dy) : Math.abs(dx);
        const score = along + cross * 2;
        if (score < bestScore) { bestScore = score; best = c.id; }
      });
      if (best) setActiveCol(best);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [activeCol]);

  useEffect(() => {
    if (!activeCol) return;
    const el = document.querySelector(`.qt-col[data-quadrant="${activeCol}"]`);
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeCol]);

  const todayStart = dayStart(Date.now());
  const q = query.trim().toLowerCase();
  const visible = items.filter((item) => !q || `${item.title} ${item.note || ''}`.toLowerCase().includes(q));
  // 列内按完成度从高到低，同进度按截止日期近的在前
  const order = (a, b) =>
    (Number(b.progress) || 0) - (Number(a.progress) || 0) ||
    (a.dueAt ? Number(a.dueAt) : Number.MAX_SAFE_INTEGER) - (b.dueAt ? Number(b.dueAt) : Number.MAX_SAFE_INTEGER) ||
    a.id - b.id;
  const pending = items.filter((i) => !i.done).length;
  const overdue = items.filter((i) => !i.done && i.dueAt && Number(i.dueAt) < todayStart).length;
  const dueToday = items.filter((i) => !i.done && i.dueAt && Number(i.dueAt) === todayStart).length;
  const doneCount = items.filter((i) => i.done).length;

  async function add(e) {
    e.preventDefault();
    const t = title.trim();
    if (!t) {
      toast('先写下要做的事', 'error');
      titleRef.current?.focus();
      return;
    }
    const quadrant = Number(selQ);
    try {
      const res = await api('/quadrant/tasks', { method: 'POST', body: { title: t, quadrant } });
      if (res.task) setItems((prev) => [...prev, res.task]);
      toast(`已加入「${qtitle(quadrant)}」`, 'ok');
      setTitle('');
      titleRef.current?.focus();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function toggle(task) {
    try {
      const res = await api(`/quadrant/tasks/${task.id}`, { method: 'PATCH', body: { done: !task.done } });
      const saved = res.task || { ...task, done: !task.done };
      setItems((prev) => prev.map((i) => (i.id === task.id ? saved : i)));
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function remove(task) {
    try {
      await api(`/quadrant/tasks/${task.id}`, { method: 'DELETE' });
      setItems((prev) => prev.filter((i) => i.id !== task.id));
      toast('已删除任务', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function move(taskId, target) {
    const task = items.find((i) => i.id === taskId);
    if (!task || Number(task.quadrant) === target) return;
    try {
      const res = await api(`/quadrant/tasks/${taskId}`, { method: 'PATCH', body: { quadrant: target } });
      const saved = res.task || { ...task, quadrant: target };
      setItems((prev) => prev.map((i) => (i.id === taskId ? saved : i)));
      toast(`已移动到「${qtitle(target)}」`, 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function saved(task, wasDone) {
    setItems((prev) => prev.map((i) => (i.id === task.id ? task : i)));
    setEditing(null);
    if (task.done && !wasDone) toast('进度 100%，已归档到「已完成」', 'ok');
    else toast('任务已更新', 'ok');
  }

  if (failed) {
    return (
      <div className="empty">
        <strong>任务加载失败</strong>
        {failed}
      </div>
    );
  }
  if (!loaded) return <div className="empty">正在加载…</div>;

  return (
    <>
      <div className="qt-hero">
        <div className="qt-hero-copy">
          <h1 className="qt-hero-title">四象限工作法</h1>
          <p className="qt-hero-sub">先清空重要且紧急，再为重要不紧急留出整块时间。点击任务可改内容与截止日期。</p>
        </div>
        <form className="qt-hero-form" onSubmit={add}>
          <input
            ref={titleRef}
            maxLength={80}
            placeholder="写下一件要做的事…"
            autoComplete="off"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <select aria-label="选择象限" value={selQ} onChange={(e) => setSelQ(Number(e.target.value))}>
            {QUADRANTS.map((item) => (
              <option key={item.id} value={item.id}>{item.title}</option>
            ))}
          </select>
          <button type="submit">添加</button>
        </form>
      </div>

      <div className="qt-tools">
        <input
          className="qt-search"
          placeholder="搜索任务…"
          autoComplete="off"
          aria-label="搜索任务"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="qt-sort-hint">列内按完成度排序</span>
        <div className="qt-stats">
          <span>待办 <b>{pending}</b></span>
          <span className={overdue ? 'is-alert' : ''}>逾期 <b>{overdue}</b></span>
          <span>今日到期 <b>{dueToday}</b></span>
          <span>已完成 <b>{doneCount}</b></span>
        </div>
      </div>

      <div className="qt-board">
        {QUADRANTS.map((quad) => {
          const todo = visible.filter((i) => i.quadrant === quad.id && !i.done).sort(order);
          const done = visible.filter((i) => i.quadrant === quad.id && i.done).sort(order);
          return (
            <section
              className={`qt-col${activeCol === quad.id ? ' is-active' : ''}`}
              data-quadrant={quad.id}
              aria-label={quad.title}
              tabIndex={-1}
              key={quad.id}
            >
              <header className="qt-col-head">
                <span className="qt-mark" />
                <div className="qt-col-name">
                  <div className="qt-col-title">{quad.title}</div>
                  <div className="qt-col-hint">
                    {quad.hint}
                    {done.length ? ` · 已完成 ${done.length}` : ''}
                  </div>
                </div>
                <span className="qt-count"><b>{todo.length}</b> 项</span>
              </header>
              <div
                className={`qt-list${dragOver === quad.id ? ' drop-target' : ''}`}
                data-quadrant={quad.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(quad.id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(null);
                  draggingRef.current = false;
                  const id = Number(e.dataTransfer.getData('text/plain'));
                  if (id) move(id, quad.id);
                }}
              >
                {todo.map((task) => (
                  <Card
                    key={task.id}
                    task={task}
                    todayStart={todayStart}
                    onEdit={(t) => {
                      if (draggingRef.current) return;
                      setEditing(t);
                    }}
                    onToggle={toggle}
                    onDelete={remove}
                    onDragStart={(e, t) => {
                      draggingRef.current = true;
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(t.id));
                    }}
                  />
                ))}
                {todo.length ? null : <div className="qt-empty">{q ? '没有匹配的任务' : '把任务拖到这里'}</div>}
              </div>
              <div
                className={`qt-foot${openDone[quad.id] ? ' is-open' : ''}`}
                data-quadrant={quad.id}
                onDragStartCapture={() => { draggingRef.current = false; }}
              >
                <button
                  className="qt-add"
                  type="button"
                  onClick={() => {
                    setSelQ(quad.id);
                    titleRef.current?.focus();
                    titleRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                  }}
                >
                  ＋ 添加任务
                </button>
                <button
                  className="qt-done-toggle"
                  type="button"
                  aria-expanded={Boolean(openDone[quad.id])}
                  hidden={done.length === 0}
                  onClick={() => setOpenDone((prev) => ({ ...prev, [quad.id]: !prev[quad.id] }))}
                >
                  <span className="qt-done-n">已完成 {done.length}</span>
                  <span className="qt-done-caret">▾</span>
                </button>
                <div className="qt-done-list" hidden={!openDone[quad.id]}>
                  {done.map((task) => (
                    <Card
                      key={task.id}
                      task={task}
                      todayStart={todayStart}
                      onEdit={(t) => setEditing(t)}
                      onToggle={toggle}
                      onDelete={remove}
                      onDragStart={(e, t) => {
                        draggingRef.current = true;
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(t.id));
                      }}
                    />
                  ))}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {editing ? <Editor task={editing} onClose={() => setEditing(null)} onSaved={saved} /> : null}
    </>
  );
}

let reactRoot = null;

export function mount(el) {
  if (reactRoot) return;
  reactRoot = createRoot(el);
  reactRoot.render(<QuadrantPage />);
}

export function unmount() {
  if (!reactRoot) return;
  reactRoot.unmount();
  reactRoot = null;
}
