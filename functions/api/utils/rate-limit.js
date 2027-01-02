// 限流工具（D1 版，2027-01-02 KV 降耗改造）
// 原 KV 版每次请求读+写 KV，免费额度写仅 1000 次/天，API Key 每请求计数必爆；
// 改 D1 表 rate_limits（免费写 10 万行/天），语义与原 KV 版一致：固定窗口计数。
let tableReady = false;
async function ensureTable(db) {
  if (tableReady) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL)').run();
  tableReady = true;
}
async function readRow(db, key) {
  await ensureTable(db);
  return db.prepare('SELECT window_start, count FROM rate_limits WHERE key = ?').bind(key).first();
}
async function bump(db, key, windowSeconds) {
  const now = Math.floor(Date.now() / 1000);
  await ensureTable(db);
  // 原子递增：窗口过期则重置为1，否则+1（单语句防并发丢计数）
  const row = await db.prepare(
    'INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ' +
    'ON CONFLICT(key) DO UPDATE SET ' +
    'window_start = CASE WHEN ? - window_start >= ? THEN ? ELSE window_start END, ' +
    'count = CASE WHEN ? - window_start >= ? THEN 1 ELSE count + 1 END ' +
    'RETURNING window_start, count'
  ).bind(key, now, now, windowSeconds, now, now, windowSeconds).first();
  // 偶发清理过期行防表膨胀（约1%写触发）
  if (Math.random() < 0.01) {
    db.prepare('DELETE FROM rate_limits WHERE ? - window_start >= 86400').bind(now).run().catch(() => {});
  }
  return row;
}

export async function checkRateLimit(db, key, maxRequests = 10, windowSeconds = 3600) {
  if (!db || !db.prepare) return { limited: false, remaining: maxRequests, retryAfter: 0 };
  try {
    const now = Math.floor(Date.now() / 1000);
    const cur = await readRow(db, key);
    if (cur && now - cur.window_start < windowSeconds && cur.count >= maxRequests) {
      return { limited: true, remaining: 0, retryAfter: windowSeconds - (now - cur.window_start) };
    }
    const row = await bump(db, key, windowSeconds);
    return { limited: false, remaining: Math.max(0, maxRequests - (row ? row.count : 1)), retryAfter: 0 };
  } catch (e) {
    console.error('限流检查异常:', e);
    return { limited: false, remaining: maxRequests, retryAfter: 0 };
  }
}

export async function getRateLimitCount(db, key, maxRequests = 10, windowSeconds = 3600) {
  if (!db || !db.prepare) return { limited: false, remaining: maxRequests, retryAfter: 0 };
  try {
    const now = Math.floor(Date.now() / 1000);
    const cur = await readRow(db, key);
    if (!cur || now - cur.window_start >= windowSeconds) {
      return { limited: false, remaining: maxRequests, retryAfter: 0 };
    }
    if (cur.count >= maxRequests) {
      return { limited: true, remaining: 0, retryAfter: windowSeconds - (now - cur.window_start) };
    }
    return { limited: false, remaining: maxRequests - cur.count, retryAfter: 0 };
  } catch (e) {
    return { limited: false, remaining: maxRequests, retryAfter: 0 };
  }
}

export async function incrementRateLimit(db, key, windowSeconds = 3600) {
  if (!db || !db.prepare) return;
  try { await bump(db, key, windowSeconds); } catch (e) { /* 忽略 */ }
}

export async function clearRateLimit(db, key) {
  if (!db || !db.prepare) return;
  try {
    await ensureTable(db);
    await db.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
  } catch (e) { /* 忽略 */ }
}
