import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { api, BASE } from '../../lib/api.js';
import { toast, Modal } from '../../lib/ui.jsx';

const OFFSET_MS = 8 * 60 * 60 * 1000;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const pad2 = (n) => String(n).padStart(2, '0');

function todayStr() {
  const d = new Date(Date.now() + OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0) + n * 86400000);
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

function dateLabel(dateStr) {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${m} 月 ${d} 日 · ${weekdayOf(dateStr)}`;
}

function timeToMin(value) {
  const [h, m] = String(value || '00:00').split(':').map(Number);
  return h * 60 + m;
}

function minsToTime(min) {
  return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`;
}

function minsOfTs(ts) {
  const d = new Date(Number(ts) + OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function nowMinutes() {
  const d = new Date(Date.now() + OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

const can = (me, perm) => Boolean(me && Array.isArray(me.permissions) && me.permissions.includes(perm));

const COMMON_TITLES = ['产品周会', '部门例会', '项目评审', '面试', '培训', '客户接待', '头脑风暴', '汇报答辩', '复盘会', '协调沟通'];

const PREF_KEY = 'mrb-booking-pref';
function readPref() {
  try { return JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch { return {}; }
}
function writePref(pref) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch { /* 隐私模式下忽略 */ }
}

function roomOptionLabel(room) {
  return `${room.name}${room.location ? `（${room.location}）` : ''}${room.capacity ? ` · ${room.capacity} 人` : ''}`;
}

function findItem(grid, id) {
  if (!grid) return null;
  const all = (grid.rooms || []).flatMap((r) => (r.reservations || []).map((x) => ({ ...x, roomName: x.roomName || r.name, roomLocation: x.roomLocation || r.location })));
  return all.find((r) => r.id === id) || (grid.myReservations || []).find((r) => r.id === id) || null;
}

function BookingModal({ data, opts, onClose, onDone }) {
  const rooms = data.rooms;
  const rules = data.rules;
  const features = rules.features || {}
  const editing = opts.reservation || null;
  const pref = editing ? {} : readPref();
  const prefRoom = rooms.find((r) => r.id === Number(pref.roomId));
  const [roomId, setRoomId] = useState(editing ? editing.roomId : (prefRoom ? prefRoom.id : opts.roomId || rooms[0].id));
  const [date, setDate] = useState(opts.date || data.date);
  const [start, setStart] = useState('');
  const [duration, setDuration] = useState(Number(pref.duration) || 0);
  const [title, setTitle] = useState(editing ? editing.title : (pref.title || ''));
  const [attendees, setAttendees] = useState(editing && editing.attendees ? String(editing.attendees) : (pref.attendees != null ? String(pref.attendees) : ''));
  const [note, setNote] = useState(editing && editing.note ? editing.note : '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [people, setPeople] = useState([]);
  const [busyMap, setBusyMap] = useState({});
  const [inviteeIds, setInviteeIds] = useState(
    editing && Array.isArray(editing.invitees) ? editing.invitees.map((i) => i.userId) : [],
  );
  const [peopleKw, setPeopleKw] = useState('');
  const [weeks, setWeeks] = useState(1);

  const room = rooms.find((r) => r.id === Number(roomId)) || rooms[0];
  const openS = timeToMin(room.openStart);
  const openE = timeToMin(room.openEnd);
  const isToday = date === todayStr();

  const attendeeNum = Number(attendees || 0);
  const startMin = start ? timeToMin(start) : 0;
  const endMin = duration ? startMin + duration : 0;
  function roomFree(r) {
    const busy = (r.reservations || []).some((x) => {
      if (x.status === 'cancelled') return false;
      const s = minsOfTs(x.startAt);
      const e = minsOfTs(x.endAt);
      return s < endMin && e > startMin;
    });
    const capOk = r.capacity === 0 || attendeeNum <= r.capacity;
    return !busy && capOk;
  }
  const freeRooms = start && duration ? rooms.filter(roomFree) : [];
  const sortedFree = freeRooms.slice().sort((a, b) => (a.capacity - attendeeNum) - (b.capacity - attendeeNum) || a.id - b.id);
  const currentFree = start && duration ? roomFree(room) : true;
  function roomAvailLabel(r) {
    if (!start || !duration) return '';
    if (!roomFree(r)) {
      const capBad = r.capacity > 0 && attendeeNum > r.capacity;
      return capBad ? ' · 容量不足' : ' · 时段冲突';
    }
    return ' · 空闲';
  }

  useEffect(() => {
    api('/users/people')
      .then((d) => setPeople(d.items || []))
      .catch(() => setPeople([]));
  }, []);

  useEffect(() => {
    api(`/reservations/busy?date=${date}`)
      .then((d) => {
        const map = {};
        (d.people || []).forEach((p) => { map[p.userId] = p; });
        setBusyMap(map);
      })
      .catch(() => setBusyMap({}));
  }, [date]);

  /** 所选同事在该时段是否已有会议，返回冲突项 */
  function inviteeConflict(userId) {
    const p = busyMap[userId];
    if (!p || !start || !duration) return null;
    const s = timeToMin(start);
    const e = s + duration;
    return (p.items || []).find((it) => minsOfTs(it.startAt) < e && minsOfTs(it.endAt) > s) || null;
  }

  const kwPeople = peopleKw.trim().toLowerCase();
  const peopleOptions = people
    .filter((p) => !inviteeIds.includes(p.id))
    .filter((p) => !kwPeople || `${p.name}${p.department || ''}`.toLowerCase().includes(kwPeople))
    .slice(0, 12);

  function toggleInvitee(id) {
    setInviteeIds((list) => {
      const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      setAttendees((cur) => (cur === '' || cur === '0' ? String(next.length + 1) : cur));
      return next;
    });
  }

  const startOptions = [];
  for (let m = openS; m < openE; m += rules.slotMinutes) {
    if (isToday && m <= nowMinutes()) continue;
    startOptions.push(minsToTime(m));
  }

  const maxDur = start ? Math.min(rules.maxDurationMinutes, openE - timeToMin(start)) : 0;
  const durOptions = [];
  if (start) {
    for (let d = rules.slotMinutes; d <= maxDur; d += rules.slotMinutes) durOptions.push(d);
  }

  useEffect(() => {
    const list = startOptions.slice();
    if (editing) {
      if (!list.includes(editing.startTime)) list.push(editing.startTime);
      setStart(editing.startTime);
      return;
    }
    const pref = opts.startTime;
    setStart(list.includes(pref) ? pref : list[0] || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, date]);

  useEffect(() => {
    if (!start) {
      setDuration(0);
      return;
    }
    if (editing) {
      const want = Math.round((editing.endAt - editing.startAt) / 60000);
      setDuration(durOptions.includes(want) ? want : durOptions[0] || 0);
      return;
    }
    const prefDur = Number(pref.duration);
    setDuration(durOptions.includes(prefDur) ? prefDur : (durOptions.includes(60) ? 60 : durOptions[0] || 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  async function submit(e) {
    e.preventDefault();
    setErr('');
    if (!start || !duration) {
      setErr('请选择有效的开始时间与时长');
      return;
    }
    if (!title.trim()) {
      setErr('请填写会议主题');
      return;
    }
    if (date < todayStr()) {
      setErr('不能预订已经过去的日期');
      return;
    }
    const attendeeCount = Number(attendees || 0);
    if (!Number.isInteger(attendeeCount) || attendeeCount < 0) {
      setErr('参会人数必须是非负整数');
      return;
    }
    if (room.capacity > 0 && attendeeCount > room.capacity) {
      setErr(`参会人数超过会议室容纳上限（${room.capacity} 人）`);
      return;
    }
    const body = {
      roomId: Number(roomId),
      date,
      startTime: start,
      endTime: minsToTime(timeToMin(start) + duration),
      title: title.trim(),
      attendees: attendeeCount,
      note: note.trim(),
      inviteeIds,
    };
    setBusy(true);
    try {
      const res = (!editing && weeks > 1)
        ? await api('/reservations/series', { method: 'POST', body: { ...body, weeks } })
        : editing
          ? await api(`/reservations/${editing.id}`, { method: 'PUT', body })
          : await api('/reservations', { method: 'POST', body });
      if (res.waitlisted) toast('已进入候补队列，有空位时自动转正', 'warn');
      else toast(res.message || '操作成功', res.created && !res.created.length ? 'warn' : 'success');
      writePref({ title: title.trim(), attendees: attendeeCount, duration, roomId: Number(roomId) });
      onDone(body.date);
    } catch (e2) {
      setBusy(false);
      const conflicts =
        e2.extra && Array.isArray(e2.extra.conflicts)
          ? e2.extra.conflicts.map((c) => `${c.startTime}–${c.endTime} ${c.title}`).join('；')
          : '';
      setErr(conflicts ? `${e2.message}（${conflicts}）` : e2.message);
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="modal-head">
        <div className="modal-title">{editing ? '修改预订' : '新建预订'}</div>
        <button className="modal-close" type="button" onClick={onClose}>×</button>
      </div>
      <form onSubmit={submit}>
        <div className="modal-body">
          <div className="form-grid cols-2">
            <div className="field">
              <label>会议室</label>
              <select className="input" value={roomId} disabled={Boolean(editing)} onChange={(e) => setRoomId(Number(e.target.value))}>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>{roomOptionLabel(r)}{roomAvailLabel(r)}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>日期</label>
              <input className="input" type="date" value={date} disabled={Boolean(editing)} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="field">
              <label>开始时间</label>
              <select className="input" value={start} onChange={(e) => setStart(e.target.value)}>
                {startOptions.length ? startOptions.map((t) => <option key={t} value={t}>{t}</option>) : <option value="">当日已无可预订时段</option>}
              </select>
            </div>
            <div className="field">
              <label>时长</label>
              <select className="input" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                {durOptions.length ? durOptions.map((d) => (
                  <option key={d} value={d}>{d} 分钟 · 至 {minsToTime(timeToMin(start) + d)}</option>
                )) : <option value="">—</option>}
              </select>
            </div>
            <div className="field">
              <label>会议主题 <span style={{ color: 'var(--danger)' }}>*</span></label>
              <input className="input" maxLength={60} list="common-titles" placeholder="如：产品周会" value={title} onChange={(e) => setTitle(e.target.value)} />
              <datalist id="common-titles">
                {COMMON_TITLES.map((t) => <option key={t} value={t} />)}
              </datalist>
            </div>
            <div className="field">
              <label>参会人数</label>
              <input className="input" type="number" min={0} step={1} placeholder="可选" value={attendees} onChange={(e) => setAttendees(e.target.value)} />
            </div>
            {!editing && features.series !== false ? (
              <div className="field">
                <label>重复</label>
                <select className="input" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
                  <option value={1}>仅这一次</option>
                  <option value={2}>每周一次 · 连着 2 周</option>
                  <option value={4}>每周一次 · 连着 4 周</option>
                  <option value={8}>每周一次 · 连着 8 周</option>
                  <option value={12}>每周一次 · 连着 12 周</option>
                </select>
                {weeks > 1 ? <span className="hint">每周同一时间自动预订，冲突的那一周会跳过</span> : null}
              </div>
            ) : null}
          </div>
          <div className="form-grid" style={{ marginTop: 14 }}>
            {features.invitees !== false ? (
            <div className="field">
              <label>参会人 <span className="hint-inline">可选，用于名单与站内邀请</span></label>
              <div className="invitee-box">
                {inviteeIds.length ? (
                  <div className="chip-row invitee-chosen">
                    {inviteeIds.map((id) => {
                      const person = people.find((p) => p.id === id);
                      const hit = inviteeConflict(id);
                      return (
                        <button
                          key={id}
                          type="button"
                          className={`chip is-on${hit ? ' is-busy' : ''}`}
                          title={hit ? `该时段在 ${hit.roomName} 有「${hit.title}」` : '点击移除'}
                          onClick={() => toggleInvitee(id)}
                        >
                          {person ? person.name : `#${id}`}{hit ? ' · 冲突' : ''} ×
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                <input
                  className="input"
                  placeholder="输入姓名或部门搜索同事"
                  value={peopleKw}
                  onChange={(e) => setPeopleKw(e.target.value)}
                />
                {peopleKw.trim() && peopleOptions.length ? (
                  <div className="invitee-options">
                    {peopleOptions.map((p) => {
                      const hit = inviteeConflict(p.id);
                      return (
                        <button key={p.id} type="button" className="invitee-option" onClick={() => { toggleInvitee(p.id); setPeopleKw(''); }}>
                          <span className="invitee-name">{p.name}</span>
                          <span className="invitee-meta">{p.department || '未设部门'}{p.position ? ` · ${p.position}` : ''}</span>
                          {hit ? <span className="invitee-flag">该时段有会</span> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {peopleKw.trim() && !peopleOptions.length ? (
                  <div className="hint">没有匹配的同事</div>
                ) : null}
              </div>
            </div>
            ) : null}
          </div>
          <div className="form-grid">
            <div className="field">
              <label>备注</label>
              <textarea className="input" maxLength={200} placeholder="可选，例如：需要提前准备白板笔" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          {start && duration ? (
            freeRooms.length ? (
              <div className="rec-hint">
                <span>{currentFree ? `该时段「${room.name}」可用` : `该时段推荐：${sortedFree.slice(0, 3).map((r) => r.name).join('、')}`}</span>
                {!currentFree && sortedFree[0] ? (
                  <button type="button" className="btn btn-sm" onClick={() => setRoomId(sortedFree[0].id)}>改用 {sortedFree[0].name}</button>
                ) : null}
              </div>
            ) : (
              <div className="rec-hint is-warn">该时段没有满足人数要求的空闲房间，可换个时间或房间</div>
            )
          ) : null}
          <p className="hint" style={{ marginTop: 12 }}>
            开放时段 {room.openStart}–{room.openEnd} · {rules.slotMinutes} 分钟/槽 · 单次最长 {rules.maxDurationMinutes} 分钟 · 冲突时
            {rules.conflictStrategy === 'waitlist' ? '进入候补队列' : '拒绝并提示冲突'}
          </p>
          <div className="form-error">{err}</div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{editing ? '保存修改' : '提交预订'}</button>
        </div>
      </form>
    </Modal>
  );
}

function CalendarFeedModal({ info, loading, onClose }) {
  function copy() {
    const text = info.url;
    const done = () => toast('订阅地址已复制，去日历 App 里粘贴', 'success');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallback());
    } else {
      fallback();
    }
    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请手动选中地址', 'warn'); }
      document.body.removeChild(ta);
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="modal-head">
        <div className="modal-title">订阅日历</div>
        <button className="modal-close" type="button" onClick={onClose}>×</button>
      </div>
      <div className="modal-body">
        <p className="cal-tip">把下面的地址加进手机日历或 Outlook 的「订阅日历」，你的会议会自动出现在系统日历里，改期也会跟着变。</p>
        {loading ? (
          <div className="cal-loading">正在生成订阅地址…</div>
        ) : info ? (
          <>
            <div className="cal-url">{info.url}</div>
            <div className="cal-actions">
              <button className="btn btn-primary btn-sm" type="button" onClick={copy}>复制地址</button>
              <a className="btn btn-sm" href={`${BASE}/api/reservations/mine.ics`} download="my-meetings.ics">下载 .ics</a>
            </div>
            <div className="cal-steps">
              <div><b>iPhone</b> 设置 → 日历 → 账户 → 添加账户 → 其他 → 添加已订阅的日历</div>
              <div><b>Outlook</b> 日历 → 添加日历 → 从 Internet 订阅</div>
              <div><b>Google 日历</b> 其他日历 → 通过网址添加</div>
            </div>
          </>
        ) : (
          <div className="cal-loading">暂时生成失败，稍后再试</div>
        )}
      </div>
      <div className="modal-foot">
        <button className="btn" type="button" onClick={onClose}>关闭</button>
      </div>
    </Modal>
  );
}

function DetailModal({ item, me, features = {}, onClose, onEdit, onCancel, onTask, onTemplate, onCheckIn, onRelease }) {
  const own = me && item.userId === me.id;
  const editable = item.status !== 'cancelled' && (own || can(me, 'reservation:update'));
  const cancelable = item.status !== 'cancelled' && (own || can(me, 'reservation:delete'));
  const canTask = item.status === 'confirmed' && can(me, 'reservation:create');
  const canTemplate = item.status === 'confirmed' && own && can(me, 'reservation:create');
  const now = Date.now();
  const checkinOn = features.checkin !== false;
  const canCheckIn = checkinOn && item.status === 'confirmed' && !item.checkInAt
    && now >= item.startAt - 15 * 60000 && now < item.endAt
    && (own || can(me, 'reservation:update'));
  const canRelease = checkinOn && item.status === 'confirmed' && !item.checkInAt
    && now >= item.startAt + 15 * 60000 && now < item.endAt
    && (own || can(me, 'reservation:delete'));

  return (
    <Modal onClose={onClose}>
      <div className="modal-head">
        <div className="modal-title">预订详情</div>
        <button className="modal-close" type="button" onClick={onClose}>×</button>
      </div>
      <div className="modal-body">
        <dl className="detail-list">
          <dt>会议主题</dt><dd>{item.title}</dd>
          <dt>会议室</dt><dd>{item.roomName}{item.roomLocation ? ` · ${item.roomLocation}` : ''}</dd>
          <dt>时间</dt><dd>{item.date} {item.startTime}–{item.endTime}</dd>
          <dt>预订人</dt><dd>{item.userName}</dd>
          <dt>参会人数</dt><dd>{item.attendees ? `${item.attendees} 人` : '未填写'}</dd>
          {item.invitees && item.invitees.length ? (
            <>
              <dt>参会人</dt>
              <dd>{item.invitees.map((i) => i.name).join('、')}</dd>
            </>
          ) : null}
          <dt>状态</dt>
          <dd>
            {item.status === 'confirmed'
              ? <span className="badge badge-teal">已确认</span>
              : item.status === 'waitlist'
                ? <span className="badge badge-amber">候补第 {item.queuePosition} 位</span>
                : <span className="badge badge-gray">已取消</span>}
          </dd>
          {item.note ? (<><dt>备注</dt><dd>{item.note}</dd></>) : null}
          {item.checkInAt ? (<><dt>签到</dt><dd>{new Date(item.checkInAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 已签到</dd></>) : null}
          {item.cancelReason ? (<><dt>取消原因</dt><dd>{item.cancelReason}</dd></>) : null}
        </dl>
      </div>
      <div className="modal-foot">
        <button className="btn" type="button" onClick={onClose}>关闭</button>
        {item.status !== 'cancelled' ? (
          <a className="btn" href={`${BASE}/api/reservations/${item.id}/ics`} download={`会议-${item.id}.ics`}>加入日历</a>
        ) : null}
        {canCheckIn ? <button className="btn btn-primary" type="button" onClick={() => onCheckIn(item)}>签到</button> : null}
        {canRelease ? <button className="btn btn-danger" type="button" onClick={() => onRelease(item)}>释放房间</button> : null}
        {canTask ? <button className="btn" type="button" onClick={() => onTask(item)}>生成待办</button> : null}
        {canTemplate ? <button className="btn" type="button" onClick={() => onTemplate(item)}>存为例会</button> : null}
        {editable ? <button className="btn" type="button" onClick={() => onEdit(item)}>修改</button> : null}
        {cancelable ? <button className="btn btn-danger" type="button" onClick={() => onCancel(item)}>取消预订</button> : null}
      </div>
    </Modal>
  );
}

const TASK_QUADRANTS = [
  { id: 1, label: '重要且紧急 · 立刻做' },
  { id: 2, label: '重要不紧急 · 排进日程' },
  { id: 3, label: '紧急不重要 · 快速处理' },
  { id: 4, label: '不重要不紧急 · 尽量少做' },
];

/** 会议 → 四象限待办 */
function TaskModal({ item, onClose, onDone }) {
  const [title, setTitle] = useState(item.title);
  const [quadrant, setQuadrant] = useState(2);
  const [dueDate, setDueDate] = useState(addDays(item.date, 7));
  const [note, setNote] = useState(`会议：${item.date} ${item.startTime}–${item.endTime} · ${item.roomName}${item.roomLocation ? ` ${item.roomLocation}` : ''}`);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!title.trim()) { toast('请填写任务内容', 'warn'); return; }
    setBusy(true);
    try {
      const dueAt = dueDate ? new Date(`${dueDate}T12:00:00+08:00`).getTime() : null;
      await api('/quadrant/tasks', {
        method: 'POST',
        body: { title: title.trim(), note: note.trim(), quadrant: Number(quadrant), dueAt },
      });
      toast('已生成待办，可在四象限里跟进', 'success');
      onDone();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-head">
          <div className="modal-title">会议结论转待办</div>
          <button className="modal-close" type="button" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <div className="field">
            <label>任务内容</label>
            <input className="input" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
          </div>
          <div className="field" style={{ marginTop: 12 }}>
            <label>放到四象限</label>
            <select className="input" value={quadrant} onChange={(e) => setQuadrant(e.target.value)}>
              {TASK_QUADRANTS.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
            </select>
          </div>
          <div className="field" style={{ marginTop: 12 }}>
            <label>截止日期</label>
            <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            <div className="card-sub">默认按会议后一周，可清空表示不定日期</div>
          </div>
          <div className="field" style={{ marginTop: 12 }}>
            <label>备注</label>
            <textarea className="input" rows={3} maxLength={400} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" type="button" onClick={onClose}>取消</button>
          <button className="btn btn-primary" type="submit" disabled={busy}>生成待办</button>
        </div>
      </form>
    </Modal>
  );
}

/** 会议 → 每周例会模板 */
function TemplateModal({ item, onClose, onDone }) {
  const [weekday, setWeekday] = useState(new Date(`${item.date}T00:00:00+08:00`).getUTCDay());
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/templates', {
        method: 'POST',
        body: {
          title: item.title,
          roomId: item.roomId,
          attendees: item.attendees,
          weekday: Number(weekday),
          startTime: item.startTime,
          endTime: item.endTime,
          note: item.note || '',
        },
      });
      toast(`已存为例会：每${WEEKDAYS[weekday]} ${item.startTime}–${item.endTime}`, 'success');
      onDone();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-head">
          <div className="modal-title">存为常用例会</div>
          <button className="modal-close" type="button" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          <dl className="detail-list">
            <dt>会议主题</dt><dd>{item.title}</dd>
            <dt>固定时间</dt><dd>{item.startTime}–{item.endTime}</dd>
            <dt>会议室</dt><dd>{item.roomName}{item.roomLocation ? ` · ${item.roomLocation}` : ''}</dd>
            {item.attendees ? (<><dt>参会人数</dt><dd>{item.attendees} 人</dd></>) : null}
          </dl>
          <div className="field" style={{ marginTop: 14 }}>
            <label>每周哪一天</label>
            <div className="chip-row">
              {WEEKDAYS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  className={`chip${Number(weekday) === idx ? ' is-on' : ''}`}
                  onClick={() => setWeekday(idx)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="card-sub">存好后在「常用例会」里点一下，就能把下一次订好</div>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" type="button" onClick={onClose}>取消</button>
          <button className="btn btn-primary" type="submit" disabled={busy}>存为例会</button>
        </div>
      </form>
    </Modal>
  );
}

function CancelModal({ item, onClose, onConfirm, busy }) {
  const [reason, setReason] = useState('');
  return (
    <Modal onClose={onClose}>
      <div className="modal-head">
        <div className="modal-title">取消预订</div>
        <button className="modal-close" type="button" onClick={onClose}>×</button>
      </div>
      <div className="modal-body">
        <p style={{ margin: 0 }}>确认取消「{item.title}」（{item.date} {item.startTime}–{item.endTime}）吗？</p>
        <div className="field" style={{ marginTop: 14 }}>
          <label>取消原因（可选）</label>
          <input className="input" maxLength={100} placeholder="如：会议改期" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </div>
      <div className="modal-foot">
        <button className="btn" type="button" onClick={onClose}>再想想</button>
        <button className="btn btn-danger" type="button" disabled={busy} onClick={() => onConfirm(reason.trim())}>确认取消</button>
      </div>
    </Modal>
  );
}

let savedDate = todayStr();

function BookingPage() {
  const [date, setDate] = useState(savedDate);
  const [grid, setGrid] = useState(null);
  const [me, setMe] = useState(null);
  const [failed, setFailed] = useState('');
  const [booking, setBooking] = useState(null);
  const [detail, setDetail] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [taskSource, setTaskSource] = useState(null);
  const [tplSource, setTplSource] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [busyTpl, setBusyTpl] = useState(0);
  const [tplSuggest, setTplSuggest] = useState(null);
  const [mineKw, setMineKw] = useState('');
  const [myAll, setMyAll] = useState([]);
  const [mineStatus, setMineStatus] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [eqFilter, setEqFilter] = useState([]);
  const [minCap, setMinCap] = useState(0);
  const [freeOnly, setFreeOnly] = useState(false);
  const [calOpen, setCalOpen] = useState(false);
  const [calInfo, setCalInfo] = useState(null);
  const [calLoading, setCalLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    api('/auth/me').then((d) => { if (alive) setMe(d.user); }).catch(() => {});
    loadTemplates();
    loadMine();
    return () => { alive = false; };
  }, []);

  function openCalendar() {
    setCalOpen(true);
    if (calInfo || calLoading) return;
    setCalLoading(true);
    api('/reservations/feed-url')
      .then((d) => setCalInfo({ ...d, url: `${location.origin}${d.path}` }))
      .catch(() => setCalInfo(null))
      .finally(() => setCalLoading(false));
  }

  function loadMine() {
    Promise.all([
      api('/reservations?scope=mine').then((d) => (d.items || []).map((x) => ({ ...x, invited: false }))).catch(() => []),
      api('/reservations?scope=invited').then((d) => (d.items || []).map((x) => ({ ...x, invited: true }))).catch(() => []),
    ]).then(([own, invited]) => setMyAll([...own, ...invited]));
  }

  function loadTemplates() {
    api('/templates')
      .then((d) => setTemplates(d.items || []))
      .catch(() => {});
  }

  async function bookTemplate(tpl, date) {
    setBusyTpl(tpl.id);
    try {
      const d = await api(`/templates/${tpl.id}/book`, { method: 'POST', body: date ? { date } : {} });
      setTplSuggest(null);
      toast(d.message, d.reservation && d.reservation.status === 'waitlist' ? 'warn' : 'success');
      reload();
    } catch (err) {
      if (err.code === 'CONFLICT' && err.extra && err.extra.suggestDate) {
        setTplSuggest({ tplId: tpl.id, date: err.extra.suggestDate });
        toast(err.message, 'warn');
      } else {
        toast(err.message, 'error');
      }
    } finally {
      setBusyTpl(0);
    }
  }

  async function removeTemplate(tpl) {
    if (!window.confirm(`删除例会「${tpl.title}」？`)) return;
    try {
      await api(`/templates/${tpl.id}`, { method: 'DELETE' });
      toast('已删除例会', 'success');
      loadTemplates();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  useEffect(() => {
    let alive = true;
    setFailed('');
    api(`/reservations/grid?date=${date}`)
      .then((d) => { if (alive) setGrid(d); })
      .catch((err) => { if (alive) setFailed(err.message); });
    return () => { alive = false; };
  }, [date]);

  // 从通知等外部链接直达：#/book?reservation=<id> 直接打开详情
  useEffect(() => {
    const openFromHash = () => {
      const m = location.hash.match(/reservation=(\d+)/);
      if (m) openDetail(Number(m[1]));
    };
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    return () => window.removeEventListener('hashchange', openFromHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function changeDate(next) {
    savedDate = next;
    setDate(next);
  }

  function reload() {
    api(`/reservations/grid?date=${date}`).then(setGrid).catch((err) => toast(err.message, 'error'));
    loadMine();
  }

  async function openDetail(id) {
    const local = findItem(grid, id);
    try {
      const d = await api(`/reservations/${id}`);
      setDetail(d.reservation);
    } catch (err) {
      if (local) setDetail(local);
      else toast(err.message, 'error');
    }
  }

  async function doCheckIn(item) {
    try {
      const d = await api(`/reservations/${item.id}/checkin`, { method: 'POST' });
      setDetail(d.reservation);
      toast('已签到，房间会保留给你们', 'success');
      reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function doRelease(item) {
    if (!window.confirm('释放这间会议室？释放后候补预订会自动转正。')) return;
    try {
      const d = await api(`/reservations/${item.id}/release`, { method: 'POST' });
      toast(d.message || '已释放房间', 'success');
      setDetail(null);
      reload();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function confirmCancel(reason) {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      const res = await api(`/reservations/${cancelTarget.id}/cancel`, { method: 'POST', body: { reason: reason || '' } });
      toast(res.message || '已取消预订', 'success');
      setCancelTarget(null);
      reload();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  function clickTrack(e, room) {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(0.9999, Math.max(0, (e.clientX - rect.left) / rect.width));
    const winStart = timeToMin(grid.rules.workStart);
    const winEnd = timeToMin(grid.rules.workEnd);
    let minute = winStart + ratio * (winEnd - winStart);
    minute = Math.floor(minute / grid.rules.slotMinutes) * grid.rules.slotMinutes;
    const openS = timeToMin(room.openStart);
    const openE = timeToMin(room.openEnd);
    if (minute < openS || minute >= openE) {
      toast('该时段不在会议室开放时间内', 'warn');
      return;
    }
    if (minute < nowMinutes() && date === todayStr()) {
      toast('该时段已过去，请选择之后的时间', 'warn');
      return;
    }
    setBooking({ date, roomId: room.id, startTime: minsToTime(minute) });
  }

  if (failed) {
    return (
      <div className="empty">
        <strong>加载失败</strong>
        <span>{failed}</span>
        <button className="btn btn-sm btn-primary" type="button" onClick={reload}>重试</button>
      </div>
    );
  }
  if (!grid) return <div className="empty">正在加载…</div>;

  const rules = grid.rules;
  const winStart = timeToMin(rules.workStart);
  const winEnd = timeToMin(rules.workEnd);
  const span = winEnd - winStart;
  const slot = rules.slotMinutes;
  const pct = (min) => ((min - winStart) / span) * 100;

  const hours = [];
  for (let m = Math.ceil(winStart / 60) * 60; m <= winEnd; m += 60) hours.push(m);
  const gridLines = [];
  for (let m = winStart + slot; m < winEnd; m += slot) gridLines.push(m);

  const nowTs = grid.now || Date.now();
  function statusKey(r) {
    if (r.status === 'cancelled') return 'cancelled';
    if (r.endAt < nowTs) return 'ended';
    return r.status;
  }
  const mineKwTrim = mineKw.trim().toLowerCase();
  const mine = myAll
    .filter((r) => mineStatus === 'all' || statusKey(r) === mineStatus)
    .filter((r) => !fromDate || r.date >= fromDate)
    .filter((r) => !toDate || r.date <= toDate)
    .filter((r) => !mineKwTrim || `${r.title}${r.roomName}${r.userName || ''}`.toLowerCase().includes(mineKwTrim))
    .sort((a, b) => a.startAt - b.startAt);

  const STATUS_TABS = [
    { id: 'all', label: '全部' },
    { id: 'confirmed', label: '已确认' },
    { id: 'waitlist', label: '候补' },
    { id: 'ended', label: '已结束' },
    { id: 'cancelled', label: '已取消' },
  ];

  function exportCsv() {
    if (!mine.length) { toast('当前筛选下没有可导出的预订', 'warn'); return; }
    const header = ['日期', '开始', '结束', '会议室', '位置', '主题', '预订人', '人数', '状态', '备注'];
    const statusLabel = (r) => ({ confirmed: '已确认', waitlist: '候补', cancelled: '已取消', ended: '已结束' }[statusKey(r)] || r.status);
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const rows = mine.map((r) => [
      r.date, r.startTime, r.endTime, r.roomName, r.roomLocation || '', r.title,
      r.userName || '', r.attendees || 0, statusLabel(r), r.note || '',
    ].map(esc).join(','));
    // 开头 ﻿ 为 UTF-8 BOM，保证 Excel 打开中文不乱码
    const csv = '\uFEFF' + header.join(',') + '\n' + rows.join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `我的预订-${todayStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast(`已导出 ${mine.length} 条预订`, 'success');
  }

  function roomStatus(room) {
    const conf = (room.reservations || []).filter((r) => r.status === 'confirmed');
    const cur = conf.find((r) => r.startAt <= grid.now && r.endAt > grid.now) || null;
    const nxt = conf.filter((r) => r.startAt > grid.now).sort((a, b) => a.startAt - b.startAt)[0] || null;
    return { cur, nxt, free: !cur };
  }
  const busyNow = grid.rooms.filter((r) => roomStatus(r).cur).length;
  const freeNow = grid.rooms.length - busyNow;
  const todayCount = grid.rooms.reduce((n, r) => n + (r.reservations || []).length, 0);

  // 找房：按设备、容纳人数、当前是否空闲过滤房间行
  const eqOptions = Array.from(new Set(grid.rooms.flatMap((r) => r.equipment || []))).slice(0, 6);
  const hasFilter = eqFilter.length > 0 || minCap > 0 || freeOnly;
  const shownRooms = grid.rooms.filter((room) => {
    if (eqFilter.some((eq) => !(room.equipment || []).includes(eq))) return false;
    if (minCap && (room.capacity || 0) < minCap) return false;
    if (freeOnly && roomStatus(room).cur) return false;
    return true;
  });
  function resetFilter() {
    setEqFilter([]);
    setMinCap(0);
    setFreeOnly(false);
  }

  const ruleText = `时间槽 ${slot} 分钟 · 单次最长 ${rules.maxDurationMinutes} 分钟 · 冲突策略：${rules.conflictStrategy === 'waitlist' ? '排队候补' : '拒绝'} · 时区 Asia/Shanghai`;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>会议室预订</h1>
          <p className="sub">{dateLabel(grid.date)} · 点击时间轴空白处快速预订</p>
        </div>
        <div className="head-actions">
          <div className="date-nav">
            <button className="icon-btn" type="button" title="前一天" onClick={() => changeDate(addDays(date, -1))}>‹</button>
            <input className="input" type="date" value={date} onChange={(e) => { if (e.target.value) changeDate(e.target.value); }} />
            <button className="icon-btn" type="button" title="后一天" onClick={() => changeDate(addDays(date, 1))}>›</button>
            <button className="btn btn-sm btn-ghost" type="button" onClick={() => changeDate(todayStr())}>今天</button>
          </div>
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => {
              const first = grid.rooms[0];
              setBooking({ date, roomId: first ? first.id : null });
            }}
          >
            + 新建预订
          </button>
        </div>
      </div>

      <div className="legend">
        <span><i className="dot confirmed" />已确认</span>
        <span><i className="dot waitlist" />候补</span>
        <span><i className="dot closed" />非开放时段</span>
        <span>{ruleText}</span>
      </div>

      <div className="occ-strip">
        <div className="occ-stat"><b>{grid.rooms.length}</b><span>会议室</span></div>
        <div className="occ-stat is-busy"><b>{busyNow}</b><span>进行中</span></div>
        <div className="occ-stat is-free"><b>{freeNow}</b><span>空闲</span></div>
        <div className="occ-stat"><b>{todayCount}</b><span>今日场次</span></div>
      </div>

      <div className="card board">
        <div className="board-head">
          <div>
            <div className="card-title">会议室占用情况</div>
            <div className="card-sub">深色块为本人预订，点击任意预订查看详情</div>
          </div>
          <div className="badge badge-gray">{grid.rooms.length} 间会议室</div>
        </div>
        <div className="board-filter">
          <span className="bf-label">找房</span>
          {eqOptions.map((eq) => (
            <button
              key={eq}
              type="button"
              className={`chip${eqFilter.includes(eq) ? ' is-on' : ''}`}
              onClick={() => setEqFilter((list) => (list.includes(eq) ? list.filter((x) => x !== eq) : [...list, eq]))}
            >
              {eq}
            </button>
          ))}
          <select className="input bf-select" value={minCap} onChange={(e) => setMinCap(Number(e.target.value))} aria-label="最少容纳人数">
            <option value={0}>容纳不限</option>
            <option value={6}>≥ 6 人</option>
            <option value={8}>≥ 8 人</option>
            <option value={12}>≥ 12 人</option>
            <option value={20}>≥ 20 人</option>
          </select>
          <button type="button" className={`chip${freeOnly ? ' is-on' : ''}`} onClick={() => setFreeOnly((v) => !v)}>
            只看当前空闲
          </button>
          {hasFilter ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={resetFilter}>清除</button>
          ) : null}
          <span className="bf-count">{shownRooms.length} / {grid.rooms.length} 间</span>
        </div>
        <div className="board-body">
          <div className="timeline">
            <div className="tl-head">
              {hours.map((m, i) => (
                <span key={m} className={`hour${i === 0 ? ' first' : ''}`} style={{ left: `${pct(m)}%` }}>{minsToTime(m)}</span>
              ))}
            </div>
            {grid.rooms.length === 0 ? (
              <div className="empty"><strong>暂无启用中的会议室</strong>请联系管理员在后台添加</div>
            ) : shownRooms.length === 0 ? (
              <div className="empty">
                <strong>没有符合条件的房间</strong>
                <span>放宽设备或人数条件再看看</span>
                <button className="btn btn-sm" type="button" onClick={resetFilter}>清除筛选</button>
              </div>
            ) : shownRooms.map((room) => {
              const openS = Math.max(timeToMin(room.openStart), winStart);
              const openE = Math.min(timeToMin(room.openEnd), winEnd);
              const st = roomStatus(room);
              const statusBadge = st.cur
                ? <span className="badge badge-teal">进行中</span>
                : st.nxt
                  ? <span className="badge badge-amber">下一场 {st.nxt.startTime}</span>
                  : <span className="badge badge-gray">空闲</span>;
              return (
                <div className="room-row" key={room.id}>
                  <div className="room-meta">
                    <div className="room-name">
                      {room.name}
                      {room.capacity ? <span className="tag">{room.capacity} 人</span> : null}
                    </div>
                    <div className="room-loc">{room.location || '未填写位置'} · {room.openStart}–{room.openEnd}</div>
                    <div className="room-eq">{(room.equipment || []).join(' · ') || '暂无设备信息'}</div>
                    <div className="room-status">{statusBadge}</div>
                  </div>
                  <div className="track" onClick={(e) => clickTrack(e, room)}>
                    {gridLines.map((m) => (
                      <div key={m} className={`grid-line${m % 60 === 0 ? ' hour' : ''}`} style={{ left: `${pct(m)}%` }} />
                    ))}
                    {openS > winStart ? <div className="outside" style={{ left: 0, width: `${pct(openS)}%` }} /> : null}
                    {openE < winEnd ? <div className="outside" style={{ left: `${pct(openE)}%`, right: 0 }} /> : null}
                    {(room.reservations || []).map((r) => {
                      const s = Math.max(minsOfTs(r.startAt), winStart);
                      const e = Math.min(minsOfTs(r.endAt), winEnd);
                      if (e <= s) return null;
                      const own = me && r.userId === me.id;
                      const cls = r.status === 'waitlist' ? 'waitlist' : `confirmed${own ? ' own' : ''}`;
                      const widthPct = Math.max(1.5, ((e - s) / span) * 100);
                      const compact = widthPct < 7;
                      const mid = !compact && widthPct < 13;
                      const waitSuffix = r.status === 'waitlist' ? ' · 候补' : '';
                      return (
                        <div
                          key={r.id}
                          className={`block ${cls}${compact ? ' is-compact' : ''}`}
                          style={{ left: `${pct(s)}%`, width: `${widthPct}%` }}
                          title={`${r.title} · ${r.userName} · ${r.startTime}–${r.endTime}${r.status === 'waitlist' ? ` · 候补第 ${r.queuePosition} 位` : ''}`}
                          role="button"
                          tabIndex={0}
                          aria-label={`${r.title}，${r.userName}，${r.startTime} 至 ${r.endTime}`}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            openDetail(r.id);
                          }}
                          onKeyDown={(ev) => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault();
                              ev.stopPropagation();
                              openDetail(r.id);
                            }
                          }}
                        >
                          {compact ? (
                            <span className="b-sub">{r.startTime}</span>
                          ) : (
                            <>
                              <span className="b-title">{r.title}</span>
                              <span className={`b-sub${mid ? ' is-mid' : ''}`}>
                                {r.startTime}–{r.endTime}{mid ? '' : ` · ${r.userName}${waitSuffix}`}
                              </span>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="board-foot">
          <span>仅显示 {grid.date} 的预订 · 空白时段点击即可预订</span>
          <span>{grid.rooms.length} 间会议室 · 共 {grid.rooms.reduce((n, r) => n + (r.reservations || []).length, 0)} 场预订</span>
        </div>
      </div>

      {templates.length ? (
      <div className="card mine-card">
        <div className="card-head">
          <div>
            <div className="card-title">常用例会</div>
            <div className="card-sub">点一下就能把下一次订好，不用重选房间和时间</div>
          </div>
          <span className="badge badge-gray">{templates.length} 个</span>
        </div>
        <div className="mine-list">
          {templates.length ? templates.map((tpl) => (
            <div className="mine-item" key={tpl.id}>
              <div className="mine-time">每{tpl.weekdayText}<br />{tpl.startTime}–{tpl.endTime}</div>
              <div className="mine-main">
                <div className="mine-title">{tpl.title}</div>
                <div className="mine-sub">
                  {tpl.roomName}{tpl.roomLocation ? ` · ${tpl.roomLocation}` : ''}{tpl.attendees ? ` · ${tpl.attendees} 人` : ''}
                </div>
              </div>
              {tplSuggest && tplSuggest.tplId === tpl.id ? (
                <button
                  className="btn btn-sm"
                  type="button"
                  disabled={busyTpl === tpl.id}
                  onClick={() => bookTemplate(tpl, tplSuggest.date)}
                >
                  改订 {tplSuggest.date.slice(5)}
                </button>
              ) : (
                <button
                  className="btn btn-sm btn-primary"
                  type="button"
                  disabled={busyTpl === tpl.id}
                  onClick={() => bookTemplate(tpl)}
                >
                  {busyTpl === tpl.id ? '预订中…' : '订下一次'}
                </button>
              )}
              <div className="row-actions">
                <button className="btn btn-sm btn-ghost" type="button" onClick={() => removeTemplate(tpl)}>删除</button>
              </div>
            </div>
          )) : (
            <div className="empty">
              <strong>还没有常用例会</strong>
              打开预订详情点「存为例会」，每周固定的会就能一键复订
            </div>
          )}
        </div>
      </div>
      ) : null}

      <div className="card mine-card">
        <div className="card-head">
          <div>
            <div className="card-title">我的预订</div>
            <div className="card-sub">按状态、日期范围和关键词筛选，可导出 CSV</div>
          </div>
          <div className="head-actions">
            <button className="btn btn-sm btn-ghost" type="button" onClick={openCalendar}>订阅日历</button>
            <span className="badge badge-gray">{mine.length} 条</span>
          </div>
        </div>
        <div className="filter-bar" style={{ margin: '0 0 12px', flexWrap: 'wrap', gap: '10px' }}>
          <div className="chip-row" style={{ flexBasis: '100%' }}>
            {STATUS_TABS.map((t) => (
              <button key={t.id} type="button" className={`chip${mineStatus === t.id ? ' is-on' : ''}`} onClick={() => setMineStatus(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="field grow" style={{ minWidth: 150 }}>
            <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} aria-label="开始日期" />
          </div>
          <div className="field grow" style={{ minWidth: 150 }}>
            <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} aria-label="结束日期" />
          </div>
          <div className="field grow">
            <input className="input" placeholder="搜索主题 / 会议室 / 预订人" value={mineKw} onChange={(e) => setMineKw(e.target.value)} />
          </div>
          <button className="btn btn-sm btn-ghost" type="button" onClick={exportCsv}>导出 CSV</button>
        </div>
        <div className="mine-list">
          {mine.length ? mine.map((r) => {
            const sk = statusKey(r);
            const badge = sk === 'waitlist'
              ? <span className="badge badge-amber">候补第 {r.queuePosition} 位</span>
              : sk === 'cancelled'
                ? <span className="badge badge-gray">已取消</span>
                : sk === 'ended'
                  ? <span className="badge badge-gray">已结束</span>
                  : <span className="badge badge-teal">已确认</span>;
            return (
              <div className="mine-item" key={r.id}>
                <div className="mine-time">
                  {r.date === todayStr() ? '今天' : r.date.slice(5)}<br />{r.startTime}–{r.endTime}
                </div>
                <div className="mine-main">
                  <div className="mine-title">
                    {r.invited ? <span className="badge badge-blue" style={{ marginRight: 6 }}>受邀</span> : null}
                    {r.title}
                  </div>
                  <div className="mine-sub">
                    {r.roomName} · {r.roomLocation || ''}{r.attendees ? ` · ${r.attendees} 人` : ''}
                    {r.invited ? ` · 预订人 ${r.userName}` : ''}
                  </div>
                </div>
                {badge}
                {sk !== 'cancelled' && !r.invited ? (
                  <div className="row-actions">
                    <button className="btn btn-sm" type="button" onClick={() => setBooking({ date: r.date, roomId: r.roomId, reservation: r })}>修改</button>
                    <button className="btn btn-sm btn-danger" type="button" onClick={() => setCancelTarget(r)}>取消</button>
                  </div>
                ) : null}
              </div>
            );
          }) : (
            <div className="empty"><strong>没有符合条件的预订</strong>调整筛选条件，或点击上方时间轴空白处快速预订</div>
          )}
        </div>
      </div>

      {calOpen ? (
        <CalendarFeedModal info={calInfo} loading={calLoading} onClose={() => setCalOpen(false)} />
      ) : null}

      {booking ? (
        <BookingModal
          data={grid}
          opts={booking}
          onClose={() => setBooking(null)}
          onDone={(nextDate) => {
            setBooking(null);
            if (nextDate !== date) changeDate(nextDate);
            else reload();
          }}
        />
      ) : null}

      {detail ? (
        <DetailModal
          item={detail}
          me={me}
          features={(grid && grid.rules && grid.rules.features) || {}}
          onClose={() => setDetail(null)}
          onEdit={(item) => {
            setDetail(null);
            setBooking({ date: item.date, roomId: item.roomId, reservation: item });
          }}
          onCancel={(item) => {
            setDetail(null);
            setCancelTarget(item);
          }}
          onTask={(item) => {
            setDetail(null);
            setTaskSource(item);
          }}
          onTemplate={(item) => {
            setDetail(null);
            setTplSource(item);
          }}
          onCheckIn={doCheckIn}
          onRelease={doRelease}
        />
      ) : null}

      {taskSource ? (
        <TaskModal item={taskSource} onClose={() => setTaskSource(null)} onDone={() => setTaskSource(null)} />
      ) : null}

      {tplSource ? (
        <TemplateModal
          item={tplSource}
          onClose={() => setTplSource(null)}
          onDone={() => { setTplSource(null); loadTemplates(); }}
        />
      ) : null}

      {cancelTarget ? (
        <CancelModal
          item={cancelTarget}
          busy={busy}
          onClose={() => setCancelTarget(null)}
          onConfirm={confirmCancel}
        />
      ) : null}
    </>
  );
}

let reactRoot = null;

export function mount(el) {
  if (reactRoot) return;
  reactRoot = createRoot(el);
  reactRoot.render(<BookingPage />);
}

export function unmount() {
  if (!reactRoot) return;
  reactRoot.unmount();
  reactRoot = null;
}
