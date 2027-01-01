// /llms.txt：面向 AI 智能体的站点说明 + 公开只读 API 入口（动态生成，含最新文章）
import { buildLlmsTxt } from './api/routes/public-v1.js';

export async function onRequest(context) {
  const origin = new URL(context.request.url).origin;
  const body = await buildLlmsTxt(context.env, origin);
  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=300, s-maxage=600, stale-while-revalidate=1200'
    }
  });
}
