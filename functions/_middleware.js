// Preview host guard: yl.fuxicun.top shares the production database for
// review only. Keep it out of search indexes; production hosts unchanged.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const isPreview = url.hostname === 'yl.fuxicun.top';
  if (isPreview && url.pathname === '/robots.txt') {
    return new Response('User-agent: *\nDisallow: /\n', {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    });
  }
  const response = await context.next();
  if (!isPreview) return response;
  const headers = new Headers(response.headers);
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
