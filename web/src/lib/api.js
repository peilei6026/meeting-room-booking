export const BASE = location.pathname.replace(/\/+$/, '');

async function apiOnce(path, opts) {
  const res = await fetch(`${BASE}/api${path}`, {
    method: opts.method || 'GET',
    credentials: 'same-origin',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `请求失败（${res.status}）`);
    err.code = data.code;
    err.status = res.status;
    err.extra = data.extra;
    throw err;
  }
  return data;
}

// 服务重载瞬间可能 502/503，幂等请求补一次
export async function api(path, options) {
  const opts = options || {};
  const method = opts.method || 'GET';
  let retried = false;
  for (;;) {
    try {
      return await apiOnce(path, opts);
    } catch (err) {
      const transient = !err.status || err.status >= 502;
      if (method === 'GET' && transient && !retried) {
        retried = true;
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
      throw err;
    }
  }
}
