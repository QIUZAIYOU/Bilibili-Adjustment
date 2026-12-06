import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    findSkipTargetAtLoaded,
    findSkipTargetInSortedSegments,
    classifyIdentifyResult,
    isChineseAiSubtitle,
    isAdCacheExpired,
    NO_AD_CACHE_TTL_MS
} from '@/modules/video/skip-manager/pure'
// ============ 加载完成时「当前进度落在广告区间内」的主动判定 ============
test('加载判定：进度落在广告段内部，跳到该段 end', () => {
    assert.equal(findSkipTargetAtLoaded([{ start: 100, end: 120 }], 110, 600), 120)
})
test('加载判定：进度恰好在段起点，跳到 end', () => {
    assert.equal(findSkipTargetAtLoaded([{ start: 100, end: 120 }], 100, 600), 120)
})
test('加载判定：进度在段终点（已越过），不跳', () => {
    assert.equal(findSkipTargetAtLoaded([{ start: 100, end: 120 }], 120, 600), null)
})
test('加载判定：进度在广告段之前，不跳', () => {
    assert.equal(findSkipTargetAtLoaded([{ start: 100, end: 120 }], 99, 600), null)
})
test('加载判定：多段命中落在第二段，跳到第二段 end', () => {
    const segments = [{ start: 10, end: 20 }, { start: 100, end: 120 }]
    assert.equal(findSkipTargetAtLoaded(segments, 110, 600), 120)
})
test('加载判定：end 超过视频时长时钳制到 duration', () => {
    assert.equal(findSkipTargetAtLoaded([{ start: 100, end: 800 }], 110, 300), 300)
})
test('加载判定：duration 非法时按段 end 跳转', () => {
    assert.equal(findSkipTargetAtLoaded([{ start: 100, end: 120 }], 110, Number.NaN), 120)
})
test('加载判定：跳过钳制后不大于当前时间时，不倒退', () => {
    // duration 小于当前时间：maxTime < currentTime，skipTo <= currentTime → 不跳
    assert.equal(findSkipTargetAtLoaded([{ start: 100, end: 120 }], 150, 140), null)
})
test('加载判定：当前时间非法不跳，空片段不跳', () => {
    assert.equal(findSkipTargetAtLoaded([{ start: 100, end: 120 }], Number.NaN, 600), null)
    assert.equal(findSkipTargetAtLoaded([], 110, 600), null)
})
// ============ 识别结果分类：失败 / 无广告 / 找到广告 ============
test('识别分类：调用失败（ok=false）判为 failed', () => {
    assert.equal(classifyIdentifyResult([{ start: 1, end: 2 }], false), 'failed')
    assert.equal(classifyIdentifyResult([], false), 'failed')
})
test('识别分类：非数组返回判为 failed', () => {
    assert.equal(classifyIdentifyResult(null, true), 'failed')
    assert.equal(classifyIdentifyResult('nope', true), 'failed')
})
test('识别分类：正常作答且无有效片段判为 no-ad', () => {
    assert.equal(classifyIdentifyResult([], true), 'no-ad')
    assert.equal(classifyIdentifyResult([{ start: 5, end: 5 }], true), 'no-ad')
})
test('识别分类：正常作答且有有效片段判为 found', () => {
    assert.equal(classifyIdentifyResult([{ start: 12, end: 18 }], true), 'found')
})
// ============ 中文字幕语言匹配（大小写不敏感 + 历史取值兜底） ============
test('字幕匹配：识别 ai-zh 及大小写变体', () => {
    assert.equal(isChineseAiSubtitle({ lan: 'ai-zh' }), true)
    assert.equal(isChineseAiSubtitle({ lan: 'AI-ZH' }), true)
})
test('字幕匹配：识别 zh-CN / zh-Hans / zh 历史取值', () => {
    assert.equal(isChineseAiSubtitle({ lan: 'zh-CN' }), true)
    assert.equal(isChineseAiSubtitle({ lan: 'zh-Hans' }), true)
    assert.equal(isChineseAiSubtitle({ lan: 'zh' }), true)
})
test('字幕匹配：非中文语言与异常输入不匹配', () => {
    assert.equal(isChineseAiSubtitle({ lan: 'en-US' }), false)
    assert.equal(isChineseAiSubtitle({ lan: 'ai-en' }), false)
    assert.equal(isChineseAiSubtitle(null), false)
    assert.equal(isChineseAiSubtitle({}), false)
})
// ============ 高频路径：已排序片段不再重复 merge ============
test('已排序片段判定：结果与 findSkipTargetAtLoaded 一致', () => {
    const segments = [{ start: 10, end: 20 }, { start: 100, end: 120 }]
    assert.equal(findSkipTargetInSortedSegments(segments, 110, 600), 120)
    assert.equal(findSkipTargetInSortedSegments(segments, 15, 600), 20)
    assert.equal(findSkipTargetInSortedSegments(segments, 250, 600), null)
})
test('已排序片段判定：非法当前时间返回 null', () => {
    assert.equal(findSkipTargetInSortedSegments([{ start: 10, end: 20 }], Number.NaN, 600), null)
})
// ============ AI 无广告负缓存短 TTL ============
test('负缓存：无 expires_at 的历史数据视为永不过期（向后兼容）', () => {
    assert.equal(isAdCacheExpired({ segments: [] }, Date.now()), false)
    assert.equal(isAdCacheExpired(null, Date.now()), false)
})
test('负缓存：expires_at 到达后判定过期', () => {
    const now = 1_000_000
    const entry = { segments: [], expires_at: now + NO_AD_CACHE_TTL_MS }
    assert.equal(isAdCacheExpired(entry, now), false)
    assert.equal(isAdCacheExpired(entry, now + NO_AD_CACHE_TTL_MS), true)
})
