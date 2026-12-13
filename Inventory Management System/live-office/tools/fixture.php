<?php
// Isolated harness only. Never expose simulated logins from the application.
if (PHP_SAPI!=='cli') { http_response_code(404); exit; }
$dest=$argv[1]??'';
if (!is_dir($dest) || realpath($dest)!==realpath(sys_get_temp_dir()).DIRECTORY_SEPARATOR.basename($dest) ||
    !preg_match('/^ims-office-[a-f0-9]+$/',basename($dest))) throw new Exception('Supply an empty ims-office-<hex> directory under the system temp directory');
if (count(scandir($dest))!==2) throw new Exception('Use an empty directory');
mkdir("$dest/live-office");
mkdir("$dest/config");
mkdir("$dest-sessions",0700);
foreach (glob(dirname(__DIR__).'/*.*') as $p) if (is_file($p)) copy($p,"$dest/live-office/".basename($p));
$setup=<<<'PHP'
<?php
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
$conn=new mysqli('127.0.0.1','root','','',3398);
if (!str_contains(str_replace('\\','/',$conn->query('SELECT @@datadir')->fetch_row()[0]),'/office-test/data/')) throw new Exception('Wrong test database');
if (PHP_SAPI==='cli') $conn->query('CREATE DATABASE IF NOT EXISTS ims_office_fixture CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci');
$conn->select_db('ims_office_fixture');
PHP;
file_put_contents("$dest/config/database.php",$setup);
require "$dest/config/database.php";
$conn->query('CREATE TABLE IF NOT EXISTS users(hashed_id LONGTEXT, user_fname VARCHAR(50),user_lname VARCHAR(50),user_position LONGTEXT,warehouse_access LONGTEXT,status VARCHAR(10),first_login VARCHAR(5))');
$conn->query('CREATE TABLE IF NOT EXISTS user_position(hashed_id LONGTEXT,position_name VARCHAR(50),access LONGTEXT)');
$conn->query('CREATE TABLE IF NOT EXISTS warehouse(hashed_id LONGTEXT,warehouse_name VARCHAR(50))');
foreach(['users','user_position','warehouse'] as $table)$conn->query("DELETE FROM $table");
if ($conn->query("SHOW TABLES LIKE 'office_sessions'")->num_rows) $conn->query('DELETE FROM office_sessions');
$conn->query("INSERT INTO user_position VALUES('boss','Supervisor','view_live_office'),('staff','Clerk','')");
$conn->query("INSERT INTO warehouse VALUES('A','Main'),('B','Remote')");
for ($i=0;$i<=32;$i++){
    $conn->prepare("INSERT INTO users VALUES(?,?,?,?,?,'1','false')")->execute([hash('sha256',"fixture$i"),$i===0?'Manager':($i===1?'Maria':"Staff$i"),'Test',$i===0?'boss':'staff',$i===31?'B':'A']);
}
// Cover both historical blank statuses and explicit activation.
$conn->query("UPDATE users SET status='' WHERE user_position='boss' OR user_fname='Maria'");
$conn->query("UPDATE users SET status='0' WHERE user_fname='Staff32'");
file_put_contents("$dest/index.php",<<<'PHP'
<?php
if (PHP_SAPI!=='cli-server'||$_SERVER['REMOTE_ADDR']!=='127.0.0.1')exit;
require __DIR__.'/config/database.php';
require __DIR__.'/live-office/office.php';
session_start();
if(isset($_GET['logout'])){officeRevoke($conn);session_destroy();exit;}
if(isset($_GET['login'])){
    $_SESSION=['user_id'=>hash('sha256','fixture'.(int)$_GET['login']),'auth_token'=>bin2hex(random_bytes(32))];
}
if(isset($_GET['confirm'])){
    officeConfirmed($conn,'Dispatched');exit;
}
$_SERVER['SCRIPT_NAME']='/'.($_GET['room']??'dashboard').'/index.php';
define('IMS_OFFICE_WIDGET',true);
?><!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<?php require __DIR__.'/live-office/tracker.php';
if($_SESSION['user_id']===hash('sha256','fixture0'))require __DIR__.'/live-office/widget.php';
PHP);
echo $dest,PHP_EOL;
