import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { toast, Modal } from '../../lib/ui.jsx';
import { can, fetchMe, todayStr } from '../../lib/format.js';

const QUICK_EQUIP = ['投影', '视频会议', '白板', '电视', '音响', '电话会议', '无线投屏'];

function RoomModal({ room, defaults, onClose, onDone }) {
  const editing = Boolean(room);
  const value = room || {
    name: '', location: '', capacity: '', equipment: [],
    openStart: defaults.workStart, openEnd: defaults.workEnd, status: 'active', sortOrder: 0,
  };
  const [name, setName] = useState(value.name || '');
  const [location, setLocation] = useState(value.location || '');
  const [capacity, setCapacity] = useState(value.capacity || '');
  const [sortOrder, setSortOrder] = useState(value.sortOrder || 0);
  const [openStart, setOpenStart] = useState(value.openStart);
  const [openEnd, setOpenEnd] = useState(value.openEnd);
  const [equipment, setEquipment] = useState((value.equipment || []).join('，'));
  const [status, setStatus] = useState(value.status || 'active');
  const [err, setErr] = useState('');

  function addEquip(tag) {
    const tokens = equipment.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
    if (tokens.includes(tag)) return;
    setEquipment([...tokens, tag].join('，'));
  }

  async function submit(e) {
    e.preventDefault();
    setErr('');
    if (!name.trim()) {
      setErr('请填写会议室名称');
      return;
    }
    const body = {
      name: name.trim(),
      location: location.trim(),
      capacity: Number(capacity || 0),
      sortOrder: Number(sortOrder || 0),
      equipment,
      openStart,
      openEnd,
      status,
    };
    try {
      if (editing) await api(`/rooms/${room.id}`, { method: 'PUT', body });
      else await api('/rooms', { method: 'POST', body });
      toast(editing ? '已保存' : '已创建', 'success');
      onDone();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  return (
    <Modal onClose={onClose}>
      <div className="modal-head">
        <div className="modal-title">{editing ? '编辑会议室' : '新增会议室'}</div>
        <button className="modal-close" type="button" onClick={onClose}>×</button>
      </div>
      <form onSubmit={submit}>
        <div className="modal-body">
          <div className="form-grid cols-2">
            <div className="field">
              <label>名称 <span style={{ color: 'var(--danger)' }}>*</span></label>
              <input className="input" maxLength={40} placeholder="如：星辰会议室" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field">
              <label>位置</label>
              <input className="input" maxLength={60} placeholder="如：3F-301" value={location} onChange={(e) => setLocation(e.target.value)} />
            </div>
            <div className="field">
              <label>容纳人数</label>
              <input className="input" type="number" min={0} max={500} placeholder="如：12" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
            </div>
            <div className="field">
              <label>排序</label>
              <input className="input" type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
            </div>
            <div className="field">
              <label>开放开始</label>
              <input className="input" type="time" value={openStart} onChange={(e) => setOpenStart(e.target.value)} />
            </div>
            <div className="field">
              <label>开放结束</label>
              <input className="input" type="time" value={openEnd} onChange={(e) => setOpenEnd(e.target.value)} />
            </div>
          </div>
          <div className="form-grid" style={{ marginTop: 14 }}>
            <div className="field">
              <label>设备（逗号分隔，可点击下方快捷标签）</label>
              <input className="input" placeholder="投影，视频会议，白板" value={equipment} onChange={(e) => setEquipment(e.target.value)} />
              <div className="chip-row" style={{ marginTop: 8 }}>
                {QUICK_EQUIP.map((x) => (
                  <button key={x} type="button" className="chip" onClick={() => addEquip(x)}>+ {x}</button>
                ))}
              </div>
            </div>
            <div className="field">
              <label>状态</label>
              <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="active">启用（可预订）</option>
                <option value="disabled">停用（不展示）</option>
              </select>
            </div>
          </div>
          <div className="form-error" style={{ marginTop: 10 }}>{err}</div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="btn btn-primary">{editing ? '保存' : '创建'}</button>
        </div>
      </form>
    </Modal>
  );
}

let savedRooms = null;

function RoomsPage() {
  const [rooms, setRooms] = useState(savedRooms);
  const [me, setMe] = useState(null);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState(null); // {room} 或 {} 表示新增
  const [pendingDel, setPendingDel] = useState(null);
  const [board, setBoard] = useState(null);
  const [heat, setHeat] = useState(null);
  const [weekUtil, setWeekUtil] = useState({});

  async function load() {
    try {
      const data = await api('/rooms?includeDisabled=1');
      savedRooms = data.rooms;
      setRooms(data.rooms);
      setErr('');
    } catch (e) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    fetchMe().then(setMe);
    if (!savedRooms) load();
  }, []);

  // 抢房热力：近 8 周周几几点最抢手
  useEffect(() => {
    api('/reservations/heatclock?weeks=8')
      .then(setHeat)
      .catch(() => setHeat(null));
  }, []);

  // 本月谁订得最多，排行榜（按已确认场次）
  useEffect(() => {
    const t = todayStr();
    const [y, m] = t.split('-').map(Number);
    const pad = (n) => String(n).padStart(2, '0');
    const from = `${y}-${pad(m)}-01`;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const to = `${y}-${pad(m)}-${pad(last)}`;
    api(`/reservations/leaderboard?dateFrom=${from}&dateTo=${to}`)
      .then(setBoard)
      .catch(() => setBoard({ items: [], total: 0 }));
  }, []);

  // 每间房本周用了多少，直接挂在名称下面，管理员一眼看出冷热
  useEffect(() => {
    const t = todayStr();
    const dt = new Date(`${t}T12:00:00+08:00`);
    const dow = (dt.getUTCDay() + 6) % 7;
    const from = new Date(dt.getTime() - dow * 86400000).toISOString().slice(0, 10);
    const to = new Date(dt.getTime() + (6 - dow) * 86400000).toISOString().slice(0, 10);
    api(`/reservations/utilization?dateFrom=${from}&dateTo=${to}`)
      .then((d) => {
        const map = {};
        (d.rooms || []).forEach((r) => { map[r.roomId] = r; });
        setWeekUtil(map);
      })
      .catch(() => setWeekUtil({}));
  }, []);

  async function doDisable() {
    const room = pendingDel;
    try {
      const res = await api(`/rooms/${room.id}`, { method: 'DELETE' });
      toast(res.message || '已停用', 'success');
      setPendingDel(null);
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  async function doEnable(room) {
    try {
      await api(`/rooms/${room.id}`, { method: 'PUT', body: { status: 'active' } });
      toast('已重新启用', 'success');
      load();
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  if (err) return <div className="empty"><strong>加载失败</strong>{err}</div>;
  if (!rooms) return <div className="empty">正在加载…</div>;

  const active = rooms.filter((r) => r.status === 'active').length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>会议室管理</h1>
          <p className="sub">维护会议室名称、位置、设备、容纳人数与开放时段；停用为软删除，历史记录保留</p>
        </div>
        {can(me, 'room:create') ? (
          <button className="btn btn-primary" type="button" onClick={() => setEditing({})}>+ 新增会议室</button>
        ) : null}
      </div>

      <div className="card">
        <div className="card-head">
          <div className="card-title">全部会议室</div>
          <div className="badge badge-gray">启用 {active} · 停用 {rooms.length - active}</div>
        </div>
        <div className="table-wrap" role="region" aria-label="会议室列表" tabIndex={0}>
          <table className="data">
            <thead>
              <tr>
                <th>会议室</th>
                <th className="num" style={{ width: 84 }}>容纳</th>
                <th>设备</th>
                <th style={{ width: 120 }}>开放时段</th>
                <th style={{ width: 84 }}>状态</th>
                <th className="actions" style={{ width: 150 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {rooms.length ? rooms.map((room) => (
                <tr key={room.id}>
                  <td data-label="会议室">
                    <div className="cell-title">{room.name}</div>
                    <div className="cell-sub">{room.location || '未填写位置'}</div>
                    {weekUtil[room.id] ? (
                      <div className="cell-sub">
                        本周 {weekUtil[room.id].sessions} 场
                        {weekUtil[room.id].busyMinutes
                          ? ` · 占用 ${Math.round((weekUtil[room.id].busyMinutes / 60) * 10) / 10} 小时`
                          : ''}
                      </div>
                    ) : null}
                  </td>
                  <td className="num" data-label="容纳">{room.capacity ? `${room.capacity} 人` : '—'}</td>
                  <td data-label="设备">
                    <div className="chip-row">
                      {(room.equipment || []).length
                        ? room.equipment.map((e) => <span className="tag" key={e}>{e}</span>)
                        : '—'}
                    </div>
                  </td>
                  <td data-label="开放时段">{room.openStart}–{room.openEnd}</td>
                  <td data-label="状态">{room.status === 'active'
                    ? <span className="badge badge-green">启用</span>
                    : <span className="badge badge-gray">停用</span>}</td>
                  <td className="actions" data-label="">
                    <div className="row-actions">
                      <button className="btn btn-sm" type="button" onClick={() => setEditing({ room })}>编辑</button>
                      {room.status === 'active'
                        ? <button className="btn btn-sm btn-danger" type="button" onClick={() => setPendingDel(room)}>停用</button>
                        : <button className="btn btn-sm" type="button" onClick={() => doEnable(room)}>启用</button>}
                    </div>
                  </td>
                </tr>
              )) : (
                <tr><td colSpan={6} data-label=""><div className="empty"><strong>暂无会议室</strong>点击右上角新增</div></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">本月预订榜</div>
            <div className="card-sub">按已确认场次排行，看看哪几位用会议室最勤</div>
          </div>
          <span className="badge badge-gray">本月共 {board ? board.total : '…'} 场</span>
        </div>
        {board && board.items.length ? (
          <div className="lb-list">
            {board.items.map((it) => (
              <div className="lb-row" key={it.userId}>
                <span className={`lb-rank${it.rank <= 3 ? ' is-top' : ''}`}>{it.rank}</span>
                <div className="lb-main">
                  <div className="lb-name">
                    {it.name}
                    <span className="lb-mini">{it.sessions} 场 · {Math.round(it.minutes / 60 * 10) / 10} 小时</span>
                  </div>
                  <div className="lb-bar">
                    <span style={{ width: `${Math.max(4, (it.sessions / board.items[0].sessions) * 100)}%` }} />
                  </div>
                </div>
                {it.people > 0 ? <div className="lb-val">约 {it.people} 人</div> : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="empty"><strong>本月还没有已确认的预订</strong>订完会议室就会出现在这里</div>
        )}
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">抢房热力时钟</div>
            <div className="card-sub">近 8 周，周几几点最抢手，颜色越深越难抢</div>
          </div>
          <span className="badge badge-gray">{heat ? `共 ${heat.total} 场` : '…'}</span>
        </div>
        {heat ? (
          <div className="heatclock">
            <div className="hc-row hc-head">
              <span className="hc-week" />
              {Array.from({ length: 13 }, (_, i) => i + 8).map((h) => (
                <span key={h} className="hc-hour">{h % 2 === 0 ? `${h}:00` : ''}</span>
              ))}
            </div>
            {['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((w, wi) => (
              <div className="hc-row" key={w}>
                <span className="hc-week">{w}</span>
                {(heat.cells[wi] || []).map((count, i) => {
                  const pct = count ? Math.min(88, 14 + (count / heat.max) * 76) : 0;
                  return (
                    <i
                      key={i}
                      className={`hc-cell${count ? ' has' : ''}`}
                      title={`${w} ${i + 8}:00 · ${count} 场`}
                      style={count ? { background: `color-mix(in srgb, var(--primary) ${pct}%, var(--surface-2))` } : undefined}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        ) : (
          <div className="empty"><strong>还没有足够的数据</strong>多订几场会议就能看出规律</div>
        )}
      </div>

      {editing ? (
        <RoomModal
          room={editing.room || null}
          defaults={{ workStart: '08:00', workEnd: '20:00' }}
          onClose={() => setEditing(null)}
          onDone={() => { setEditing(null); load(); }}
        />
      ) : null}

      {pendingDel ? (
        <Modal onClose={() => setPendingDel(null)}>
          <div className="modal-head">
            <div className="modal-title">停用会议室</div>
            <button className="modal-close" type="button" onClick={() => setPendingDel(null)}>×</button>
          </div>
          <div className="modal-body">
            <p style={{ margin: 0 }}>
              确认停用「{pendingDel.name}」吗？停用为软删除：会议室不再出现在预订与展示页，历史预订与审计记录完整保留，可随时重新启用。
            </p>
          </div>
          <div className="modal-foot">
            <button className="btn" type="button" onClick={() => setPendingDel(null)}>取消</button>
            <button className="btn btn-danger" type="button" onClick={doDisable}>停用</button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

let reactRoot = null;

export function mount(el) {
  if (reactRoot) return;
  reactRoot = createRoot(el);
  reactRoot.render(<RoomsPage />);
}

export function unmount() {
  if (!reactRoot) return;
  reactRoot.unmount();
  reactRoot = null;
}
