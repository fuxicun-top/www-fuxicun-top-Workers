// Preview host guard: yl.fuxicun.top shares the production database for
// review only. Keep it out of search indexes; production hosts unchanged.
//
// Homepage latest articles: server-render the newest 6 published articles
// into the static #latest-articles block so the initial HTML always matches
// the article data (crawlers / no-JS). The static cards in index.html remain
// as a fallback if the database is unavailable. Nothing else on the page
// (including the search-engine verification meta tags) is touched.

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeCover(url) {
  const value = String(url || '').trim();
  if (/^https?:\/\//i.test(value) || value.startsWith('/')) return value;
  return '/cdn/images/banners/og-cover.jpg';
}

function renderLatestCards(articles) {
  return articles.map((a) => {
    const href = a.slug
      ? '/articles/' + encodeURIComponent(a.slug)
      : '/article-detail.html?id=' + encodeURIComponent(a.id);
    const title = escapeHtml(a.title || '');
    const cover = escapeHtml(safeCover(a.cover_image));
    const category = escapeHtml(a.category_name || '福溪村');
    const excerpt = escapeHtml(String(a.excerpt || '').slice(0, 120));
    const author = escapeHtml(a.author_name && a.author_name !== '管理员' ? a.author_name : '福溪村');
    const date = escapeHtml(String(a.published_at || a.created_at || '').slice(0, 10));
    return '<article class="article-card">' +
      '<a href="' + href + '"><img class="article-card__image" src="' + cover + '" alt="' + title + '" loading="lazy" decoding="async"></a>' +
      '<div class="article-card__body">' +
        '<span class="article-card__category">' + category + '</span>' +
        '<h3 class="article-card__title"><a href="' + href + '">' + title + '</a></h3>' +
        '<p class="article-card__excerpt">' + excerpt + '</p>' +
        '<div class="article-card__meta">' +
          '<span class="article-card__author">' +
            '<img class="article-card__avatar" src="/images/default/avatar.svg" alt="">' +
            '<span>' + author + '</span>' +
          '</span>' +
          '<span>' + date + '</span>' +
        '</div>' +
      '</div>' +
    '</article>';
  }).join('\n        ');
}

async function injectLatestArticles(context, response) {
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || !contentType.includes('text/html') || !context.env.FUXICUN_DB) {
    return response;
  }
  let articles = [];
  try {
    const result = await context.env.FUXICUN_DB.prepare(
      "SELECT a.id, a.title, a.slug, a.excerpt, a.cover_image, a.published_at, a.created_at, " +
      "COALESCE(u.display_name, u.username) AS author_name, c.name AS category_name " +
      "FROM articles a LEFT JOIN users u ON a.author_id = u.id " +
      "LEFT JOIN categories c ON a.category_id = c.id " +
      "WHERE a.status = 'published' " +
      "ORDER BY COALESCE(a.published_at, a.created_at) DESC, a.id DESC LIMIT 6"
    ).all();
    articles = (result && result.results) || [];
  } catch (e) {
    return response;
  }
  if (!articles.length) return response;
  const cards = renderLatestCards(articles);
  return new HTMLRewriter()
    .on('#latest-articles', {
      element(el) {
        el.setInnerContent(cards, { html: true });
      }
    })
    .transform(response);
}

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
  let response = await context.next();
  if (url.pathname === '/' || url.pathname === '/index.html') {
    response = await injectLatestArticles(context, response);
  }
  if (!isPreview) return response;
  const headers = new Headers(response.headers);
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}
