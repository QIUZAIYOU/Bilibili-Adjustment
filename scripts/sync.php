<?php
/**
 * 设置与黑名单同步 API
 *
 * 账号 ID 用 B 站 mid；客户端持随机同步密钥，服务端只存密钥哈希与 AES-GCM 密文。
 * 所有请求统一 POST JSON：
 *   {action:"register", uid, token, blob}
 *   {action:"pull", uid, token}
 *   {action:"push", uid, token, baseRevision, blob}
 *   {action:"delete", uid, token}
 */

header('Content-Type: application/json; charset=utf-8');
header('Vary: Origin');

$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if (preg_match('#^https://([a-z0-9-]+\.)?bilibili\.com$#i', $origin) === 1) {
    header('Access-Control-Allow-Origin: ' . $origin);
}
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'method_not_allowed']);
    exit;
}

$DB_PATH = __DIR__ . '/sync.db';
$MAX_BODY = 256 * 1024;
$MAX_BLOB = 200 * 1024;
$RATE_LIMIT_MAX = 120;
$RATE_LIMIT_WINDOW = 60;

function getDB() {
    global $DB_PATH;
    $db = new SQLite3($DB_PATH);
    $db->enableExceptions(true);
    $db->exec('PRAGMA journal_mode=WAL');
    $db->busyTimeout(3000);
    $db->exec('CREATE TABLE IF NOT EXISTS sync_accounts (
        uid TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL,
        blob TEXT NOT NULL DEFAULT \'\',
        revision INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )');
    $db->exec('CREATE TABLE IF NOT EXISTS sync_rate_limit (
        ip_key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        window_start INTEGER NOT NULL
    )');
    return $db;
}

function fail($status, $error) {
    http_response_code($status);
    echo json_encode(['ok' => false, 'error' => $error]);
    exit;
}

function validUid($uid) {
    return is_string($uid) && preg_match('/^\d{1,20}$/', $uid) === 1;
}

function validToken($token) {
    return is_string($token) && preg_match('/^[A-Za-z0-9_-]{43}$/', $token) === 1;
}

function checkRateLimit($db) {
    global $RATE_LIMIT_MAX, $RATE_LIMIT_WINDOW;
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
    $key = 'sync:' . md5($ip);
    $now = time();
    $windowStart = $now - $RATE_LIMIT_WINDOW;
    $db->exec('DELETE FROM sync_rate_limit WHERE window_start < ' . $windowStart);
    $stmt = $db->prepare('SELECT count, window_start FROM sync_rate_limit WHERE ip_key = :key');
    $stmt->bindValue(':key', $key, SQLITE3_TEXT);
    $row = $stmt->execute()->fetchArray(SQLITE3_ASSOC);
    if ($row && $row['count'] >= $RATE_LIMIT_MAX && ($now - $row['window_start']) < $RATE_LIMIT_WINDOW) {
        fail(429, 'rate_limited');
    }
    if ($row) {
        $stmt = ($now - $row['window_start']) >= $RATE_LIMIT_WINDOW
            ? $db->prepare('UPDATE sync_rate_limit SET count = 1, window_start = :time WHERE ip_key = :key')
            : $db->prepare('UPDATE sync_rate_limit SET count = count + 1 WHERE ip_key = :key');
        $stmt->bindValue(':time', $now, SQLITE3_INTEGER);
    } else {
        $stmt = $db->prepare('INSERT INTO sync_rate_limit (ip_key, count, window_start) VALUES (:key, 1, :time)');
        $stmt->bindValue(':time', $now, SQLITE3_INTEGER);
    }
    $stmt->bindValue(':key', $key, SQLITE3_TEXT);
    $stmt->execute();
}

function authenticate($db, $uid, $token) {
    $stmt = $db->prepare('SELECT * FROM sync_accounts WHERE uid = :uid');
    $stmt->bindValue(':uid', $uid, SQLITE3_TEXT);
    $row = $stmt->execute()->fetchArray(SQLITE3_ASSOC);
    if (!$row || !hash_equals($row['token_hash'], hash('sha256', $token))) {
        fail(401, 'invalid_credentials');
    }
    return $row;
}

try {
    $db = getDB();
} catch (Exception $e) {
    fail(500, 'database_unavailable');
}

$length = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
if ($length > $MAX_BODY) fail(413, 'payload_too_large');

$input = json_decode(file_get_contents('php://input'), true);
if (!is_array($input)) fail(400, 'invalid_json');

$action = $input['action'] ?? '';
$uid = $input['uid'] ?? '';
$token = $input['token'] ?? '';
if (!validUid($uid)) fail(400, 'invalid_uid');
if (!validToken($token)) fail(400, 'invalid_token');
checkRateLimit($db);

$now = time();
$tokenHash = hash('sha256', $token);

if ($action === 'register') {
    $blob = $input['blob'] ?? '';
    if (!is_string($blob) || strlen($blob) > $MAX_BLOB) fail(400, 'invalid_blob');
    $stmt = $db->prepare('INSERT INTO sync_accounts (uid, token_hash, blob, revision, created_at, updated_at)
        VALUES (:uid, :hash, :blob, 1, :now, :now)');
    $stmt->bindValue(':uid', $uid, SQLITE3_TEXT);
    $stmt->bindValue(':hash', $tokenHash, SQLITE3_TEXT);
    $stmt->bindValue(':blob', $blob, SQLITE3_TEXT);
    $stmt->bindValue(':now', $now, SQLITE3_INTEGER);
    try {
        $stmt->execute();
    } catch (Exception $e) {
        fail(409, 'account_exists');
    }
    echo json_encode(['ok' => true, 'revision' => 1]);
    exit;
}

$row = authenticate($db, $uid, $token);

if ($action === 'pull') {
    echo json_encode([
        'ok' => true,
        'revision' => (int)$row['revision'],
        'blob' => $row['blob'],
        'updated_at' => (int)$row['updated_at']
    ]);
    exit;
}

if ($action === 'push') {
    $base = $input['baseRevision'] ?? null;
    $blob = $input['blob'] ?? '';
    if (!is_int($base) || $base < 0) fail(400, 'invalid_revision');
    if (!is_string($blob) || strlen($blob) > $MAX_BLOB) fail(400, 'invalid_blob');
    $db->exec('BEGIN IMMEDIATE');
    try {
        $stmt = $db->prepare('UPDATE sync_accounts SET blob = :blob, revision = revision + 1, updated_at = :now
            WHERE uid = :uid AND revision = :base');
        $stmt->bindValue(':blob', $blob, SQLITE3_TEXT);
        $stmt->bindValue(':now', $now, SQLITE3_INTEGER);
        $stmt->bindValue(':uid', $uid, SQLITE3_TEXT);
        $stmt->bindValue(':base', $base, SQLITE3_INTEGER);
        $stmt->execute();
        if ($db->changes() === 0) {
            $db->exec('ROLLBACK');
            $current = authenticate($db, $uid, $token);
            http_response_code(409);
            echo json_encode(['ok' => false, 'error' => 'revision_conflict', 'revision' => (int)$current['revision']]);
            exit;
        }
        $db->exec('COMMIT');
    } catch (Exception $e) {
        $db->exec('ROLLBACK');
        fail(500, 'write_failed');
    }
    echo json_encode(['ok' => true, 'revision' => $base + 1]);
    exit;
}

if ($action === 'delete') {
    $stmt = $db->prepare('DELETE FROM sync_accounts WHERE uid = :uid AND token_hash = :hash');
    $stmt->bindValue(':uid', $uid, SQLITE3_TEXT);
    $stmt->bindValue(':hash', $tokenHash, SQLITE3_TEXT);
    $stmt->execute();
    echo json_encode(['ok' => true]);
    exit;
}

fail(400, 'unknown_action');
