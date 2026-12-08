<?php
// Reassemble downloaded Drive parts without importing anything into MySQL.
if (PHP_SAPI !== 'cli') { http_response_code(403); exit('CLI only'); }
set_exception_handler(function (Throwable $e): void {
    fwrite(STDERR, 'Backup assembly failed: ' . $e->getMessage() . PHP_EOL);
    exit(1);
});
if ($argc !== 3) throw new InvalidArgumentException('Usage: php assemble_database_backup.php MANIFEST OUTPUT.sql.gz');
$manifestPath = $argv[1];
$output = $argv[2];
if (!is_file($manifestPath)) throw new RuntimeException('Manifest not found.');
$manifest = json_decode(file_get_contents($manifestPath), true, 512, JSON_THROW_ON_ERROR);
$name = $manifest['name'] ?? '';
if (($manifest['format'] ?? '') !== 'ims-database-backup-parts-v1' ||
    !is_string($name) || !preg_match('/^database_backup_\d{8}_\d{6}_[a-f0-9]{12}\.sql\.gz$/D', $name) ||
    basename($manifestPath) !== $name . '.manifest.json' || !is_int($manifest['size'] ?? null) ||
    !preg_match('/^[a-f0-9]{64}$/D', $manifest['sha256'] ?? '') ||
    !is_array($manifest['parts'] ?? null) || !array_is_list($manifest['parts']) || count($manifest['parts']) === 0 || count($manifest['parts']) > 999999) {
    throw new RuntimeException('Invalid manifest.');
}
if (file_exists($output)) throw new RuntimeException('Output already exists; choose a new path.');
$temp = $output . '.' . bin2hex(random_bytes(6)) . '.partial';
$out = fopen($temp, 'xb');
if (!$out) throw new RuntimeException('Cannot create output file.');
@chmod($temp, 0600);
$total = 0;
$fullHash = hash_init('sha256');
try {
    foreach ($manifest['parts'] as $index => $part) {
        $expectedName = $name . '.part' . sprintf('%06d', $index + 1);
        if (!is_array($part) || ($part['name'] ?? '') !== $expectedName ||
            !is_int($part['size'] ?? null) || $part['size'] < 1 || $part['size'] > 80 * 1024 * 1024 ||
            !preg_match('/^[a-f0-9]{64}$/D', $part['sha256'] ?? '')) throw new RuntimeException('Invalid part in manifest.');
        $path = dirname($manifestPath) . DIRECTORY_SEPARATOR . $expectedName;
        $input = fopen($path, 'rb');
        if (!$input) throw new RuntimeException('Cannot open part: ' . $expectedName);
        $partHash = hash_init('sha256');
        $partBytes = 0;
        try {
            while (!feof($input)) {
                $chunk = fread($input, 1024 * 1024);
                if ($chunk === false) throw new RuntimeException('Cannot read part: ' . $expectedName);
                if ($chunk === '') continue;
                if (fwrite($out, $chunk) !== strlen($chunk)) throw new RuntimeException('Cannot write assembled backup.');
                hash_update($partHash, $chunk);
                hash_update($fullHash, $chunk);
                $partBytes += strlen($chunk);
            }
        } finally {
            fclose($input);
        }
        if ($partBytes !== $part['size'] || hash_final($partHash) !== $part['sha256']) throw new RuntimeException('Part checksum or size mismatch: ' . $expectedName);
        $total += $partBytes;
    }
    if ($total !== $manifest['size'] || hash_final($fullHash) !== $manifest['sha256']) throw new RuntimeException('Full backup checksum or size mismatch.');
    if (!fclose($out)) throw new RuntimeException('Cannot finish assembled backup.');
    $out = null;
    if (file_exists($output) || !rename($temp, $output)) throw new RuntimeException('Cannot finalize output; choose a new path.');
} catch (Throwable $e) {
    if (is_resource($out)) fclose($out);
    if (is_file($temp)) unlink($temp);
    throw $e;
}
echo json_encode(['path' => $output, 'size' => $total, 'sha256' => $manifest['sha256']], JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) . PHP_EOL;
