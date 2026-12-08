<?php
/** Create a compressed, restorable database dump and upload it to Google Drive. */
if (PHP_SAPI !== 'cli') { http_response_code(403); exit('CLI only'); }
error_reporting(E_ALL);
ini_set('display_errors', 'stderr');
date_default_timezone_set('Asia/Manila');
set_exception_handler(function (Throwable $e): void {
    fwrite(STDERR, 'Database backup failed: ' . $e->getMessage() . PHP_EOL);
    exit(1);
});

$options = getopt('', ['local-only', 'upload-only:', 'output-dir:', 'retention', 'help']);
if (isset($options['help'])) {
    echo "Usage: php backup_database.php [--local-only | --retention] [--output-dir=DIR]\n";
    echo "       php backup_database.php --upload-only=PATH\n";
    exit(0);
}
if (isset($options['upload-only']) && (isset($options['local-only']) || isset($options['output-dir']))) {
    throw new InvalidArgumentException('--upload-only cannot be combined with --local-only or --output-dir.');
}
if (isset($options['retention']) && (isset($options['local-only']) || isset($options['upload-only']))) {
    throw new InvalidArgumentException('--retention requires a new backup and a successful Drive upload.');
}
$reportDir = getenv('IMS_REPORT_DIR') ?: (PHP_OS_FAMILY === 'Windows'
    ? 'C:/xampp/IMS-private/IMS-daily-reports'
    : rtrim(getenv('HOME') ?: sys_get_temp_dir(), '/\\') . '/.local/share/ims-daily-reports');
$directory = $options['output-dir'] ?? (getenv('IMS_BACKUP_DIR') ?: $reportDir . '/database-backups');

function upload_backup(string $path, string $reportDir, bool $retention = false): array
{
    $name = basename($path);
    if (!preg_match('/^database_backup_\d{8}_\d{6}_[a-f0-9]{12}\.sql\.gz$/D', $name) || !is_file($path)) {
        throw new RuntimeException('Backup file is missing or has an invalid name.');
    }
    $size = filesize($path);
    if (!$size) throw new RuntimeException('Backup is empty; local file retained: ' . $path);
    $configPath = rtrim($reportDir, '/\\') . '/upload.json';
    if (!is_file($configPath)) throw new RuntimeException('Backup saved locally; Drive upload config not found: ' . $configPath);
    $config = json_decode(file_get_contents($configPath), true, 512, JSON_THROW_ON_ERROR);
    if (!preg_match('~^https://script\.google\.com/macros/s/[a-zA-Z0-9_-]+/exec$~', $config['url'] ?? '') || !is_string($config['secret'] ?? null) || $config['secret'] === '') {
        throw new RuntimeException('Invalid Drive receiver configuration.');
    }
    $file = fopen($path, 'rb');
    if (!$file) throw new RuntimeException('Cannot read backup: ' . $path);
    $partSize = 10 * 1024 * 1024;
    $split = $size > $partSize;
    $parts = [];
    $digest = hash_init('sha256');
    try {
        $index = 0;
        $readTotal = 0;
        while ($readTotal < $size) {
            $length = $split ? min($partSize, $size - $readTotal) : $size;
            $bytes = '';
            while (strlen($bytes) < $length) {
                $chunk = fread($file, $length - strlen($bytes));
                if ($chunk === false || $chunk === '') throw new RuntimeException('Cannot read complete backup: ' . $path);
                $bytes .= $chunk;
            }
            hash_update($digest, $bytes);
            $readTotal += strlen($bytes);
            $partName = $split ? $name . '.part' . sprintf('%06d', ++$index) : $name;
            if ($index > 999999) throw new RuntimeException('Backup has too many parts.');
            $uploaded = upload_backup_blob($partName, $bytes, $split ? 'application/octet-stream' : 'application/gzip', $config, $path, $retention && !$split);
            $parts[] = ['name' => $partName, 'size' => strlen($bytes), 'sha256' => hash('sha256', $bytes), 'id' => $uploaded['id']];
        }
        $sha256 = hash_final($digest);
        if ($sha256 !== hash_file('sha256', $path)) throw new RuntimeException('Backup changed during upload; no manifest was created.');
    } finally {
        fclose($file);
    }
    if ($split) {
        $manifest = json_encode(['format' => 'ims-database-backup-parts-v1', 'name' => $name,
            'size' => $size, 'sha256' => $sha256, 'parts' => $parts], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        $uploaded = upload_backup_blob($name . '.manifest.json', $manifest, 'application/json', $config, $path, $retention);
        $uploaded['parts'] = count($parts);
    }
    return $uploaded;
}

function upload_backup_blob(string $name, string $bytes, string $mimeType, array $config, string $path, bool $retention = false): array
{
    $size = strlen($bytes);
    $sha256 = hash('sha256', $bytes);
    $request = ['type' => 'database_backup', 'name' => $name, 'size' => $size,
        'sha256' => $sha256, 'data' => base64_encode($bytes)];
    if ($retention) { $request['retention_days'] = 3; $request['retention_requested_at'] = time(); }
    $payload = json_encode($request, JSON_THROW_ON_ERROR);
    $body = json_encode(['payload' => $payload, 'signature' => hash_hmac('sha256', $payload, $config['secret'])], JSON_THROW_ON_ERROR);
    $ch = curl_init($config['url']);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'], CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 5, CURLOPT_CONNECTTIMEOUT => 20,
        CURLOPT_TIMEOUT => 600, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS]);
    $response = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $error = curl_error($ch);
    curl_close($ch);
    $result = $response === false ? null : json_decode($response, true);
    if ($status !== 200 || !is_array($result) || ($result['ok'] ?? false) !== true || empty($result['id']) ||
        ($result['name'] ?? '') !== $name || ($result['size'] ?? null) !== $size ||
        ($result['sha256'] ?? '') !== $sha256 || ($result['mimeType'] ?? '') !== $mimeType ||
        ($result['folder'] ?? '') !== '1FG7fL_0EqiExd92K4MQKOUioFftiz9Z1') {
        throw new RuntimeException('Backup saved locally; Drive upload failed (HTTP ' . $status . '). ' . $error . ' ' . (is_array($result) ? ($result['error'] ?? '') : '') . ' File: ' . $path);
    }
    if ($retention && (!is_array($result['retention'] ?? null) || !is_int($result['retention']['deleted'] ?? null) ||
        !preg_match('/^\d{8}$/D', $result['retention']['cutoff'] ?? ''))) {
        throw new RuntimeException('Backup uploaded, but Drive retention was not confirmed. File: ' . $path);
    }
    return $result;
}

function remove_old_local_backups(string $directory, string $cutoff): int
{
    $maxCutoff = (new DateTimeImmutable('now', new DateTimeZone('Asia/Manila')))->setTime(0, 0)->modify('-3 days')->format('Ymd');
    $cutoffDate = DateTimeImmutable::createFromFormat('!Ymd', $cutoff, new DateTimeZone('Asia/Manila'));
    if (!$cutoffDate || $cutoffDate->format('Ymd') !== $cutoff || $cutoff > $maxCutoff) throw new RuntimeException('Backup uploaded, but the Drive retention cutoff was invalid.');
    $removed = 0;
    foreach (new DirectoryIterator($directory) as $file) {
        if ($file->isLink() || !$file->isFile() || !preg_match('/^database_backup_(\d{8})_\d{6}_[a-f0-9]{12}\.sql\.gz$/D', $file->getFilename(), $match)) continue;
        $date = DateTimeImmutable::createFromFormat('!Ymd', $match[1], new DateTimeZone('Asia/Manila'));
        if (!$date || $date->format('Ymd') !== $match[1] || $match[1] > $cutoff) continue;
        if (!unlink($file->getPathname())) throw new RuntimeException('Backup uploaded, but local retention could not remove: ' . $file->getPathname());
        ++$removed;
    }
    return $removed;
}

if (isset($options['upload-only'])) {
    $path = $options['upload-only'];
} else {
    if (!is_dir($directory) && !mkdir($directory, 0700, true) && !is_dir($directory)) throw new RuntimeException('Cannot create backup directory: ' . $directory);
    if (!is_writable($directory)) throw new RuntimeException('Backup directory is not writable: ' . $directory);
    mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
    require __DIR__ . '/../config/database.php'; // Loads the existing .env without modifying it.
    date_default_timezone_set('Asia/Manila');
    $database = DB_NAME;
    if ($database === '' || $database[0] === '-' || strpos($database, "\0") !== false) throw new RuntimeException('Invalid database name.');
    // A transaction cannot consistently snapshot nontransactional table data.
    $stmt = $conn->prepare("SELECT TABLE_NAME, ENGINE FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' AND (ENGINE IS NULL OR UPPER(ENGINE) <> 'INNODB') LIMIT 1");
    $stmt->bind_param('s', $database);
    $stmt->execute();
    if ($row = $stmt->get_result()->fetch_assoc()) throw new RuntimeException('Cannot guarantee a consistent backup: non-InnoDB table ' . $row['TABLE_NAME']);
    $stmt->close();
    $dumpEvents = true;
    try {
        $conn->query('SHOW EVENTS')->free();
    } catch (mysqli_sql_exception $error) {
        // Some MariaDB installations cannot list events while the scheduler is
        // disabled. Never omit them unless the underlying system table proves
        // that this database has none; lack of permission is a hard failure.
        if ((int) $error->getCode() !== 1577) throw $error;
        $events = $conn->query('SELECT COUNT(*) AS event_count FROM mysql.event WHERE db = DATABASE()')->fetch_assoc();
        if ((int) $events['event_count'] !== 0) throw new RuntimeException('The event scheduler prevents listing existing database events; a complete backup is not possible.');
        $dumpEvents = false;
    }
    $dumpRoutines = true;
    try {
        $escapedDatabase = $conn->real_escape_string($database);
        foreach (['FUNCTION', 'PROCEDURE'] as $type) {
            $conn->query("SHOW $type STATUS WHERE Db = '" . $escapedDatabase . "'")->free();
        }
    } catch (mysqli_sql_exception $error) {
        // An outdated MariaDB mysql.proc table can block SHOW STATUS. The
        // routines may be omitted only if that table can be read and is empty
        // for the selected database.
        if ((int) $error->getCode() !== 1558) throw $error;
        $routines = $conn->query('SELECT COUNT(*) AS routine_count FROM mysql.proc WHERE db = DATABASE()')->fetch_assoc();
        if ((int) $routines['routine_count'] !== 0) throw new RuntimeException('The routines system table prevents listing existing database routines; a complete backup is not possible.');
        $dumpRoutines = false;
    }
    $conn->close();

    $dump = getenv('IMS_MYSQLDUMP') ?: (PHP_OS_FAMILY === 'Windows' ? 'C:/xampp/mysql/bin/mysqldump.exe' : 'mysqldump');
    $name = 'database_backup_' . date('Ymd_His') . '_' . bin2hex(random_bytes(6)) . '.sql.gz';
    $path = rtrim($directory, '/\\') . DIRECTORY_SEPARATOR . $name;
    $temp = $path . '.partial';
    $errorFile = $path . '.error';
    $environment = getenv();
    $environment['MYSQL_PWD'] = DB_PASSWORD; // Do not expose the password on the command line or in a file.
    $command = [$dump, '--no-defaults', '--host=' . DB_SERVER, '--user=' . DB_USERNAME,
        '--single-transaction', '--quick', '--skip-lock-tables', $dumpRoutines ? '--routines' : '--skip-routines', $dumpEvents ? '--events' : '--skip-events', '--triggers',
        '--hex-blob', '--default-character-set=utf8mb4', '--databases', $database];
    $pipes = [];
    $process = proc_open($command, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', $errorFile, 'w']], $pipes, __DIR__, $environment, ['bypass_shell' => true]);
    unset($environment['MYSQL_PWD']);
    if (!is_resource($process)) throw new RuntimeException('Cannot start mysqldump.');
    fclose($pipes[0]);
    $gzip = gzopen($temp, 'wb6');
    $failure = null;
    try {
        if (!$gzip) throw new RuntimeException('Cannot create compressed backup.');
        @chmod($temp, 0600);
        while (!feof($pipes[1])) {
            $chunk = fread($pipes[1], 1024 * 1024);
            if ($chunk === false) throw new RuntimeException('Cannot read mysqldump output.');
            if ($chunk !== '' && gzwrite($gzip, $chunk) !== strlen($chunk)) throw new RuntimeException('Cannot write complete compressed backup.');
        }
    } catch (Throwable $e) {
        $failure = $e;
        proc_terminate($process);
    } finally {
        if ($gzip && !gzclose($gzip) && !$failure) $failure = new RuntimeException('Cannot finish compressed backup.');
        fclose($pipes[1]);
    }
    $status = proc_close($process);
    $dumpError = is_file($errorFile) ? trim(file_get_contents($errorFile)) : '';
    if (is_file($errorFile)) unlink($errorFile);
    if ($failure || $status !== 0 || !is_file($temp) || filesize($temp) === 0) {
        if (is_file($temp)) unlink($temp);
        throw new RuntimeException('mysqldump failed' . ($dumpError ? ': ' . $dumpError : ($failure ? ': ' . $failure->getMessage() : ' (exit ' . $status . ')')));
    }
    if (!rename($temp, $path)) throw new RuntimeException('Cannot finalize backup: ' . $temp);
}

$result = ['path' => $path, 'size' => filesize($path), 'sha256' => hash_file('sha256', $path)];
if (!isset($options['local-only'])) {
    $uploaded = upload_backup($path, $reportDir, isset($options['retention']));
    $result['drive_id'] = $uploaded['id'];
    if (isset($uploaded['parts'])) $result['drive_parts'] = $uploaded['parts'];
    if (isset($options['retention'])) {
        $result['retention'] = $uploaded['retention'];
        $result['retention']['local_deleted'] = remove_old_local_backups(dirname($path), $uploaded['retention']['cutoff']);
    }
}
echo json_encode($result, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) . PHP_EOL;
