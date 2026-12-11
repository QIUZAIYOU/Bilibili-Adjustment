// 产物级混淆：vite-plugin-monkey 在 generateBundle 之后才拼出最终 .user.js，
// vite 插件阶段的混淆跑在拼装之前，等于白做（3.48.5 产物里 _0x 标识符实测为 0）。
// 所以这里对最终文件补最后一道：元数据头原样保留，正文混淆后再过一遍 terser 压成一行。
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JavaScriptObfuscator from 'javascript-obfuscator'
import { minify } from 'terser'
const DIST = 'dist/bilibili-adjustment.user.js'
const MARKER = '// ==/UserScript=='
// 这几个词是界面上真会被看到的，混淆后不该再以明文出现。
// skipSegmentManager 不列：它是图标表里的键名，混淆器不处理动态取键的对象字面量。
const SENSITIVE = ['跳过片段', '侧边栏工具']
if (process.env.ADJ_NO_OBF === '1') {
    console.log('[obf] ADJ_NO_OBF=1，跳过混淆（产物保持可读，用于排查运行时问题）')
    process.exit(0)
}
const raw = readFileSync(DIST, 'utf8')
const at = raw.indexOf(MARKER)
if (at < 0) throw new Error(`[obf] ${DIST} 里找不到 ${MARKER}，拒绝处理`)
const headEnd = raw.indexOf('\n', at)
if (headEnd < 0) throw new Error('[obf] 元数据头没有结束行')
const head = raw.slice(0, headEnd + 1)
const body = raw.slice(headEnd + 1)
const started = Date.now()
// 不开 selfDefending / debugProtection：后面还要用 terser 再压一遍，
// 自保护会被这次改写破坏，反调试的 debugger 也会被 drop_debugger 删掉。
const obf = JavaScriptObfuscator.obfuscate(body, {
    compact: true,
    simplify: true,
    stringArray: true,
    stringArrayThreshold: 1,
    stringArrayIndexShift: false,
    stringArrayRotate: true,
    stringArrayShuffle: true,
    stringArrayWrappersCount: 1,
    stringArrayEncoding: ['base64'],
    identifierNamesGenerator: 'hexadecimal',
    transformObjectKeys: true
}).getObfuscatedCode()
const obfMs = Date.now() - started
// 混淆器会把 AST 重新打印，比 terser 松得多；不压回去体积直接翻倍
const out = await minify({ 'obf.js': obf }, {
    compress: { passes: 3, dead_code: true, drop_debugger: true },
    mangle: true,
    format: { comments: false, ecma: 5 }
})
const code = out.code.trim()
if (!code) throw new Error('[obf] terser 返回空内容')
// 自校验：宁可构建失败，也不发布一个语法坏掉或没混淆的产物
function assert (ok, message) {
    if (!ok) throw new Error(`[obf] ${message}`)
}
assert(!code.includes('\n'), '正文不是单行')
assert(code.includes('_0x'), '没有十六进制标识符，混淆未生效')
for (const word of SENSITIVE) assert(!code.includes(word), `仍残留明文：${word}`)
const tmp = join(tmpdir(), `obf-check-${process.pid}.js`)
try {
    writeFileSync(tmp, code, 'utf8')
    execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' })
} finally {
    rmSync(tmp, { force: true })
}
writeFileSync(DIST, `${head}${code}\n`, 'utf8')
const pct = (((code.length / body.length) - 1) * 100).toFixed(1)
console.log(`[obf] ${body.length} → ${code.length} 字节 (+${pct}%)，混淆 ${(obfMs / 1000).toFixed(1)}s + 压缩 ${((Date.now() - started - obfMs) / 1000).toFixed(1)}s，头 ${head.split('\n').length - 1} 行 + 正文 1 行`)
