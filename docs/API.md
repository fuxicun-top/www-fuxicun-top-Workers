# 福溪村官网 API 管理员开发者文档（v1，仓库内完整版）

官网一整套全栈 API，供飞牛面板、运营面板与 AI 智能体接入管理官网。网页版分两套：普通用户文档 `/api-docs.html`（无后台入口、无飞牛直发节）；管理员文档 `/admin/api-docs.html`（仅管理员登录可见，含后台密钥管理与飞牛面板直发联调设计）。OpenAPI 描述：`GET /api/v1/openapi.json`。

## 1. 基础约定

- 正式地址：`https://www.fuxicun.top/api/v1`
- 预览地址：`https://yl.fuxicun.top/api/v1`（与正式站共用 D1/KV/R2，**预览禁止真发布与真 IndexNow**，只允许草稿与 dry-run 联调；测试数据用完清理）
- 请求：JSON 用 `Content-Type: application/json`；上传用 `multipart/form-data`，文件字段名 `file`
- 响应统一：`{ "success": true, "data": ..., "message": "操作成功" }`；列表 `data: { list, total, page, pageSize, totalPages }`
- 错误码：400 参数错误、401 Key 缺失/无效/已吊销、403 无权限（含越角色、预览真发布拦截）、404 不存在、409 slug/幂等/唯一键冲突、429 限流、500 服务端错误
- 现有页面登录与旧 `/api/*` 接口不变；新接入一律用 `/api/v1/*` + API Key

## 2. API Key（每用户、一面板一 Key）

- 每个登录用户在个人中心「API 密钥」页自助新建：起名、勾权限；管理员在后台「API 密钥管理」看全站 Key 并可为用户开通、吊销、轮换、删除。
- Key **永久有效，默认不过期**（可选用 `expires_at` 设过期），不走人机验证，与网页登录 24 小时 JWT 完全分开，机器可长期调用。
- 明文**加密存储，可多次查看**：个人中心点「查看明文」并重新验证登录密码即可再次查看并复制，查看记审计日志。忘记不用重建。
- 泄露处理：吊销或轮换后旧 Key **立即失效**；轮换生成新明文，调用方换新配置即可。
- 一面板一 Key：每个面板/智能体独立建 Key、独立权限、独立审计，互不影响；每账号最多 20 个有效 Key。
- 权限分级：普通用户不能越角色开通权限；**发布/后台权限仅管理员可开通**；新建默认最小权限（只读文章+分类），按需勾选。
- 明文仅本人可查看，管理员也不能看他人明文（只能吊销/轮换，轮换后新明文由本人查看）。
- 调用方式（二选一）：请求头 `X-API-Key: fxk_...` 或 `Authorization: Bearer fxk_...`。Key 只放服务端（面板后端/环境变量），不要放前端 JS、不要进 git、不要发聊天。
- 限流：每 Key 每小时 1200 次。

### 权限范围（scopes）

| scope | 说明 | 可开通角色 | 开通人 |
|---|---|---|---|
| articles:read | 读取文章 | user/editor/admin | 本人 |
| articles:write | 创建/编辑文章（普通用户仅自己） | user/editor/admin | 本人 |
| articles:publish | 发布/下线文章 | editor/admin | 仅管理员 |
| articles:delete | 删除文章（普通用户仅自己） | user/editor/admin | 本人 |
| categories:read | 读取分类 | user/editor/admin | 本人 |
| categories:write | 管理分类 | editor/admin | 仅管理员 |
| media:read | 读取媒体 | user/editor/admin | 本人 |
| media:upload | 上传媒体到 R2 | user/editor/admin | 本人 |
| media:delete | 删除媒体 | editor/admin | 仅管理员 |
| comments:read | 读取评论 | user/editor/admin | 本人 |
| comments:write | 发表评论 | user/editor/admin | 本人 |
| comments:moderate | 审核管理评论 | editor/admin | 仅管理员 |
| users:read / users:write | 读取/管理用户 | admin | 仅管理员 |
| settings:read | 读取站点设置（敏感项不返回） | editor/admin | 仅管理员 |
| settings:write | 修改站点设置（敏感项拒绝） | admin | 仅管理员 |
| site:read | 读取站点结构 | user/editor/admin | 本人 |
| site:write | 管理站点结构（导航/页面/首页等仍限管理员角色） | editor/admin | 仅管理员 |
| admin:read | 读取统计与操作日志 | editor/admin | 仅管理员 |

### Key 管理接口

页面登录（JWT）或机器自助（API Key + 登录密码）均可管理自己的 Key：

| 方法与路径 | 说明 |
|---|---|
| GET /api/user/api-keys | 我的 Key 列表（掩码） |
| POST /api/user/api-keys | 新建 {name, scopes[], expires_at?}，返回明文 |
| GET /api/user/api-keys/scopes | 权限目录（含可勾选状态） |
| POST /api/user/api-keys/:id/view | 查看明文 {password}，记审计 |
| PUT /api/user/api-keys/:id | 改名/改权限 {name, scopes} |
| POST /api/user/api-keys/:id/rotate | 轮换 {password}，旧 Key 立即失效 |
| POST /api/user/api-keys/:id/revoke | 吊销 {password}，立即失效 |
| DELETE /api/user/api-keys/:id | 删除 {password}，审计保留 |
| GET /api/admin/api-keys | 全站 Key 列表（管理员，可按 user_id/status/keyword 筛选） |
| POST /api/admin/api-keys | 管理员开通 {user_id?, name, scopes}；给他人建不返回明文 |
| PUT/POST/DELETE /api/admin/api-keys/:id[/rotate\|/revoke] | 管理员编辑/轮换/吊销/删除（带管理员 password） |
| GET /api/admin/api-keys/audit | Key 审计日志 |

## 3. 文章接口

| 方法与路径 | 权限 | 说明 |
|---|---|---|
| GET /api/v1/articles?status&page&pageSize&category&keyword | articles:read（已发布可公开读） | 列表；非已发布普通用户仅看自己 |
| GET /api/v1/articles/:idOrSlug | articles:read | 详情 |
| POST /api/v1/articles | articles:write（发布另需 publish） | 创建，支持指定 slug/幂等/dry-run |
| POST /api/v1/articles/validate | articles:write | dry-run 校验报告，不落库 |
| PUT /api/v1/articles/:idOrSlug | articles:write | 更新 |
| DELETE /api/v1/articles/:idOrSlug | articles:delete | 删除（可 dry-run） |
| POST /api/v1/articles/:idOrSlug/publish | articles:publish | 发布，默认带 IndexNow，返回实查清单 |
| POST /api/v1/articles/:idOrSlug/unpublish | articles:publish | 下线为草稿 |
| POST /api/v1/articles/:idOrSlug/status | write/publish | 变更状态 {status} |
| POST /api/v1/articles/:idOrSlug/indexnow | articles:publish | IndexNow 推送该文 |
| POST /api/v1/indexnow | articles:publish | 批量推送 {urls[]} |

创建入参：

```json
{
  "title": "富川福溪村百柱庙：120根木柱的看点",
  "slug": "fuchuan-fuxicun-baizhumiao",
  "content": "正文（Markdown/HTML 混排，服务端清理危险标签）",
  "excerpt": "摘要",
  "cover_image": "https://assets.fuxicun.top/images/articles/xxx-cover.jpg",
  "category_slug": "architecture",
  "status": "draft",
  "is_top": false,
  "comment_policy": "open",
  "dry_run": false,
  "indexnow": true,
  "source_draft_id": 13
}
```

规则：

- **指定 slug**：小写字母/数字/连字符，≤80 字，非纯数字、非保留词；不传则按标题生成（机器发布建议必传英文 slug）。
- **分类**：`category_slug` 或 `category_id` 二选一，传错直接 400，不静默无分类。
- **幂等查重 409**：请求头 `Idempotency-Key: fx-draft-<草稿id>-<内容哈希>`。同幂等键同内容返回已有文章 `idempotent:true` 不重复建；同幂等键不同内容 409。同 slug 同内容幂等返回；同 slug 不同内容 409 并返回占用文章信息。
- **dry-run**：`dry_run:true` 或 `?dry_run=1` 只校验不落库，返回 errors/warnings/规范化字段/外链图清单/slug 冲突。
- **发布编排**：`status:"published"` 或 publish 接口在正式站发布后按 `indexnow` 推送 IndexNow，响应含 `verify` 实查清单（文章页、详情接口、sitemap、首页最新、图片 200；边缘缓存最长约 60 秒，sitemap/首页容忍延迟复查）。
- **预览防污染**：yl 域名请求 published 返回 403 `preview_publish_blocked`，IndexNow 只返回 would_push 不真推送。

机器发布别名（飞牛面板）：`POST /api/v1/publish/validate`、`POST /api/v1/publish/articles`、`POST /api/v1/publish/upload`、`GET /api/v1/publish/articles/:slug`、`POST /api/v1/publish/articles/:slug/unpublish`。

## 4. 分类 / 媒体 / 评论

| 方法与路径 | 权限 | 说明 |
|---|---|---|
| GET /api/v1/categories | categories:read | 分类列表含文章数 |
| POST/PUT/DELETE /api/v1/categories[/:id] | categories:write | 增删改；有文章的分类删除返回 409 |
| GET /api/v1/media?type&page | media:read | 媒体列表（普通用户仅自己上传） |
| POST /api/v1/media/upload | media:upload | multipart file + 可选 filename_hint（如 `<slug>-cover`）、dry_run；图片 JPG/PNG/WebP/GIF ≤5MB，视频 MP4/WebM ≤100MB，校验文件头，返回官网 R2 地址 |
| DELETE /api/v1/media/:id | media:delete | 删除媒体及 R2 文件 |
| GET /api/v1/comments?status&article_id | comments:read | 评论列表（无审核权限仅自己） |
| GET/POST /api/v1/articles/:idOrSlug/comments | comments:read/write | 文章评论列表/发表 |
| PUT/DELETE /api/v1/comments/:id | comments:moderate | 审核状态/编辑/删除 |

## 5. 用户 / 设置 / 站点结构 / 统计日志

| 方法与路径 | 权限 | 说明 |
|---|---|---|
| GET /api/v1/users、GET /api/v1/users/:id | users:read | 用户列表/详情（不返回密码哈希） |
| POST/PUT/DELETE /api/v1/users[/:id] | users:write | 增删改/重置密码；不能删/降级自己与最后一个管理员；有文章删除需 force:true |
| GET /api/v1/settings、GET /api/v1/settings/:key | settings:read | 设置列表/单项；含 secret/token/password 等敏感项不返回 |
| PUT /api/v1/settings/:key、PUT /api/v1/settings | settings:write | 修改设置 {value} 或 {settings:{k:v}}；敏感项拒绝 |
| DELETE /api/v1/settings/:key | settings:write | 删除设置项 |
| GET/POST/PUT/DELETE /api/v1/banners[/:id] | site:read/write | 轮播图 |
| GET/POST/PUT/DELETE /api/v1/nav[/:id] | site:read/write（写限管理员角色） | 导航 |
| GET/POST/PUT/DELETE /api/v1/pages[/:id] | site:read/write（写限管理员角色） | 自定义页面 |
| GET/POST/PUT/DELETE /api/v1/home-modules[/:id] | site:read/write（写限管理员角色） | 首页模块（受保护模块不可删） |
| GET/POST/PUT/DELETE /api/v1/page-articles[/:id] | site:read/write（写限管理员角色） | 页面文章编排 |
| GET/POST/PUT/DELETE /api/v1/page-sections[/:id] | site:read/write（写限管理员角色） | 页面板块 |
| GET/PUT /api/v1/gallery | site:read/write（写限管理员角色） | 画廊固定图 {pinned:[url]} |
| GET /api/v1/stats | admin:read | 文章/用户/评论/媒体/Key 统计 |
| GET /api/v1/logs | admin:read | 操作日志 |
| GET /api/v1/me | 任意 Key | 当前 Key 与账号、权限 |
| GET /api/v1/bootstrap | 公开 | 配置/分类/导航/轮播合并 |
| GET /api/v1/health | 公开 | 健康检查 |

写接口普遍支持 dry-run（`dry_run:true` 或 `?dry_run=1`，上传用表单字段 `dry_run=1`）：只校验并返回 would_create/would_update/would_delete，不落库。

**不开放**：数据库清空/导入/重装、邮件密钥配置、安装向导等高危能力不进 API，仍走后台/控制台人工处理。

## 6. 飞牛面板直发联调设计

1. 管理员在官网后台为发布账号开通专用 Key（名称「飞牛面板」），权限只勾 `articles:read/write/publish/delete`、`categories:read`、`media:upload/read`；明文只存飞牛服务端（环境变量/600 权限文件），不进面板前端。
2. 面板审核确认后，飞牛服务端编排：锁定草稿防连点 → 图片盘点，外链/本地图经 `POST /api/v1/media/upload`（filename_hint=`<slug>-cover`/`<slug>-1`）转存官网 R2 并替换正文地址，转存失败中止 → `POST /api/v1/publish/validate` dry-run 校验 → `POST /api/v1/publish/articles` 带 `Idempotency-Key: fx-draft-<id>-<内容哈希>`、`status:"published"`、`indexnow:true` 建文发布。
3. 发布后按响应 `verify` 清单实查：文章页 200、详情状态 published、sitemap 含 URL、首页最新出现、图片逐个 200；实查通过才回写面板 published + 官网链接。实查失败标「已提交待实查」自动复查，不重复发布（幂等键+slug 查重兜底，409 时人工核对）。
4. 撤回用 `POST /api/v1/articles/:slug/unpublish`；改错别字用 PUT 更新后 IndexNow 推送。
5. 预览联调：面板先指向 yl 地址只跑 validate/draft/dry-run，确认无误；正式发布切 www 地址。yl 与正式共用数据库，测试草稿/测试 Key 用完删除/吊销。
6. 保留旧「派主号发布」为兜底开关，直连跑稳 3–5 篇后停用旧通道。

## 7. 示例

```bash
# 校验（dry-run）
curl -X POST https://yl.fuxicun.top/api/v1/publish/validate \
  -H "X-API-Key: <你的Key>" -H "Content-Type: application/json" \
  -d '{"title":"测试草稿","slug":"test-draft-example","content":"正文","category_slug":"travel-guide","status":"draft"}'

# 建草稿（幂等）
curl -X POST https://yl.fuxicun.top/api/v1/articles \
  -H "X-API-Key: <你的Key>" -H "Idempotency-Key: fx-draft-13-abc123" \
  -H "Content-Type: application/json" \
  -d '{"title":"测试草稿","slug":"test-draft-example","content":"正文","category_slug":"travel-guide","status":"draft"}'

# 传图
curl -X POST https://www.fuxicun.top/api/v1/media/upload \
  -H "X-API-Key: <你的Key>" -F file=@cover.jpg -F filename_hint=test-draft-example-cover

# 正式发布（仅正式站；预览会被拦截）
curl -X POST https://www.fuxicun.top/api/v1/articles/test-draft-example/publish \
  -H "X-API-Key: <你的Key>" -H "Content-Type: application/json" -d '{"indexnow":true}'
```

## 8. 安全说明

- Key 哈希校验 + 明文 AES-GCM 加密存储；加密密钥优先 Worker Secret `API_KEY_ENCRYPTION_SECRET`，未设时由 `JWT_SECRET` 派生。轮换加密密钥后旧明文不可查看（调用不受影响），轮换 Key 即可生成新明文。建议上线时为正式与预览 Worker 设置同一个 `API_KEY_ENCRYPTION_SECRET`。
- 每次建/看/改/轮换/吊销/删 Key 与 API 写操作都记审计（后台可查）。
- 账号被禁用或降权后，Key 对应权限立即按最新角色判定，不等过期。
- 正文经服务端清理危险标签与脚本链接；上传校验类型、大小与文件头。
