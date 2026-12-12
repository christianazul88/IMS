<?php
/** Download a fresh IMS database backup over HTTPS or a local SSH tunnel. */
declare(strict_types=1);

error_reporting(E_ALL);
ini_set('display_errors', '0');
ini_set('log_errors', '1');
set_time_limit(0);
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('X-Content-Type-Options: nosniff');

$remote = $_SERVER['REMOTE_ADDR'] ?? '';
$isLoopback = in_array($remote, ['127.0.0.1', '::1', '::ffff:127.0.0.1'], true);
$isHttps = in_array(strtolower((string) ($_SERVER['HTTPS'] ?? '')), ['on', '1'], true);
if (!$isLoopback && !$isHttps) {
    http_response_code(403);
    exit('An HTTPS connection or local SSH tunnel is required.');
}

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
    header('Content-Type: text/html; charset=utf-8');
    header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    echo '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
    echo '<title>IMS database backup</title><body><main><h1>Download database backup</h1>';
    echo '<p>Enter the backup access token. Creating the backup can take several minutes.</p>';
    echo '<form method="post"><label>Access token <input name="token" type="password" required autocomplete="off"></label> ';
    echo '<button type="submit">Create and download backup</button></form></main></body></html>';
    exit;
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    http_response_code(405);
    header('Allow: GET, POST');
    exit('Method not allowed.');
}
if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 4096) {
    http_response_code(413);
    exit('Request too large.');
}

$privateDir = getenv('IMS_DOWNLOAD_PRIVATE_DIR') ?: (PHP_OS_FAMILY === 'Windows'
    ? 'C:/xampp/IMS-private/ims-database-download'
    : '/opt/lampp/var/ims-database-download');
$privateDir = realpath($privateDir);
$documentRoot = realpath($_SERVER['DOCUMENT_ROOT'] ?? '');
if (!$privateDir || !is_dir($privateDir) || !is_writable($privateDir) ||
    ($documentRoot && ($privateDir === $documentRoot || strncmp($privateDir, $documentRoot . DIRECTORY_SEPARATOR, strlen($documentRoot) + 1) === 0))) {
    http_response_code(503);
    exit('Database download is not configured.');
}
$hashPath = $privateDir . DIRECTORY_SEPARATOR . 'token.sha256';
$expected = is_file($hashPath) ? trim((string) file_get_contents($hashPath)) : '';
if (!preg_match('/\A[a-f0-9]{64}\z/', $expected)) {
    http_response_code(503);
    exit('Database download is not configured.');
}
$authorization = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
$token = preg_match('/\ABearer ([a-f0-9]{64})\z/', $authorization, $match) ? $match[1] : (string) ($_POST['token'] ?? '');
if (!preg_match('/\A[a-f0-9]{64}\z/', $token) || !hash_equals($expected, hash('sha256', $token))) {
    http_response_code(401);
    header('WWW-Authenticate: Bearer');
    exit('Invalid access token.');
}
unset($token, $authorization);

$lock = fopen($privateDir . DIRECTORY_SEPARATOR . 'download.lock', 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
    if ($lock) fclose($lock);
    http_response_code(409);
    exit('Another database download is already running. Please retry later.');
}
$workspace = null;
$cleanup = static function () use (&$workspace, &$lock): void {
    if ($workspace && is_dir($workspace)) {
        foreach (new DirectoryIterator($workspace) as $item) {
            if (!$item->isDot() && ($item->isFile() || $item->isLink())) @unlink($item->getPathname());
        }
        @rmdir($workspace);
        $workspace = null;
    }
    if (is_resource($lock)) { @flock($lock, LOCK_UN); @fclose($lock); $lock = null; }
};
register_shutdown_function($cleanup);

try {
    $workspace = $privateDir . DIRECTORY_SEPARATOR . 'work-' . bin2hex(random_bytes(12));
    if (!mkdir($workspace, 0700)) throw new RuntimeException('Cannot create private workspace.');
    $script = getenv('IMS_DOWNLOAD_CLI_SCRIPT') ?: (PHP_OS_FAMILY === 'Windows'
        ? __DIR__ . '/../cron_jobs/backup_database.php'
        : '/opt/lampp/htdocs/IMS/Inventory Management System/cron_jobs/backup_database.php');
    $php = getenv('IMS_DOWNLOAD_PHP') ?: (PHP_OS_FAMILY === 'Windows' ? 'C:/xampp/php/php.exe' : '/opt/lampp/bin/php');
    $dump = getenv('IMS_MYSQLDUMP') ?: (PHP_OS_FAMILY === 'Windows' ? 'C:/xampp/mysql/bin/mysqldump.exe' : '/opt/lampp/bin/mysqldump');
    if (!is_file($script) || !is_file($php) || !is_file($dump)) throw new RuntimeException('Backup program is unavailable.');
    $out = $workspace . DIRECTORY_SEPARATOR . 'result.json';
    $err = $workspace . DIRECTORY_SEPARATOR . 'error.log';
    $env = getenv();
    $env['IMS_MYSQLDUMP'] = $dump;
    $pipes = [];
    $process = proc_open([$php, '-d', 'display_errors=stderr', $script, '--local-only', '--output-dir=' . $workspace],
        [0 => ['pipe', 'r'], 1 => ['file', $out, 'w'], 2 => ['file', $err, 'w']], $pipes, __DIR__, $env, ['bypass_shell' => true]);
    if (!is_resource($process)) throw new RuntimeException('Cannot start backup program.');
    fclose($pipes[0]);
    if (proc_close($process) !== 0) {
        $details = is_file($err) ? trim((string) file_get_contents($err)) : '';
        error_log('IMS database download: backup failed. ' . $details);
        throw new RuntimeException('Backup program failed.');
    }
    $result = json_decode((string) file_get_contents($out), true, 512, JSON_THROW_ON_ERROR);
    $path = realpath($result['path'] ?? '');
    if (!$path || dirname($path) !== $workspace || !preg_match('/\Adatabase_backup_\d{8}_\d{6}_[a-f0-9]{12}\.sql\.gz\z/', basename($path)) ||
        !is_file($path) || is_link($path)) throw new RuntimeException('Invalid backup result.');
    $size = filesize($path);
    $sha256 = hash_file('sha256', $path);
    $input = fopen($path, 'rb');
    if (!$input || $size < 1 || (int) ($result['size'] ?? 0) !== $size || !hash_equals((string) ($result['sha256'] ?? ''), $sha256) || fread($input, 2) !== "\x1f\x8b") {
        if ($input) fclose($input);
        throw new RuntimeException('Backup integrity verification failed.');
    }
    rewind($input);
    while (ob_get_level() > 0) ob_end_clean();
    header('Content-Type: application/gzip');
    header('Content-Disposition: attachment; filename="' . basename($path) . '"');
    header('Content-Length: ' . $size);
    header('X-IMS-SHA256: ' . $sha256);
    while (!feof($input) && !connection_aborted()) {
        $chunk = fread($input, 1024 * 1024);
        if ($chunk === false) throw new RuntimeException('Backup stream failed.');
        echo $chunk;
        flush();
    }
    fclose($input);
} catch (Throwable $error) {
    error_log('IMS database download: ' . $error->getMessage());
    if (!headers_sent()) { http_response_code(500); header('Content-Type: text/plain; charset=utf-8'); echo 'Unable to create the database backup.'; }
} finally {
    $cleanup();
}
