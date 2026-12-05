import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
    isValidSyncToken,
    generateSyncToken,
    tokenToPairCode,
    formatPairCodeForDisplay,
    formatGeneratedPairCode,
    pairCodeToToken,
    encryptSyncPayload,
    decryptSyncPayload,
    validateCustomPairCode,
    normalizeCustomPairCode,
    deriveTokenFromPairCode
} from '@/shared/sync-crypto'

test('同步密钥：32 字节 base64url，长度与字符集正确', () => {
    const token = generateSyncToken()
    assert.equal(isValidSyncToken(token), true)
    assert.equal(token.length, 43)
    assert.equal(isValidSyncToken('bad'), false)
})
test('配对码：Base32 往返不丢字节', () => {
    const token = generateSyncToken()
    const code = tokenToPairCode(token)
    assert.match(code, /^[A-Z2-7]{52}$/)
    assert.equal(pairCodeToToken(code), token)
    assert.equal(pairCodeToToken(code.toLowerCase()), token)
    assert.equal(pairCodeToToken('AAAA'), '')
})
test('配对码展示：自定义码不展示，随机码才分组', () => {
    const token = generateSyncToken()
    assert.equal(formatGeneratedPairCode(token, true), '')
    assert.equal(formatGeneratedPairCode(undefined, false), '')
    assert.match(formatGeneratedPairCode(token, false), /^[A-Z2-7]{4}( [A-Z2-7]{4}){12}$/)
    assert.equal(formatPairCodeForDisplay('ABCD2345EFGH', true), 'ABCD 2345 EFGH')
})
test('自定义配对码：长度/纯数字/重复字符校验，空白归一', () => {
    assert.equal(validateCustomPairCode('林间 小鹿 洒满 银色的 月光'), null)
    assert.equal(validateCustomPairCode('  short  '), '配对码至少 12 位')
    assert.equal(validateCustomPairCode('123456789012'), '不要只用数字，建议 3 个不相关的词')
    assert.equal(validateCustomPairCode('aaaaaaaaaaaa'), '不要用重复字符')
    assert.equal(normalizeCustomPairCode('  林间\t小鹿  月光 '), '林间 小鹿 月光')
})
test('自定义配对码：同口令同 UID 稳定，换 UID 密钥不同', async () => {
    const first = await deriveTokenFromPairCode('林间 小鹿 洒满 银色的 月光', '12345')
    const again = await deriveTokenFromPairCode('  林间\t小鹿 洒满 银色的 月光 ', '12345')
    const otherUid = await deriveTokenFromPairCode('林间 小鹿 洒满 银色的 月光', '54321')
    assert.equal(isValidSyncToken(first), true)
    assert.equal(first, again)
    assert.notEqual(first, otherUid)
})
test('载荷：AES-GCM 往返与损坏保护', async () => {
    const token = generateSyncToken()
    const payload = { v: 1, settings: { theme: { v: 'night', t: 1 } }, blacklist: [] }
    const blob = await encryptSyncPayload(token, '12345', payload)
    assert.deepEqual(await decryptSyncPayload(token, '12345', blob), payload)
    assert.equal(await decryptSyncPayload(token, '99999', blob), null)
    assert.equal(await decryptSyncPayload(token, '12345', blob.slice(0, -4) + 'AAAA'), null)
    assert.equal(await decryptSyncPayload(token, '12345', ''), null)
})
