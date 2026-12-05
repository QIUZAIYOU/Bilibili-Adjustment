/**
 * 同步密钥与载荷加密（零依赖纯函数，便于 Node 单测）
 *
 * token = 32 字节随机数的 base64url；配对码只是同一份字节的 Base32 展示形式。
 * 服务端只看到 token 的 SHA-256 与 AES-GCM 密文，不接触明文设置/黑名单。
 */
const TOKEN_BYTES = 32
const IV_BYTES = 12
const CUSTOM_CODE_ITERATIONS = 600000
const CUSTOM_CODE_SALT = 'adj-sync-pass-v1'
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const encoder = new TextEncoder()
const decoder = new TextDecoder()
export const SYNC_TOKEN_LENGTH = 43
export const isValidSyncToken = (token: unknown): token is string =>
    typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token)
const bytesToBase64Url = (bytes: Uint8Array): string => {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const base64UrlToBytes = (value: string): Uint8Array => {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4)
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
}
/** 生成新的同步密钥（32 字节） */
export const generateSyncToken = (): string => {
    const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES))
    return bytesToBase64Url(bytes)
}
/** 把 token 变成便于手抄的 Base32 配对码 */
export const tokenToPairCode = (token: string): string => {
    const bytes = base64UrlToBytes(token)
    let bits = 0
    let value = 0
    let output = ''
    for (const byte of bytes) {
        value = (value << 8) | byte
        bits += 8
        while (bits >= 5) {
            output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
            bits -= 5
        }
        value &= (1 << bits) - 1
    }
    if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
    return output
}
/** 配对码展示：随机码按 4 位分组，自定义码原样返回 */
export const formatPairCodeForDisplay = (code: string, grouped: boolean): string =>
    grouped ? code.replace(/(.{4})/g, '$1 ').trim() : code
/** 成功后展示的配对码：自定义码不再复述，随机码分组显示一次 */
export const formatGeneratedPairCode = (token: string | undefined, usesCustomCode: boolean): string =>
    usesCustomCode || !token ? '' : formatPairCodeForDisplay(tokenToPairCode(token), true)
/** 配对码还原成 token；长度/字符不合法返回空串 */
export const pairCodeToToken = (code: string): string => {
    const clean = code.toUpperCase().replace(/[^A-Z2-7]/g, '')
    if (!clean) return ''
    let bits = 0
    let value = 0
    const bytes: number[] = []
    for (const char of clean) {
        const index = BASE32_ALPHABET.indexOf(char)
        if (index < 0) return ''
        value = (value << 5) | index
        bits += 5
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 255)
            bits -= 8
        }
        value &= (1 << bits) - 1
    }
    if (bytes.length !== TOKEN_BYTES) return ''
    return bytesToBase64Url(new Uint8Array(bytes))
}
/** 自定义配对码至少 12 位：它本身就是解密凭证，不能当成短 PIN */
export const CUSTOM_PAIR_CODE_MIN_LENGTH = 12
/** NFKC + 去首尾 + 连续空白压成一个空格；两端设备必须按同一规则处理 */
export const normalizeCustomPairCode = (code: unknown): string =>
    String(code ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ')
/** 校验配对码；通过返回 null，否则返回给用户看的原因 */
export const validateCustomPairCode = (code: unknown): string | null => {
    const normalized = normalizeCustomPairCode(code)
    if (normalized.length < CUSTOM_PAIR_CODE_MIN_LENGTH) return `配对码至少 ${CUSTOM_PAIR_CODE_MIN_LENGTH} 位`
    if (/^\d+$/.test(normalized)) return '不要只用数字，建议 3 个不相关的词'
    if (/^(.)\1+$/.test(normalized)) return '不要用重复字符'
    return null
}
/** 自定义配对码 → 同步 token（PBKDF2-SHA256，600k 次；salt 绑定 UID） */
export const deriveTokenFromPairCode = async (code: string, uid: string): Promise<string> => {
    const normalized = normalizeCustomPairCode(code)
    const material = await crypto.subtle.importKey('raw', encoder.encode(normalized), 'PBKDF2', false, ['deriveBits'])
    const bits = await crypto.subtle.deriveBits(
        {
            name: 'PBKDF2',
            salt: encoder.encode(`${CUSTOM_CODE_SALT}:${uid}`),
            iterations: CUSTOM_CODE_ITERATIONS,
            hash: 'SHA-256'
        },
        material,
        256
    )
    return bytesToBase64Url(new Uint8Array(bits))
}
/** 按 token 与 uid 派生 AES-GCM 密钥 */
export const deriveSyncKey = async (token: string, uid: string): Promise<CryptoKey> => {
    if (!isValidSyncToken(token)) throw new Error('invalid token')
    const material = await crypto.subtle.importKey('raw', base64UrlToBytes(token) as unknown as BufferSource, 'HKDF', false, ['deriveKey'])
    return crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('adj-sync-v1'), info: encoder.encode(`uid:${uid}`) },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    )
}
/** 加密同步载荷，返回 base64url 密文（iv 前置） */
export const encryptSyncPayload = async (token: string, uid: string, payload: unknown): Promise<string> => {
    const key = await deriveSyncKey(token, uid)
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(payload)))
    const combined = new Uint8Array(iv.length + cipher.byteLength)
    combined.set(iv, 0)
    combined.set(new Uint8Array(cipher), iv.length)
    return bytesToBase64Url(combined)
}
/** 解密同步载荷；密文损坏/密钥不匹配返回 null，调用方不得覆盖本地 */
export const decryptSyncPayload = async <T>(token: string, uid: string, blob: string): Promise<T | null> => {
    if (!blob) return null
    try {
        const combined = base64UrlToBytes(blob)
        if (combined.length <= IV_BYTES) return null
        const key = await deriveSyncKey(token, uid)
        const plain = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: combined.slice(0, IV_BYTES) },
            key,
            combined.slice(IV_BYTES)
        )
        return JSON.parse(decoder.decode(plain)) as T
    } catch {
        return null
    }
}
