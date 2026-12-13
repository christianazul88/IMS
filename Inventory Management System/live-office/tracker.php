<?php
require_once __DIR__.'/office.php';
if (!officeEnabled() || empty($_SESSION['user_id']) || empty($_SESSION['auth_token']) ||
    (isset($_SERVER['HTTP_SEC_FETCH_DEST']) && $_SERVER['HTTP_SEC_FETCH_DEST']!=='document') ||
    strtolower($_SERVER['HTTP_X_REQUESTED_WITH']??'')==='xmlhttprequest') return;
$officePath=strtolower(rawurldecode(basename(dirname($_SERVER['SCRIPT_NAME']))));
$officeModule=officeRooms()[$officePath][1]??'General';
if ($officeModule==='General' && preg_match('/^[a-z0-9_-]{1,50}$/D',$officePath)) error_log('Unmapped office module: '.$officePath);
?>
<script defer src="../live-office/presence.js?v=2"
 data-module="<?=htmlspecialchars($officeModule,ENT_QUOTES)?>"
 data-token="<?=htmlspecialchars($_SESSION['auth_token'],ENT_QUOTES)?>"
 data-wh="<?=htmlspecialchars((string)($_SESSION['hashed_warehouse']??''),ENT_QUOTES)?>"></script>
