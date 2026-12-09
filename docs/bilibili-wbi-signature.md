# B站 WBI 签名参考（复刻自 bili-tools）

> **遇到 412 / -352 / -403 / 签名校验失败时，先看本文档，再去查外部资料。**
>
> 复刻来源：[qwerprog/bili-tools](https://github.com/qwerprog/bili-tools) `src/api/wbi.rs`（2026-12-07 快照）。
> 该项目的接口知识来自对 B 站前端 chunk 的逆向，比二手博客可靠；但它是独立 CLI，**不涉及页面 DOM**，
> 与我们的用户脚本架构不重叠，因此只抄算法、不引依赖。

## 1. 本项目当前要不要用

**正常情况下不用。** 脚本运行在 B 站页面里，页面自己的登录态和签名逻辑都是现成的，
我们直接调用页面已在用的接口（`x/web-interface/view`、`x/player/wbi/v2` 等）即可。

**什么时候需要看本文档：**

| 症状 | 可能原因 | 本文档哪一节 |
|---|---|---|
| 接口返回 `412` | WBI 签名缺失或过期 | 第 2、4 节 |
| 接口返回 `-352` | 风控校验（多数是缺 buvid3 / 签名错） | 第 4、6 节 |
| 接口返回 `-403` / `-799` | 频率限制 | 第 6 节 |
| 想调用的新接口必须带 `w_rid` | 需要自己签名 | 第 2、3 节 |
| 签名算出来但服务端不认 | **编码规则踩坑**（最常见） | 第 3 节「三个坑」 |

## 2. 算法全貌（三步）

```
1. 取密钥  : GET /x/web-interface/nav → data.wbi_img.img_url / sub_url
             从 URL 里截出纯文件名（去掉目录、扩展名、query、hash）
2. 算 mixin: mixin_key = 把 (img_key + sub_key) 按固定打乱表取前 32 位
3. 签名    : 参数按 key 字典序排序（wts 也参与排序，不固定在末尾）
             → 拼 query → 末尾接 mixin_key → 整体作 MD5 得 w_rid
             → 附到 query 后面
```

## 3. TypeScript 复刻（可直接用）

```ts
/** 打乱表：固定 64 位下标，只取前 32 个（这张表靠试错撞不出来，必须照抄） */
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18,  2, 53,  8, 23, 32, 15, 50, 10, 31, 58,  3, 45, 35,
  27, 43,  5, 49, 33,  9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48,  7, 16, 24, 55, 40, 61, 26, 17,  0,  1, 60, 51, 30,  4,
  22, 25, 54, 21, 56, 59,  6, 63, 57, 62, 11, 36, 20, 34, 44, 52
]

function getMixinKey (orig: string): string {
  return MIXIN_KEY_ENC_TAB.slice(0, 32)
    .map(i => orig[i] ?? '')
    .join('')
}

/** WBI 专用 URL 编码：保留 A-Za-z0-9-_.~，丢弃 !'()*，其余按 UTF-8 字节大写百分号编码 */
function encodeComponent (s: string): string {
  let out = ''
  for (const ch of s) {
    if (/[A-Za-z0-9\-_.~]/.test(ch)) {
      out += ch
    } else if ("!'()*".includes(ch)) {
      continue
    } else {
      for (const b of new TextEncoder().encode(ch)) {
        out += '%' + b.toString(16).toUpperCase().padStart(2, '0')
      }
    }
  }
  return out
}

/** 从 https://i0.hdslb.com/bfs/wbi/7cd084....png?x=1#f 里取 7cd084.... */
function takeFilename (url: string): string | null {
  const clean = url.split('?')[0].split('#')[0]
  const file = clean.split('/').pop()
  if (!file) return null
  const name = file.split('.')[0]
  return name || null
}

/** 参数签名。调用方保证 params 不含 wts / w_rid（内部会剔除并补 wts） */
function encodeWbi (params: Record<string, string>, imgKey: string, subKey: string, ts: number): string {
  const mixinKey = getMixinKey(imgKey + subKey)
  const entries = Object.entries(params).filter(([k]) => k !== 'wts' && k !== 'w_rid')
  entries.push(['wts', String(ts)])
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  const query = entries.map(([k, v]) => `${encodeComponent(k)}=${encodeComponent(v)}`).join('&')
  const wRid = md5Hex(query + mixinKey)
  return `${query}&w_rid=${wRid}`
}
```

`md5Hex` 用浏览器自带的 `crypto.subtle` 不行（不支持 MD5），需要自带一份实现；
仓库里已有现成依赖的话直接用，不要再手写一遍。

## 4. 取密钥

```ts
async function getWbiKeys (): Promise<{ imgKey: string, subKey: string }> {
  const res = await fetch('https://api.bilibili.com/x/web-interface/nav', { credentials: 'include' })
  const json = await res.json()
  const img = takeFilename(json.data.wbi_img.img_url)
  const sub = takeFilename(json.data.wbi_img.sub_url)
  if (!img || !sub) throw new Error('WBI 密钥解析失败：wbi_img 字段缺失')
  return { imgKey: img, subKey: sub }
}
```

- **未登录也能取**（`nav` 会返回 `-101`，但 `wbi_img` 照样有值），所以不要在调用前判登录态。
- **缓存 1 小时**。密钥随账号每日轮换，缓存过久会出现「签名算对了但服务端不认」的诡异 412。
- **换日要失效**：只按时间缓存不够，跨天后首次请求应当强制刷新。

## 5. 三个坑（最容易在这里翻车）

1. **编码规则 ≠ `encodeURIComponent`。**
   标准 `encodeURIComponent` 会保留 `!'()*`，WBI 要求**丢掉它们**；
   而且 WBI 用大写十六进制、空格编码成 `%20`（不是 `+`）。
   直接用 `encodeURIComponent` 拼出来的签名大概率被拒。

2. **签名前必须先剔除 `wts` 和 `w_rid`，再补新的 `wts`。**
   如果参数里已经有旧的 `wts`，不删就会出现两个同名 key。

3. **排序按 key 的原始字符串字典序**，不是按编码后的值、也不是按数值大小。
   中文 key、大小写混排都以 JS 默认字符串比较为准。

## 6. 风控相关（同源笔记）

- **`buvid3` / `buvid4` 缺失是高概率 -352 原因。**
  浏览器里从 `document.cookie` 读；读不到说明用户在无痕模式或清了缓存，可让用户正常刷一次首页。
- **UA 要和真实浏览器一致**，bili-tools 用的是 Edge 130 的 UA 串。
  用户脚本跑在真实浏览器里，**不要自己伪造 UA**，B 站会发现 UA 与浏览器指纹不符。
- **频率限制**（-799 / -403）靠退避解决，不靠签名。连续失败时按 1s → 2s → 4s 退避。

## 7. 已知边界

- 本文档复刻的是 **WBI 签名**，不含 `dm_img_list` / `dm_img_str` 这套更复杂的 WebGL 指纹参数。
  如果哪天遇到「签名完全正确仍被拒」，多半是卡在指纹参数，那部分 bili-tools 也没有完整实现。
- 打乱表理论上会被 B 站改，但历史上多年未变。
  **若确认签名失效且密钥取值正常，第一嫌疑就是这张表**，去 bili-tools 仓库比对最新值。
- 本项目目前**没有**任何代码使用这套签名。新增使用时，务必写一个用固定密钥 + 固定时间戳的
  单元测试锁住输出，否则改动无从校验。

## 8. 复刻校验记录（2026-12-09）

上面的 TypeScript 实现已用 bili-tools 自带的 4 个官方向量对拍，**全部通过**：

| 用例 | 校验点 | 结果 |
|---|---|---|
| `mixin_key` | 打乱表取前 32 位 | ✅ `ea1db124af3c7062474693fa704f4ff8` |
| `official_vector` | 基础签名 | ✅ `...&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4` |
| `special_and_chinese` | `!*()` 被丢弃、中文与空格编码 | ✅ `hello=%E4%B8%96%20%E7%95%8C` |
| `dedup_wts` | 已有 `wts`/`w_rid` 被剔除后重排 | ✅ 与 official_vector 一致 |

拿来直接用的验证向量（复制进测试即可）：

```
img_key = 7cd084941338484aae1ad9425b84077c
sub_key = 4932caff0ff746eab6f01bf08b70ac45
params  = { foo: "114", bar: "514", zab: "1919810" }
ts      = 1702204169
期望    = bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4
```

> 注意：上表 img_key/sub_key 取自 bili-tools 公开测试用例。真实密钥需要通过第 4 节从 `nav` 接口现取，
> 两者不可混用——向量只用来验证**算法**，不用于实际请求。
