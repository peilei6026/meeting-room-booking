import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { toast } from '../../lib/ui.jsx';
import { can, todayStr, weekdayOf } from '../../lib/format.js';

const QUADRANTS = {
  1: { name: '重要且紧急', color: '#dc2626' },
  2: { name: '重要不紧急', color: '#2563eb' },
  3: { name: '紧急不重要', color: '#f59e0b' },
  4: { name: '不重要不紧急', color: '#94a3b8' },
};

// 每日一签：修身与经营的老话，按日期固定，可手动换
const SIGNS = [
  { text: '命由我作，福自己求。', from: '《了凡四训》', yi: '立目标', ji: '怨天尤人' },
  { text: '务要日日知非，日日改过。', from: '《了凡四训》', yi: '复盘', ji: '掩饰' },
  { text: '昨日之非不可留，今日之是不可执。', from: '《了凡四训》', yi: '放下', ji: '纠缠' },
  { text: '凡天将发斯人也，未发其福，先发其慧。', from: '《了凡四训》', yi: '沉住气', ji: '急功近利' },
  { text: '付出不亚于任何人的努力。', from: '稻盛和夫《活法》', yi: '专注', ji: '空想' },
  { text: '要每天反省。', from: '稻盛和夫《六项精进》', yi: '自省', ji: '抱怨' },
  { text: '不要有感性的烦恼。', from: '稻盛和夫《六项精进》', yi: '就事论事', ji: '情绪内耗' },
  { text: '活着，就要感谢。', from: '稻盛和夫《六项精进》', yi: '说谢谢', ji: '理所当然' },
  { text: '积善行、思利他。', from: '稻盛和夫《六项精进》', yi: '帮一把', ji: '只顾自己' },
  { text: '君子求诸己，小人求诸人。', from: '《论语》', yi: '向内看', ji: '甩锅' },
  { text: '工欲善其事，必先利其器。', from: '《论语》', yi: '整理工具', ji: '硬扛' },
  { text: '不积跬步，无以至千里。', from: '《荀子》', yi: '做一点', ji: '等完美' },
  { text: '天下难事，必作于易；天下大事，必作于细。', from: '《道德经》', yi: '拆小步', ji: '畏难' },
  { text: '知人者智，自知者明。', from: '《道德经》', yi: '认清自己', ji: '瞎比较' },
  { text: '苟日新，日日新，又日新。', from: '《大学》', yi: '小改进', ji: '原地踏步' },
];

const dayStartOf = (dateStr) => new Date(`${dateStr}T00:00:00+08:00`).getTime();

function greeting() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const h = d.getUTCHours();
  if (h < 5) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

function dateText(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${m} 月 ${d} 日 · ${weekdayOf(dateStr)}`;
}

function minutesLeft(ts, now) {
  return Math.max(0, Math.round((Number(ts) - now) / 60000));
}

function meetingState(item, now) {
  if (item.status === 'waitlist') return 'wait';
  if (item.startAt <= now && item.endAt > now) return 'now';
  if (item.endAt <= now) return 'past';
  return 'next';
}

function meetHint(item, now) {
  const m = minutesLeft(item.startAt, now);
  if (m < 60) return `${m} 分钟后开始`;
  const h = Math.floor(m / 60);
  return `${h} 小时后开始`;
}

function endHint(item, now) {
  const m = Math.max(0, Math.round((now - item.endAt) / 60000));
  if (m < 60) return `${m} 分钟前结束`;
  return `${Math.floor(m / 60)} 小时前结束`;
}

function weekRange(today) {
  const [y, m, d] = today.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dow = (dt.getUTCDay() + 6) % 7; // 周一为 0
  const start = dt.getTime() - dow * 86400000;
  return { start, end: start + 7 * 86400000 };
}

function dueText(ts) {
  const d = new Date(Number(ts) + 8 * 3600 * 1000);
  return `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日`;
}

function TaskRow({ task, onDone, onOpen, picked }) {
  const q = QUADRANTS[task.quadrant] || QUADRANTS[1];
  const today = dayStartOf(todayStr());
  const due = task.dueAt ? Number(task.dueAt) : null;
  const overdue = due && due < today;
  const isToday = due && due >= today && due < today + 86400000;
  const label = !due ? '未定日期' : overdue ? '已逾期' : isToday ? '今天截止' : dueText(due);
  return (
    <div className={`tdy-task${picked ? ' is-picked' : ''}`} style={{ '--qt-color': q.color }}>
      <button
        className="qt-check"
        type="button"
        role="checkbox"
        aria-checked="false"
        aria-label="标记为完成"
        onClick={() => onDone(task)}
      />
      <div className="qt-main">
        <div className="qt-title tdy-task-title" onClick={() => onOpen(task)} title="去四象限里处理">
          {task.title}
        </div>
        <div className="tdy-task-meta">
          <span className="tdy-dot" style={{ background: q.color }} />
          {q.name}
          <span className="tdy-sep">·</span>
          {overdue ? (
            <>
              <span className="tdy-overdue">已逾期</span>
              <span className="tdy-sep">·</span>
              {dueText(due)}
            </>
          ) : (
            <span>{label}</span>
          )}
          {task.note ? (<><span className="tdy-sep">·</span>{task.note}</>) : null}
        </div>
      </div>
    </div>
  );
}

function Stat({ num, label, sub, tone }) {
  return (
    <div className={`tdy-stat${tone ? ` ${tone}` : ''}`}>
      <div className="tdy-stat-num">{num}</div>
      <div className="tdy-stat-label">{label}</div>
      {sub ? <div className="tdy-stat-sub">{sub}</div> : null}
    </div>
  );
}

function TodayPage() {
  const today = todayStr();
  const [me, setMe] = useState(null);
  const [meetings, setMeetings] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [mineList, setMineList] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [dayTasks, setDayTasks] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState('');
  const [busyTpl, setBusyTpl] = useState(0);
  const [util, setUtil] = useState(null);
  const [utilRange, setUtilRange] = useState('today');
  const [busy, setBusy] = useState(null);
  const [busyDate, setBusyDate] = useState(todayStr());
  const [busyOnly, setBusyOnly] = useState(false);
  const [features, setFeatures] = useState({});
  const [suggest, setSuggest] = useState(null);
  const [signIndex, setSignIndex] = useState(() => Number(today.replace(/-/g, '')) % SIGNS.length);
  const [ach, setAch] = useState(null);
  const [persona, setPersona] = useState(null);
  const [quickText, setQuickText] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const [habits, setHabits] = useState(null);
  const [pomoWeek, setPomoWeek] = useState(null);
  const [picked, setPicked] = useState(0);
  const [rolling, setRolling] = useState(false);
  const [pet, setPet] = useState(null);
  const [cdn, setCdn] = useState(null);
  const [cdOpen, setCdOpen] = useState(false);
  const [cdTitle, setCdTitle] = useState('');
  const [cdDate, setCdDate] = useState('');
  const [cdEmoji, setCdEmoji] = useState('🎯');
  const rollRef = useRef(null);

  function load() {
    setLoading(true);
    setFailed('');
    Promise.all([
      api(`/reservations/grid?date=${today}`),
      api('/quadrant/tasks').then((d) => d.items || []),
      api('/templates').then((d) => d.items || []).catch(() => []),
      api(`/calendar/tasks?date=${today}`).then((d) => d.items || []).catch(() => []),
      api('/auth/me').then((d) => d.user).catch(() => null),
      api('/reservations?scope=mine').then((d) => d.items || []).catch(() => []),
    ])
      .then(([gridD, allTasks, tpls, days, user, mine]) => {
        const feats = (gridD.rules && gridD.rules.features) || {};
        setFeatures(feats);
        setMeetings([
          ...(gridD.myReservations || []).map((r) => ({ ...r, invited: false })),
          ...(feats.invitees === false ? [] : (gridD.myInvited || []).map((r) => ({ ...r, invited: true }))),
        ].filter((r) => r.date === today && r.status !== 'cancelled'));
        setRooms(gridD.rooms || []);
        setMineList(mine);
        setTasks(allTasks.filter((t) => !t.done));
        setDayTasks(days.filter((t) => !t.done));
        setTemplates(tpls);
        setMe(user);
      })
      .catch((err) => setFailed(err.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    const pull = () => api('/pomodoro/stats?days=7').then((d) => { if (alive) setPomoWeek(d); }).catch(() => {});
    pull();
    document.addEventListener('mrb:pomodoro', pull);
    return () => {
      alive = false;
      document.removeEventListener('mrb:pomodoro', pull);
    };
  }, []);

  useEffect(() => () => { if (rollRef.current) clearInterval(rollRef.current); }, []);

  // 每日三件小事
  useEffect(() => {
    let alive = true;
    api('/habits').then((d) => { if (alive) setHabits(d); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // 工位小宠物 + 倒数日
  useEffect(() => {
    let alive = true;
    api('/fun/pet').then((d) => { if (alive) setPet(d); }).catch(() => {});
    api('/fun/countdowns').then((d) => { if (alive) setCdn(d); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  async function petAction(key) {
    try {
      const before = pet ? pet.stage.key : 0;
      const d = await api('/fun/pet/action', { method: 'POST', body: { action: key } });
      if (d.stage.key > before) toast(`它进化了，现在是「${d.stage.name}」`, 'success');
      else toast('它记下了，心情 +1', 'success');
      setPet(d);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function addCountdown(e) {
    e.preventDefault();
    const title = cdTitle.trim();
    if (!title || !cdDate) return;
    try {
      const d = await api('/fun/countdowns', { method: 'POST', body: { title, targetDate: cdDate, emoji: cdEmoji } });
      setCdn(d);
      setCdTitle('');
      setCdDate('');
      setCdOpen(false);
      toast('记下了，到时候提醒你', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function removeCountdown(id) {
    try {
      await api(`/fun/countdowns/${id}`, { method: 'DELETE' });
      const d = await api('/fun/countdowns');
      setCdn(d);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // 会议人格：半年预订习惯算出来的人设，纯属娱乐
  useEffect(() => {
    let alive = true;
    api('/reservations/persona').then((d) => { if (alive) setPersona(d); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadAch = () => api('/achievements').then((d) => { if (alive) setAch(d); }).catch(() => {});
    loadAch();
    document.addEventListener('mrb:pomodoro', loadAch);
    return () => {
      alive = false;
      document.removeEventListener('mrb:pomodoro', loadAch);
    };
  }, []);

  const fmtDay = (ts) => new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10);

  useEffect(() => {
    const wk = weekRange(today);
    const from = utilRange === 'week' ? fmtDay(wk.start) : today;
    const to = utilRange === 'week' ? fmtDay(wk.end - 86400000) : today;
    if (features.utilization === false) { setUtil(null); return; }
    api(`/reservations/utilization?dateFrom=${from}&dateTo=${to}`)
      .then(setUtil)
      .catch(() => setUtil(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [utilRange, today, features.utilization]);

  useEffect(() => {
    if (features.busy === false) { setBusy(null); return; }
    api(`/reservations/busy?date=${busyDate}`)
      .then(setBusy)
      .catch(() => setBusy(null));
  }, [busyDate, features.busy]);

  async function completeTask(task) {
    try {
      await api(`/quadrant/tasks/${task.id}`, { method: 'PATCH', body: { progress: 100 } });
      setTasks((list) => list.filter((t) => t.id !== task.id));
      toast(`已完成「${task.title}」`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function completeDayTask(dayTask) {
    try {
      await api(`/calendar/tasks/${dayTask.id}`, { method: 'PATCH', body: { done: true } });
      setDayTasks((list) => list.filter((t) => t.id !== dayTask.id));
      toast(`已完成「${dayTask.title}」`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function goBook() {
    location.hash = '#/book';
  }

  function goQuadrant() {
    location.hash = '#/quadrant';
  }

  // 选择困难救星：在今天的待办里滚动抽一件，停在随机一项
  function pickOne() {
    const pool = sortedTasks;
    if (!pool.length) {
      toast('今天没有到期的事，先去日历或四象限记一件', 'warn');
      return;
    }
    if (rollRef.current) clearInterval(rollRef.current);
    setRolling(true);
    let ticks = 0;
    rollRef.current = setInterval(() => {
      ticks += 1;
      const item = pool[Math.floor(Math.random() * pool.length)];
      setPicked(item.id);
      if (ticks >= 8) {
        clearInterval(rollRef.current);
        rollRef.current = null;
        setRolling(false);
        toast(`今天就先做「${item.title}」`, 'success');
      }
    }, 130);
  }

  async function quickAdd(e) {
    e.preventDefault();
    const text = quickText.trim();
    if (!text || quickBusy) return;
    setQuickBusy(true);
    try {
      await api('/calendar/tasks', { method: 'POST', body: { date: today, title: text } });
      setQuickText('');
      toast('记进今天的待办了', 'success');
      load();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setQuickBusy(false);
    }
  }

  async function toggleHabit(key) {
    try {
      const d = await api('/habits/toggle', { method: 'POST', body: { key } });
      setHabits(d);
      if (d.doneCount === d.total) toast('三件小事都做完了，漂亮', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function copyPersona() {
    if (!persona) return;
    const text = `我的会议人格是「${persona.title}」：${persona.line}`;
    try {
      await navigator.clipboard.writeText(text);
      toast('人设已复制，去群里发一句', 'success');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('人设已复制', 'success'); } catch (e2) { toast('复制失败', 'warn'); }
      document.body.removeChild(ta);
    }
  }

  async function copyDigest() {
    try {
      await navigator.clipboard.writeText(digestText);
      toast('本周小结已复制，可以直接粘出去', 'success');
    } catch (err) {
      const ta = document.createElement('textarea');
      ta.value = digestText;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        toast('本周小结已复制', 'success');
      } catch (e2) {
        toast('复制失败，请手动选中文本', 'error');
      }
      ta.remove();
    }
  }

  async function bookTemplate(tpl, date) {
    setBusyTpl(tpl.id);
    try {
      const d = await api(`/templates/${tpl.id}/book`, {
        method: 'POST',
        body: date ? { date } : {},
      });
      setSuggest(null);
      toast(d.message, d.reservation && d.reservation.status === 'waitlist' ? 'warn' : 'success');
      load();
    } catch (err) {
      if (err.code === 'CONFLICT' && err.extra && err.extra.suggestDate) {
        setSuggest({ tplId: tpl.id, date: err.extra.suggestDate });
        toast(`${err.message}`, 'warn');
      } else {
        toast(err.message, 'error');
      }
    } finally {
      setBusyTpl(0);
    }
  }

  const sortedMeetings = meetings.slice().sort((a, b) => a.startAt - b.startAt);
  const confirmed = sortedMeetings.filter((m) => m.status === 'confirmed');
  const waiting = sortedMeetings.filter((m) => m.status === 'waitlist');
  const current = confirmed.find((m) => m.startAt <= now && m.endAt > now);
  const next = confirmed.find((m) => m.startAt > now);
  const todayStart = dayStartOf(today);
  const sortedTasks = tasks
    .filter((t) => t.dueAt && Number(t.dueAt) < todayStart + 86400000)
    .sort((a, b) => {
      const aOver = Number(a.dueAt) < todayStart ? 0 : 1;
      const bOver = Number(b.dueAt) < todayStart ? 0 : 1;
      if (aOver !== bOver) return aOver - bOver;
      if (a.quadrant !== b.quadrant) return a.quadrant - b.quadrant;
      return Number(a.dueAt) - Number(b.dueAt);
    });
  const upcoming = tasks
    .filter((t) => t.dueAt && Number(t.dueAt) >= todayStart + 86400000
      && Number(t.dueAt) < todayStart + 7 * 86400000)
    .sort((a, b) => Number(a.dueAt) - Number(b.dueAt))
    .slice(0, 4);
  const overdueCount = tasks.filter((t) => t.dueAt && Number(t.dueAt) < todayStart).length;
  const week = weekRange(today);
  const weekCount = mineList.filter((r) => r.startAt >= week.start && r.startAt < week.end && r.status !== 'cancelled').length;
  const busyNow = rooms.filter((rm) => (rm.reservations || []).some((x) => x.status === 'confirmed' && x.startAt <= now && x.endAt > now)).length;
  const freeNow = rooms.length - busyNow;

  const utilStats = util ? util.stats : null;
  const utilRooms = util ? (util.rooms || []).slice().sort((a, b) => b.rate - a.rate) : [];
  const utilHours = util ? (util.hours || []) : [];
  const peakMax = utilHours.reduce((m, h) => Math.max(m, h.confirmed), 0) || 1;
  const busyPeople = busy
    ? (busy.people || []).filter((p) => (busyOnly ? p.busyCount > 0 : true))
    : [];

  // 本周速览：会议时长、专注、待办，拼成一段可直接复制的周报
  const weekMeetings = mineList.filter((r) => r.startAt >= week.start && r.startAt < week.end && r.status !== 'cancelled');
  const weekMinutes = weekMeetings.reduce((sum, r) => sum + Math.max(0, r.endAt - r.startAt) / 60000, 0);
  const weekHours = Math.round((weekMinutes / 60) * 10) / 10;
  const weekBusiest = (() => {
    const byDate = {};
    weekMeetings.forEach((r) => { byDate[r.date] = (byDate[r.date] || 0) + 1; });
    const top = Object.entries(byDate).sort((a, b) => b[1] - a[1])[0];
    return top ? { date: top[0], count: top[1] } : null;
  })();
  const busyTone = weekMeetings.length === 0
    ? '会议室很安静，这周时间基本都在自己手里。'
    : weekMinutes >= 40 * 60 * 0.3
      ? '会占了本周一大块时间，记得给自己留几段不被打断的整块时间。'
      : weekMinutes >= 40 * 60 * 0.12
        ? '会开得不算多，节奏还留有余地。'
        : '会议室里的稀客，这周大部分时间是你自己的。';
  const digestText = [
    `本周小结（${fmtDay(week.start)} 至 ${today}）`,
    `会议：${weekMeetings.length} 场，共 ${weekHours} 小时${weekBusiest ? `，最忙在${weekdayOf(weekBusiest.date)}（${weekBusiest.count} 场）` : ''}`,
    `专注：${pomoWeek ? `${pomoWeek.weekCount} 个番茄，共 ${pomoWeek.weekMinutes} 分钟` : '本周暂无记录'}`,
    `待办：累计清掉 ${ach && ach.stats ? ach.stats.tasksDone : 0} 项`,
    busyTone,
  ].join('\n');

  // 今天最长的一段空闲（默认办公时段 08:00–20:00），用来提示“可以约件重要不紧急的事”
  const freeGap = (() => {
    const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const busySpans = confirmed
      .map((m) => [toMin(m.startTime), toMin(m.endTime)])
      .sort((a, b) => a[0] - b[0]);
    const OPEN = 8 * 60;
    const CLOSE = 20 * 60;
    const clock = new Date(now);
    const nowMin = clock.getHours() * 60 + clock.getMinutes();
    // 只提示「从现在起」的空档，过去的时段没有意义
    let cursor = Math.max(OPEN, Math.min(CLOSE, nowMin));
    let best = null;
    // 取眼前这段（最近一段 ≥60 分钟的空档），而不是全天最长的那段
    busySpans.forEach(([st, en]) => {
      if (best || en <= cursor) return;
      if (st - cursor >= 60) best = [cursor, st];
      cursor = Math.max(cursor, en);
    });
    if (!best && CLOSE - cursor >= 60) best = [cursor, CLOSE];
    if (!best) return null;
    const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const mins = best[1] - best[0];
    return { from: fmt(best[0]), to: fmt(best[1]), text: mins >= 120 ? `${Math.floor(mins / 60)} 小时` : `${mins} 分钟` };
  })();
  const agendaAllDay = [
    ...dayTasks.map((t) => ({ kind: 'todo', id: t.id, title: t.title, note: t.note })),
    ...sortedTasks.map((t) => ({ kind: 'quadrant', id: t.id, title: t.title, note: t.note, q: QUADRANTS[t.quadrant] })),
  ];

  return (
    <div className="tdy">
      <header className="page-head">
        <div>
          <h1>我的今天</h1>
          <div className="sub">
            {dateText(today)} · {greeting()}，{me ? me.name : '你好'}。今天有 {confirmed.length} 场会
            {(sortedTasks.length || upcoming.length) ? `、${sortedTasks.length} 项要到期的事`
              : ''}{sortedTasks.length && upcoming.length ? `，本周还有 ${upcoming.length} 项` : ''}{upcoming.length && !sortedTasks.length ? `、本周有 ${upcoming.length} 项要到期的事` : ''}。
          </div>
        </div>
        <div className="head-actions">
          <button className="btn" type="button" onClick={goQuadrant}>四象限</button>
          <button className="btn btn-primary" type="button" onClick={goBook}>去预订</button>
        </div>
      </header>

      <form className="quick-catch" onSubmit={quickAdd}>
        <span className="qc-plus">＋</span>
        <input
          className="qc-input"
          placeholder="随手记点什么，回车存进今天"
          value={quickText}
          maxLength={60}
          onChange={(e) => setQuickText(e.target.value)}
        />
        <button className="btn btn-sm btn-primary" type="submit" disabled={quickBusy || !quickText.trim()}>记下来</button>
      </form>

      {failed ? (
        <div className="empty">
          <strong>加载失败</strong>
          <span>{failed}</span>
          <button className="btn btn-sm btn-primary" type="button" onClick={load}>重试</button>
        </div>
      ) : null}

      {loading ? (
        <div className="empty">正在汇总今天…</div>
      ) : (
        <>
          <div className="tdy-stats">
            <Stat num={confirmed.length} label="今日会议" sub={current ? `进行中 · 空闲 ${freeNow} 间` : next ? `下一场 ${next.startTime} · 空闲 ${freeNow} 间` : `空闲 ${freeNow} 间`} />
            <Stat num={sortedTasks.length} label="今日到期的事" sub={overdueCount ? `已逾期 ${overdueCount} 项，优先处理`
              : upcoming.length ? `本周稍后还有 ${upcoming.length} 项`
                : tasks.length ? `另有 ${Math.max(0, tasks.length - sortedTasks.length)} 项没定日期`
                  : '今天没有到期任务'} tone={overdueCount ? 'is-warn' : ''} />
            <Stat num={waiting.length} label="候补中的会" sub={waiting.length ? '等有人取消才能转正' : '没有被占满的预订'} />
            <Stat num={weekCount} label="本周场次" sub={weekCount ? '本周已订的会议' : '本周还没有预订会议'} />
          </div>

          <div className="tdy-grid">
          <section className="card tdy-agenda">
              <div className="card-head">
                <div>
                  <div className="card-title">今日日程</div>
                  <div className="card-sub">会议按时间排序，待办为全天事项</div>
                </div>
                <button className="btn btn-sm" type="button" onClick={goBook}>查看时间轴</button>
              </div>
              {sortedMeetings.length === 0 && agendaAllDay.length === 0 ? (
                <div className="empty"><strong>今天暂无安排</strong><span>会议和待办都会汇总在这里</span></div>
              ) : (
                <div className="agenda">
                  {sortedMeetings.map((item) => {
                    const state = meetingState(item, now);
                    const badge = state === 'now'
                      ? <span className="badge badge-teal">进行中</span>
                      : state === 'wait'
                        ? <span className="badge badge-amber">候补第 {item.queuePosition} 位</span>
                        : state === 'past'
                          ? <span className="badge badge-gray">已结束</span>
                          : <span className="badge badge-blue">待开始</span>;
                    return (
                      <div key={`m-${item.id}`} className={`agenda-item${state === 'now' ? ' is-now' : ''}${state === 'past' ? ' is-past' : ''}`}>
                        <div className="agenda-time">
                          <div className="agenda-range">{item.startTime}–{item.endTime}</div>
                          <div className="agenda-hint">{state === 'now' ? '进行中' : state === 'past' ? endHint(item, now) : state === 'wait' ? '候补' : meetHint(item, now)}</div>
                        </div>
                        <div className="agenda-main">
                          <div className="agenda-title" title={item.title}>
                            {item.invited ? <span className="badge badge-blue" style={{ marginRight: 6 }}>受邀</span> : null}
                            {item.title}
                          </div>
                          <div className="agenda-meta">
                            {item.roomName}{item.roomLocation ? ` · ${item.roomLocation}` : ''}{item.attendees ? ` · ${item.attendees} 人` : ''}
                            {item.invited ? ` · ${item.userName} 订` : ''}
                            {!item.invited && item.status === 'confirmed' && !item.checkInAt && item.startAt <= now && item.endAt > now
                              ? <span className="agenda-warn"> · 待签到</span> : null}
                          </div>
                        </div>
                        {badge}
                      </div>
                    );
                  })}
                  {agendaAllDay.map((item) => (
                    <div key={`${item.kind}-${item.id}`} className="agenda-item">
                      <div className="agenda-time"><div className="agenda-range">全天</div></div>
                      <div className="agenda-main">
                        <div className="agenda-title">{item.title}</div>
                        <div className="agenda-meta">
                          <span className="notif-tag">{item.kind === 'todo' ? '日历待办' : '四象限'}</span>
                          {item.note ? ` · ${item.note}` : ''}
                        </div>
                      </div>
                      <button
                        className="qt-check"
                        type="button"
                        role="checkbox"
                        aria-label="标记为完成"
                        onClick={() => (item.kind === 'todo' ? completeDayTask(item) : completeTask(item))}
                      />
                    </div>
                  ))}
                </div>
              )}
              {freeGap ? (
                <div className="agenda-gap">
                  <span>今天 <b>{freeGap.from}–{freeGap.to}</b> 空着 {freeGap.text}，适合啃一件重要不紧急的事</span>
                  <button className="btn btn-sm" type="button" onClick={goBook}>约个会</button>
                </div>
              ) : null}
              <div className="agenda-sign">
                <div className="agenda-sign-main">
                  <div className="sign-text">{SIGNS[signIndex].text}</div>
                  <div className="sign-from">{SIGNS[signIndex].from}</div>
                </div>
                <div className="sign-yiji">
                  <span className="sign-yi">宜 {SIGNS[signIndex].yi}</span>
                  <span className="sign-ji">忌 {SIGNS[signIndex].ji}</span>
                </div>
                <button
                  className="btn btn-sm btn-ghost"
                  type="button"
                  onClick={() => setSignIndex((n) => (n + 1) % SIGNS.length)}
                >
                  换一签
                </button>
              </div>
          </section>

            <div className="tdy-side">
              <section className="card">
                <div className="card-head">
                  <div>
                    <div className="card-title">今天要到期的事</div>
                    <div className="card-sub">来自四象限，勾选即完成</div>
                  </div>
                  <div className="chip-row">
                    {sortedTasks.length ? (
                      <button className="btn btn-sm" type="button" onClick={pickOne}>帮我挑一件</button>
                    ) : null}
                    <button className="btn btn-sm" type="button" onClick={goQuadrant}>全部任务</button>
                  </div>
                </div>
                {picked && sortedTasks.length ? (
                  <div className={`pick-banner${rolling ? ' is-rolling' : ''}`}>
                    <span className="pick-label">{rolling ? '正在挑…' : '先做这件'}</span>
                    <span className="pick-title">{sortedTasks.find((t) => t.id === picked) ? sortedTasks.find((t) => t.id === picked).title : ''}</span>
                    <button className="btn btn-sm btn-ghost" type="button" onClick={pickOne} disabled={rolling}>换一件</button>
                  </div>
                ) : null}
                {sortedTasks.length === 0 ? (
                  <div className="empty">
                    <strong>今天没有到期任务</strong>
                    <span>{tasks.length ? `还有 ${tasks.length} 项没定截止日期，在四象限里补充` : '可以在四象限里记新的事'}</span>
                  </div>
                ) : (
                  <div className="tdy-tasks">
                    {sortedTasks.map((task) => (
                      <TaskRow key={task.id} task={task} onDone={completeTask} onOpen={goQuadrant} picked={picked === task.id} />
                    ))}
                  </div>
                )}
              </section>

              {upcoming.length ? (
                <section className="card">
                  <div className="card-head">
                    <div>
                      <div className="card-title">接下来几天</div>
                      <div className="card-sub">本周内到期，提前排时间</div>
                    </div>
                    <button className="btn btn-sm" type="button" onClick={goQuadrant}>全部任务</button>
                  </div>
                  <div className="tdy-tasks">
                    {upcoming.map((task) => (
                      <TaskRow key={task.id} task={task} onDone={completeTask} onOpen={goQuadrant} />
                    ))}
                  </div>
                </section>
              ) : null}

              <section className="card badge-card">
                <div className="card-head">
                  <div>
                    <div className="card-title">我的徽章</div>
                    <div className="card-sub">
                      {ach ? `已解锁 ${ach.badges.filter((b) => b.done).length} / ${ach.badges.length} 枚` : '专注、开会、清清单都会解锁'}
                    </div>
                  </div>
                </div>
                {ach ? (
                  <div className="badge-grid">
                    {ach.badges.map((b) => {
                      const pct = Math.round((b.current / b.target) * 100);
                      return (
                        <div
                          key={b.key}
                          className={`badge-item${b.done ? ' is-on' : ''}`}
                          title={`${b.hint}（${b.current}/${b.target}）`}
                        >
                          <span className="badge-ico">{b.done ? '★' : '☆'}</span>
                          <span className="badge-name">{b.title}</span>
                          <span className="badge-bar"><i style={{ width: `${Math.min(100, pct)}%` }} /></span>
                          <span className="badge-prog">{b.current}/{b.target}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="empty">正在统计…</div>
                )}
              </section>
            </div>
          </div>

          <div className="tdy-grid">
            {features.utilization !== false ? (
            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">会议室利用率</div>
                  <div className="card-sub">
                    {util
                      ? `${utilRange === 'week' ? '本周' : '今天'}整体 ${utilStats.rate}%${utilStats.peakHour != null ? ` · 高峰 ${String(utilStats.peakHour).padStart(2, '0')}:00（${utilStats.peakCount} 场）` : ''}`
                      : '统计中…'}
                  </div>
                </div>
                <div className="chip-row">
                  <button type="button" className={`chip${utilRange === 'today' ? ' is-on' : ''}`} onClick={() => setUtilRange('today')}>今天</button>
                  <button type="button" className={`chip${utilRange === 'week' ? ' is-on' : ''}`} onClick={() => setUtilRange('week')}>本周</button>
                </div>
              </div>
              {!util ? (
                <div className="empty"><strong>统计加载中</strong><span>稍等片刻</span></div>
              ) : (
                <>
                  <div className="util-rooms">
                    {utilRooms.map((r) => (
                      <div className="util-row" key={r.roomId}>
                        <div className="util-name" title={r.name}>{r.name}</div>
                        <div className="util-bar" aria-hidden="true">
                          <span style={{ width: `${Math.min(100, r.rate)}%` }} />
                        </div>
                        <div className="util-value">{r.rate}%</div>
                        <div className="util-meta">{r.sessions} 场{r.waitlistCount ? ` · 候补 ${r.waitlistCount}` : ''}</div>
                      </div>
                    ))}
                  </div>
                  <div className="util-hours">
                    {utilHours.map((h) => (
                      <div className={`util-hour${h.confirmed ? ' is-busy' : ''}`} key={h.hour} title={`${String(h.hour).padStart(2, '0')}:00 · ${h.confirmed} 场`}>
                        <span style={{ height: `${Math.max(6, Math.round((h.confirmed / peakMax) * 100))}%` }} />
                      </div>
                    ))}
                  </div>
                  <div className="util-axis" aria-hidden="true">
                    {utilHours.map((h) => (
                      <span key={h.hour}>{h.hour % 2 === 0 ? String(h.hour).padStart(2, '0') : ''}</span>
                    ))}
                  </div>
                  <div className="util-foot">
                    <span>共 {utilStats.sessions} 场 · 占用 {Math.round(utilStats.busyMinutes / 60)} 小时</span>
                    {utilStats.freeRooms ? <span>{utilStats.freeRooms} 间房整段空着</span> : null}
                  </div>
                </>
              )}
            </section>
            ) : null}

            {features.busy !== false ? (
            <section className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">同事忙闲</div>
                  <div className="card-sub">{busy ? `${busy.people.filter((p) => p.busyCount > 0).length} / ${busy.people.length} 人有会` : '统计中…'}</div>
                </div>
                <div className="chip-row">
                  <button type="button" className={`chip${busyOnly ? ' is-on' : ''}`} onClick={() => setBusyOnly((v) => !v)}>{busyOnly ? '只看有会' : '显示全部'}</button>
                </div>
              </div>
              <div className="card-body">
                <div className="field" style={{ marginBottom: 10 }}>
                  <input className="input" type="date" value={busyDate} onChange={(e) => setBusyDate(e.target.value)} />
                </div>
              {!busy ? (
                <div className="empty"><strong>忙闲加载中</strong><span>稍等片刻</span></div>
              ) : busyPeople.length === 0 ? (
                <div className="empty"><strong>这一天没有人开会</strong><span>整天空闲</span></div>
              ) : (
                <div className="busy-list">
                  {busyPeople.map((p) => (
                    <div className="busy-row" key={p.userId}>
                      <div className="busy-main">
                        <div className="busy-name">{p.name}{p.department ? <span className="busy-dept">{p.department}</span> : null}</div>
                        {p.items.length ? (
                          <div className="busy-items">
                            {p.items.map((it) => (
                              <span className="busy-slot" key={it.id} title={`${it.title} · ${it.roomName}`}>
                                {it.startTime}–{it.endTime}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      {p.busyCount ? (
                        <span className="badge badge-amber">{p.busyCount} 场</span>
                      ) : (
                        <span className="badge badge-teal">空闲</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              </div>
            </section>
            ) : null}
          </div>

          {templates.length ? (
          <section className="card tdy-tpl">
            <div className="card-head">
              <div>
                <div className="card-title">常用例会</div>
                <div className="card-sub">点一下就把下一次订好，不用再选房间和时间</div>
              </div>
              <button className="btn btn-sm" type="button" onClick={goBook}>在预订页管理</button>
            </div>
            {templates.length === 0 ? (
              <div className="empty">
                <strong>还没有常用例会</strong>
                <span>在预订页的「我的预订」里，把固定会议存成例会模板</span>
              </div>
            ) : (
              <div className="tdy-tpl-list">
                {templates.map((tpl) => (
                  <div className="tdy-tpl-item" key={tpl.id}>
                    <div className="tdy-tpl-main">
                      <div className="tdy-tpl-title">{tpl.title}</div>
                      <div className="tdy-tpl-meta">
                        每{tpl.weekdayText} {tpl.startTime}–{tpl.endTime}
                        <span className="tdy-sep">·</span>{tpl.roomName}
                        {tpl.attendees ? ` · ${tpl.attendees} 人` : ''}
                      </div>
                    </div>
                    {suggest && suggest.tplId === tpl.id ? (
                      <button
                        className="btn btn-sm"
                        type="button"
                        disabled={busyTpl === tpl.id}
                        onClick={() => bookTemplate(tpl, suggest.date)}
                      >
                        改订 {suggest.date.slice(5)}
                      </button>
                    ) : null}
                    <button
                      className="btn btn-sm btn-primary"
                      type="button"
                      disabled={busyTpl === tpl.id}
                      onClick={() => bookTemplate(tpl)}
                    >
                      {busyTpl === tpl.id ? '预订中…' : '订下一次'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
          ) : null}

          <section className="card tdy-digest">
            <div className="card-head">
              <div>
                <div className="card-title">本周速览</div>
                <div className="card-sub">把本周的开会和专注自动凑成一段小结，点右边就能复制</div>
              </div>
              <button className="btn btn-sm btn-primary" type="button" onClick={copyDigest}>复制本周小结</button>
            </div>
            <div className="digest-row">
              <div className="digest-cell"><b>{weekMeetings.length}</b><span>场会</span></div>
              <div className="digest-cell"><b>{weekHours}<i>h</i></b><span>会议时长</span></div>
              <div className="digest-cell"><b>{pomoWeek ? pomoWeek.weekCount : '–'}</b><span>个番茄</span></div>
              <div className="digest-cell"><b>{ach && ach.stats ? ach.stats.tasksDone : '–'}</b><span>累计清掉待办</span></div>
              <div className="digest-note">
                <div className="digest-tone">{busyTone}</div>
                <div className="digest-sub">
                  {weekBusiest ? `最忙的是${weekdayOf(weekBusiest.date)}，那天 ${weekBusiest.count} 场会` : '本周还没有预订会议'}
                </div>
              </div>
            </div>
          </section>

          {persona ? (
            <section className="card tdy-persona">
              <div className="card-head">
                <div>
                  <div className="card-title">我的会议人格</div>
                  <div className="card-sub">按你近半年的预订习惯算出来的，纯属娱乐</div>
                </div>
                <button className="btn btn-sm" type="button" onClick={copyPersona}>复制人设</button>
              </div>
              <div className={`persona-body persona-${persona.key}`}>
                <div className="persona-mark">{persona.title}</div>
                <div className="persona-text">
                  <div className="persona-line">{persona.line}</div>
                  <div className="persona-tags">
                    {persona.tags.map((t) => <span key={t} className="badge badge-gray">{t}</span>)}
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {habits ? (
            <section className="card tdy-habits">
              <div className="card-head">
                <div>
                  <div className="card-title">每日三件小事</div>
                  <div className="card-sub">今天做了 {habits.doneCount}/{habits.total} 件，点一下就打卡</div>
                </div>
                <span className="badge badge-gray">连续 {habits.streak} 天</span>
              </div>
              <div className="habit-row">
                {habits.items.map((h) => (
                  <button
                    key={h.key}
                    type="button"
                    className={`habit${h.done ? ' is-done' : ''}`}
                    onClick={() => toggleHabit(h.key)}
                  >
                    <span className="habit-emoji">{h.emoji}</span>
                    <span className="habit-label">{h.label}</span>
                    <span className="habit-hint">{h.hint}</span>
                    <span className="habit-state">{h.done ? '✓ 已完成' : '点一下打卡'}</span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {pet ? (
            <section className="card tdy-pet">
              <div className="card-head">
                <div>
                  <div className="card-title">工位小宠物</div>
                  <div className="card-sub">开会、番茄、打卡、清待办都会给它攒经验，纯自己养</div>
                </div>
                <span className="badge badge-gray">连续互动 {pet.streak} 天</span>
              </div>
              <div className="pet-body">
                <div className="pet-stage">
                  <div className={`pet-face stage-${pet.stage.key}`}>{pet.stage.emoji}</div>
                  <div className="pet-meta">
                    <div className="pet-name">「{pet.stage.name}」期 · 共 {pet.xp} 点经验</div>
                    <div className="pet-mood">{pet.mood}</div>
                    <div className="pet-bar"><i style={{ width: `${pet.stage.progress}%` }} /></div>
                    <div className="pet-bar-cap">
                      {pet.stage.toNext > 0 ? `再 ${pet.stage.toNext} 点进化成「${pet.stage.nextName}」` : '已经是顶配形态'}
                    </div>
                  </div>
                </div>
                <div className="pet-facts">
                  <span>会议 {pet.sources.sessions} 场</span>
                  <span>番茄 {pet.sources.pomos} 个</span>
                  <span>打卡 {pet.sources.habits} 次</span>
                  <span>清待办 {pet.sources.tasksDone} 件</span>
                  <span>互动 {pet.sources.pats} 次</span>
                </div>
                <div className="pet-actions">
                  {pet.actions.map((a) => (
                    <button
                      key={a.key}
                      type="button"
                      className={`pet-act${a.done ? ' is-done' : ''}`}
                      disabled={a.done}
                      onClick={() => petAction(a.key)}
                    >
                      <span className="pet-act-emoji">{a.emoji}</span>
                      {a.done ? '已做' : a.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          ) : null}

          {cdn ? (
            <section className="card tdy-countdown">
              <div className="card-head">
                <div>
                  <div className="card-title">倒数日</div>
                  <div className="card-sub">发工资、过年、纪念日，自己心里有个数</div>
                </div>
                <button className="btn btn-sm" type="button" onClick={() => setCdOpen((v) => !v)}>
                  {cdOpen ? '收起' : '+ 记一个'}
                </button>
              </div>
              <div className="cd-body">
                {cdOpen ? (
                  <form className="cd-form" onSubmit={addCountdown}>
                    <input
                      className="cd-emoji-input"
                      value={cdEmoji}
                      aria-label="图标"
                      onChange={(e) => setCdEmoji(e.target.value)}
                    />
                    <input
                      className="cd-title-input"
                      placeholder="发工资 / 年会 / 生日"
                      value={cdTitle}
                      onChange={(e) => setCdTitle(e.target.value)}
                    />
                    <input
                      className="cd-date-input"
                      type="date"
                      value={cdDate}
                      onChange={(e) => setCdDate(e.target.value)}
                    />
                    <button className="btn btn-sm btn-primary" type="submit" disabled={!cdTitle.trim() || !cdDate}>
                      加上
                    </button>
                  </form>
                ) : null}
                {cdn.items.length ? (
                  <div className="cd-row">
                    {cdn.items.map((it) => (
                      <div key={it.id} className={`cd-item${it.days === 0 ? ' is-today' : ''}`}>
                        <span className="cd-emoji">{it.emoji}</span>
                        <span className="cd-title">{it.title}</span>
                        <span className="cd-num">{it.days > 0 ? it.days : (it.days === 0 ? '今天' : Math.abs(it.days))}</span>
                        <span className="cd-unit">{it.days > 0 ? '天' : (it.days === 0 ? '' : '天前')}</span>
                        <button className="cd-del" type="button" onClick={() => removeCountdown(it.id)} aria-label="删除">×</button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="cd-empty">还没有倒数日，点右上角记一个 —— 发工资、年会、生日、下次放假都能放进来</div>
                )}
              </div>
            </section>
          ) : null}

        </>
      )}
    </div>
  );
}

let reactRoot = null;

export function mount(el) {
  reactRoot = createRoot(el);
  reactRoot.render(<TodayPage />);
}

export function unmount() {
  if (reactRoot) {
    reactRoot.unmount();
    reactRoot = null;
  }
}
