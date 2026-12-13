<?php
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
if (!isset($conn)) require __DIR__.'/../config/database.php';
if (!in_array($argv[1] ?? '', ['--dry-run','--apply'],true)) exit("Use --dry-run or --apply\n");
$key = $conn->query("SHOW FULL COLUMNS FROM users LIKE 'hashed_id'")->fetch_assoc();
if ($key && preg_match('/^(?:long|medium|tiny)?text$|^varchar\(\d{3,}\)$/i',$key['Type'])) {
    if ($conn->query('SELECT 1 FROM users WHERE CHAR_LENGTH(hashed_id)>191 LIMIT 1')->num_rows) throw new Exception('User key too long');
    $key['Type']='varchar(191)';
}
if (!$key || !preg_match('/^(?:var)?char\((\d+)\)$/i',$key['Type'],$m) || $m[1]<64 || $m[1]>191 ||
    !preg_match('/^[a-z0-9]+_[a-z0-9_]+$/i',$key['Collation'])) throw new Exception('Review users.hashed_id before migrating');
$collation=$key['Collation'];
$type=$key['Type'].' CHARACTER SET '.explode('_',$collation)[0].' COLLATE '.$collation;
$conn->query('SELECT u.user_position,u.status,u.first_login,u.warehouse_access,u.user_fname,u.user_lname,p.position_name,p.access,p.hashed_id,w.hashed_id,w.warehouse_name FROM users u,user_position p,warehouse w LIMIT 0');
$sql=str_replace('{{USER_KEY}}',$type,file_get_contents(__DIR__.'/schema.sql'));
foreach (array_filter(array_map('trim',explode(';',$sql))) as $ddl) {
    preg_match('/EXISTS (office_\w+)/',$ddl,$name);
    $table=$name[1];
    $exists=$conn->query("SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='$table'")->num_rows;
    if (!$exists && $argv[1]==='--apply') { $conn->query($ddl); $exists=true; }
    if ($exists) {
        $columns=array_column($conn->query("SHOW FULL COLUMNS FROM $table")->fetch_all(MYSQLI_ASSOC),null,'Field');
        preg_match_all('/^ (\w+) (?:VAR)?(?:CHAR|BIGINT|TINYINT|INT)/mi',$ddl,$matches);
        if (array_diff($matches[1],array_keys($columns)) || (isset($columns['uid']) &&
            ($columns['uid']['Collation']!==$collation || $columns['uid']['Type']!==$key['Type']))) throw new Exception("Schema mismatch: $table");
    }
    echo $table, $exists ? " checked\n" : " would create\n";
}
echo "User key: $type\n";
