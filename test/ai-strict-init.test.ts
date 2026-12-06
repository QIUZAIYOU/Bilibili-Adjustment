import { test } from 'node:test'
import assert from 'node:assert/strict'
import './browser-stubs.js'
if (!(globalThis.window as unknown as { indexedDB?: unknown }).indexedDB) (globalThis.window as unknown as { indexedDB: unknown }).indexedDB = {}
const { AIService } = await import('@/services/ai.service')
/**
 * 严格识别模式的失败语义：
 * - 初始化失败必须归为 failed（ok=false），绝不能当作「AI 正常回答无广告」写负缓存；
 * - 非数组返回同样归为 failed；正常空数组才是 ok=true 的 no-ad。
 */
test('严格模式：初始化失败返回 ok=false，且不会调用识别接口', async () => {
    const service = AIService.getInstance()
    const originalInit = service.initializeStrict.bind(service)
    const originalIdentify = service.identifyAdvertisementTimestamps.bind(service)
    let identifyCalled = false
    service.initializeStrict = async () => { throw new Error('配置服务不可用') }
    service.identifyAdvertisementTimestamps = async () => {
        identifyCalled = true
        return []
    }
    try {
        const result = await service.identifyAdvertisementSegmentsStrict('[]')
        assert.equal(result.ok, false)
        assert.deepEqual(result.segments, [])
        assert.equal(identifyCalled, false, '初始化失败时不应继续调用 AI')
    } finally {
        service.initializeStrict = originalInit
        service.identifyAdvertisementTimestamps = originalIdentify
    }
})
test('严格模式：非数组返回判为失败，正常空数组判为成功', async () => {
    const service = AIService.getInstance()
    const originalInit = service.initializeStrict.bind(service)
    const originalIdentify = service.identifyAdvertisementTimestamps.bind(service)
    service.initializeStrict = async () => {}
    try {
        service.identifyAdvertisementTimestamps = async () => undefined as unknown as unknown[]
        const bad = await service.identifyAdvertisementSegmentsStrict('[]')
        assert.equal(bad.ok, false)
        service.identifyAdvertisementTimestamps = async () => []
        const good = await service.identifyAdvertisementSegmentsStrict('[]')
        assert.equal(good.ok, true, 'AI 正常作答的空数组才是 no-ad')
        assert.deepEqual(good.segments, [])
    } finally {
        service.initializeStrict = originalInit
        service.identifyAdvertisementTimestamps = originalIdentify
    }
})
