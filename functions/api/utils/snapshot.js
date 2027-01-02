// KV 快照已停用（2027-01-02 KV 降耗）：免费额度写/删各 1000 次/天，
// 快照 TTL 120-300s 持续流量下每键每天写数百次、每次内容写失效删 10 键，
// 是 KV 写/删额度主要消耗。边缘缓存（HTML/API s-maxage）+ D1 索引已覆盖加速，
// 快照层收益小、成本高，整体停用：读恒 miss、写/失效 no-op，调用方无感回退 D1。
export function snapshotPrefix(request) {
  try {
    return new URL(request.url).hostname === 'yl.fuxicun.top' ? 'yl:snapshot:' : 'snapshot:';
  } catch (e) { return 'snapshot:'; }
}
export async function snapshotGet(env, request, key) { return null; }
export function snapshotPut(env, request, key, data, ttlSeconds, waitUntil) {}
export async function snapshotInvalidate(env) { return 0; }
