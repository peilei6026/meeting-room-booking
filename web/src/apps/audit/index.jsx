import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { api, BASE } from '../../lib/api.js';
import { Modal } from '../../lib/ui.jsx';
import {
  can, fetchMe, defaultAuditFilters, prettyJson, MODULE_LABELS, ACTION_LABELS,
} from '../../lib/format.js';

const PAGE_SIZE = 20;

function AuditDetail({ row, onClose }) {
  return (
    <Modal onClose={onClose} wide>
      <div className="modal-head">
        <div className="modal-title">审计详情 #{row.id}</div>
        <button className="modal-close" type="button" onClick={onClose}>×</button>
      </div>
      <div className="modal-body">
        <dl className="detail-list" style={{ marginBottom: 16 }}>
          <dt>操作时间</dt><dd>{row.atText}</dd>
          <dt>操作人</dt><dd>{row.actorName}（{row.actorOpenId || '—'}）</dd>
          <dt>操作时角色</dt><dd>{row.actorRole || '—'}</dd>
          <dt>模块 / 动作</dt><dd>{MODULE_LABELS[row.module] || row.module} · {ACTION_LABELS[row.action] || row.action}</dd>
          <dt>对象</dt>
          <dd>
            {row.targetLabel || '—'}
            {row.targetType ? `（${row.targetType}${row.targetId ? ` #${row.targetId}` : ''}）` : ''}
          </dd>
          <dt>来源 / IP</dt><dd>{row.source} · {row.ip}</dd>
          <dt>结果</dt><dd>{row.result === 'success' ? '成功' : `失败：${row.error || ''}`}</dd>
        </dl>
        <div className="dev-title">变更前</div>
        <pre className="audit-detail">{prettyJson(row.before)}</pre>
        <div className="dev-title" style={{ marginTop: 12 }}>变更后</div>
        <pre className="audit-detail">{prettyJson(row.after)}</pre>
      </div>
      <div className="modal-foot">
        <button className="btn" type="button" onClick={onClose}>关闭</button>
      </div>
    </Modal>
  );
}

function AuditPage() {
  const [me, setMe] = useState(null);
  const [modules, setModules] = useState([]);
  const [filters, setFilters] = useState(defaultAuditFilters());
  const [draft, setDraft] = useState(defaultAuditFilters());
  const [state, setState] = useState({ page: 1, total: 0, items: [], loading: true });
  const [err, setErr] = useState('');
  const [detail, setDetail] = useState(null);

  async function load(nextFilters, page) {
    setState((s) => ({ ...s, loading: true }));
    try {
      if (!modules.length) {
        const meta = await api('/audit/meta');
        setModules(meta.modules || []);
      }
      const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      Object.entries(nextFilters).forEach(([k, v]) => { if (v) qs.set(k, v); });
      const data = await api(`/audit?${qs.toString()}`);
      setState({ page: data.page, total: data.total, items: data.items, loading: false });
      setErr('');
    } catch (e) {
      setErr(e.message);
      setState((s) => ({ ...s, loading: false }));
    }
  }

  useEffect(() => {
    fetchMe().then(setMe);
    load(filters, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function apply() {
    setFilters(draft);
    setState((s) => ({ ...s, page: 1 }));
    await load(draft, 1);
  }

  async function reset() {
    const f = defaultAuditFilters();
    setDraft(f);
    setFilters(f);
    await load(f, 1);
  }

  function exportCsv() {
    const qs = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => { if (v) qs.set(k, v); });
    window.open(`${BASE}/api/audit/export.csv?${qs.toString()}`, '_blank');
  }

  if (err && !state.items.length) {
    return <div className="empty"><strong>加载失败</strong>{err}</div>;
  }

  const pageCount = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
  const field = (key) => (e) => setDraft({ ...draft, [key]: e.target.value });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>审计日志</h1>
          <p className="sub">仅追加、不可修改；保留 12 个月，支持筛选与导出</p>
        </div>
        <div className="head-actions">
          {can(me, 'audit:export')
            ? <button className="btn" type="button" onClick={exportCsv}>导出 CSV</button>
            : null}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          <div className="filter-bar filter-audit">
            <div className="field">
              <label>开始日期</label>
              <input className="input" type="date" value={draft.from} onChange={field('from')} />
            </div>
            <div className="field">
              <label>结束日期</label>
              <input className="input" type="date" value={draft.to} onChange={field('to')} />
            </div>
            <div className="field grow">
              <label>操作人</label>
              <div className="input-wrap">
                <input className="input" placeholder="姓名或 open_id" value={draft.actor} onChange={field('actor')} />
                {draft.actor ? (
                  <button className="input-clear" type="button" aria-label="清除操作人" onClick={() => setDraft((v) => ({ ...v, actor: '' }))}>×</button>
                ) : null}
              </div>
            </div>
            <div className="field">
              <label>模块</label>
              <select className="input" value={draft.module} onChange={field('module')}>
                <option value="">全部模块</option>
                {modules.map((m) => <option key={m} value={m}>{MODULE_LABELS[m] || m}</option>)}
              </select>
            </div>
            <div className="field">
              <label>结果</label>
              <select className="input" value={draft.result} onChange={field('result')}>
                <option value="">全部</option>
                <option value="success">成功</option>
                <option value="fail">失败</option>
              </select>
            </div>
            <div className="field grow">
              <label>操作对象</label>
              <input className="input" placeholder="对象名称或 ID" value={draft.target} onChange={field('target')} />
            </div>
            <div className="field actions">
              <button className="btn btn-primary" type="button" onClick={apply}>查询</button>
              <button className="btn btn-ghost" type="button" onClick={reset}>重置</button>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="table-wrap" role="region" aria-label="审计记录" tabIndex={0}>
          <table className="data">
            <thead>
              <tr>
                <th style={{ width: 150 }}>时间</th>
                <th style={{ width: 150 }}>操作人</th>
                <th style={{ width: 150 }}>模块 / 动作</th>
                <th>操作对象</th>
                <th style={{ width: 96 }}>结果</th>
                <th style={{ width: 130 }}>来源 / IP</th>
                <th className="actions" style={{ width: 76 }}>详情</th>
              </tr>
            </thead>
            <tbody>
              {state.items.length ? state.items.map((row) => (
                <tr key={row.id}>
                  <td className="cell-sub" data-label="时间" style={{ whiteSpace: 'nowrap' }}>{row.atText}</td>
                  <td data-label="操作人">
                    <div className="cell-line">
                      <span className="cell-title" style={{ fontSize: 12.5 }}>{row.actorName || '—'}</span>
                      {row.actorRole ? <span className="cell-sub">· {row.actorRole}</span> : null}
                    </div>
                  </td>
                  <td data-label="模块/动作">
                    <div className="cell-line">
                      <span>{MODULE_LABELS[row.module] || row.module}</span>
                      <span className="cell-sub">· {ACTION_LABELS[row.action] || row.action}</span>
                    </div>
                  </td>
                  <td data-label="操作对象">
                    <div className="cell-line">
                      <span className="cell-title" style={{ fontSize: 12.5 }}>{row.targetLabel || '—'}</span>
                      {(row.targetType || row.targetId) ? (
                        <span className="cell-sub">{row.targetType || ''}{row.targetId ? ` #${row.targetId}` : ''}</span>
                      ) : null}
                    </div>
                  </td>
                  <td className="audit-result" data-label="结果">
                    {row.result === 'success'
                      ? <span className="badge badge-green">成功</span>
                      : (
                        <span className="cell-line">
                          <span className="badge badge-red">失败</span>
                          {row.error ? <span className="cell-sub">{row.error}</span> : null}
                        </span>
                      )}
                  </td>
                  <td className="cell-sub" data-label="来源">
                    <span className="cell-line">{row.source} · {row.ip}</span>
                  </td>
                  <td className="actions" data-label=""><button className="btn btn-sm" type="button" onClick={() => setDetail(row)}>详情</button></td>
                </tr>
              )) : (
                <tr><td colSpan={7} data-label="">
                  <div className="empty">
                    <strong>{state.loading ? '正在加载…' : '没有匹配的审计记录'}</strong>
                    {state.loading ? '' : (
                      <>
                        <span>调整筛选条件后重试</span>
                        <div className="empty-actions">
                          <button className="btn btn-sm" type="button" onClick={reset}>清除筛选</button>
                        </div>
                      </>
                    )}
                  </div>
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="pager">
          <span>共 {state.total} 条 · 第 {state.page} / {pageCount} 页</span>
          <button className="btn btn-sm" type="button" disabled={state.page <= 1} onClick={() => load(filters, state.page - 1)}>上一页</button>
          <button className="btn btn-sm" type="button" disabled={state.page >= pageCount} onClick={() => load(filters, state.page + 1)}>下一页</button>
        </div>
      </div>

      {detail ? <AuditDetail row={detail} onClose={() => setDetail(null)} /> : null}
    </>
  );
}

let reactRoot = null;

export function mount(el) {
  if (reactRoot) return;
  reactRoot = createRoot(el);
  reactRoot.render(<AuditPage />);
}

export function unmount() {
  if (!reactRoot) return;
  reactRoot.unmount();
  reactRoot = null;
}
