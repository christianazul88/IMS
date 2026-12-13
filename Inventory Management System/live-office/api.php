<?php
require_once __DIR__.'/office.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');
if (!officeEnabled()) officeFail(404);
if ($_SERVER['REQUEST_METHOD']!=='POST' || (int)($_SERVER['CONTENT_LENGTH']??0)>65536) officeFail(400);
session_start(['read_and_close'=>true]);
if (empty($_SESSION['auth_token']) || !hash_equals($_SESSION['auth_token'],$_SERVER['HTTP_X_OFFICE_CSRF']??'')) officeFail(403);
$data=json_decode(file_get_contents('php://input'),true);
if (!is_array($data)) officeFail(400);
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
try {
    require __DIR__.'/../config/database.php';
    [$uid,$viewer,$scope]=officeIdentity($conn);
    $ref=officeRef();
    $now=officeNow();
    $op=$data['op']??'';
    $conn->begin_transaction();
    officeQuery($conn,'INSERT IGNORE INTO office_sessions(ref,uid,login_at,seen) VALUES(?,?,?,?)',
        [$ref,$uid,$_SESSION['office_login']??$now,$now]);
    $s=officeQuery($conn,'SELECT * FROM office_sessions WHERE ref=? FOR UPDATE',[$ref])->get_result()->fetch_assoc();
    if (!$s || $s['uid']!==$uid || $s['revoked']) officeFail(401);
    $reset=$now-$s['rate_start']>=10000000;
    if (!$reset && $s['hits']>=60) officeFail(429);
    officeQuery($conn,'UPDATE office_sessions SET seen=?,rate_start=?,hits=? WHERE ref=?',
        [$now,$reset?$now:$s['rate_start'],$reset?1:$s['hits']+1,$ref]);
    $reply=['ok'=>true];
    if ($op==='list') {
        if (!$viewer) officeFail(403);
        $conn->commit();
        $reply=officeList($conn,$scope,$now,is_array($data['cursor']??null)?$data['cursor']:[]);
    } elseif ($op==='avatar') {
        $a=$data['values']??[];
        if (!is_array($a) || !array_is_list($a) || count($a)!==3) officeFail(400);
        foreach ($a as $i=>$v) if (!is_int($v) || $v<0 || $v>[3,5,2][$i]) officeFail(400);
        officeQuery($conn,'INSERT INTO office_avatars(uid,hair,shirt,accessory) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE hair=VALUES(hair),shirt=VALUES(shirt),accessory=VALUES(accessory)',[$uid,...$a]);
        $conn->commit();
    } else {
        $tab=$data['tab']??'';
        $seq=$data['seq']??0;
        if (!is_string($tab) || !preg_match('/^[a-f0-9]{32}$/D',$tab) || !is_int($seq) || $seq<1) officeFail(400);
        $old=officeQuery($conn,'SELECT * FROM office_tabs WHERE ref=? AND tab=?',[$ref,$tab])->get_result()->fetch_assoc();
        if ($old && $seq<=$old['seq']) officeFail(409);
        if ($op==='claim') {
            $key=strtolower((string)($data['module']??''));
            $routes=officeRooms();
            if (!isset($routes[$key])) officeFail(400);
            $wh=(string)($data['warehouse']??'');
            if ($scope===null || !in_array($wh,$scope,true)) $wh=count($scope??[])===1?$scope[0]:'';
            if ($key==='general') $wh='';
            if ($key==='outbound-form' && !empty($_SESSION['warehouse_outbound'])) {
                $found=officeQuery($conn,'SELECT hashed_id FROM warehouse WHERE warehouse_name=? LIMIT 1',[$_SESSION['warehouse_outbound']])->get_result()->fetch_row();
                if ($found && in_array($found[0],$scope??[],true)) $wh=$found[0];
            }
            // Preserve a short confirmation across a same-tab server redirect only.
            $previous=$data['previous']??'';
            $carry=null;
            if (!$old && is_string($previous) && preg_match('/^[a-f0-9]{32}$/D',$previous)) {
                $carry=officeQuery($conn,"SELECT activity,action_until FROM office_tabs WHERE ref=? AND tab=? AND action_until>? AND warehouse=?",
                    [$ref,$previous,$now,$wh])->get_result()->fetch_assoc();
            }
            officeQuery($conn,"UPDATE office_tabs SET focused=0,activity='' WHERE ref=? AND focused=1",[$ref]);
            officeQuery($conn,"INSERT INTO office_tabs(ref,tab,warehouse,module,focused,generation,seq,touched,seen) VALUES(?,?,?,?,1,?,?,?,?)
                ON DUPLICATE KEY UPDATE warehouse=VALUES(warehouse),module=VALUES(module),focused=1,generation=VALUES(generation),seq=VALUES(seq),touched=VALUES(touched),seen=VALUES(seen),activity=''",
                [$ref,$tab,$wh,$routes[$key][1],$now,$seq,$now,$now]);
            $destinations=['Returned'=>'return-logs','Transfer requested'=>'stock-transfer-logs','Rack transfer'=>'rts-logs','Received'=>'new-unique-barcodes'];
            if ($carry && ($destinations[$carry['activity']]??null)===$key) {
                officeQuery($conn,'UPDATE office_tabs SET activity=?,action_until=? WHERE ref=? AND tab=?',
                    [$carry['activity'],$carry['action_until'],$ref,$tab]);
                officeQuery($conn,"UPDATE office_tabs SET activity='' WHERE ref=? AND tab=?",[$ref,$previous]);
            }
            $reply['generation']=$now;
        } elseif ($op==='alive') {
            if (!$old || (int)$old['generation']!==($data['generation']??null)) officeFail(409);
            // Only the last selected document in this session may renew background presence.
            // Do not touch focus, input time, module, warehouse or PHP session expiry.
            $latest=officeQuery($conn,'SELECT MAX(generation) FROM office_tabs WHERE ref=?',[$ref])->get_result()->fetch_row()[0];
            if ((int)$latest===(int)$old['generation']) {
                officeQuery($conn,'UPDATE office_tabs SET seen=?,seq=? WHERE ref=? AND tab=?',[$now,$seq,$ref,$tab]);
            }
        } else {
            if (!$old || (int)$old['generation']!==($data['generation']??null) || !$old['focused'] || $now-$old['seen']>=60000000) officeFail(409);
            if (!in_array($op,['beat','blur','input','packing','correction'],true)) officeFail(400);
            $action=$old['activity'];
            $until=$old['action_until'];
            if ($op==='packing' || $op==='correction') {
                if ($old['module']!=='Outbound-form') officeFail(400);
                if ($op==='correction' || !$action || $until<$now || $action!=='Dispatched') {
                    $action=$op==='packing'?'Packing':'Correction';
                    $until=$now+6000000;
                }
            }
            officeQuery($conn,'UPDATE office_tabs SET focused=?,seq=?,touched=?,seen=?,activity=?,action_until=? WHERE ref=? AND tab=?',
                [(int)($op!=='blur'),$seq,$op==='input'?$now:$old['touched'],$now,$action,$until,$ref,$tab]);
        }
        $conn->commit();
    }
    if (random_int(1,100)===1) {
        officeQuery($conn,'DELETE FROM office_tabs WHERE seen<? LIMIT 500',[$now-600000000]);
        officeQuery($conn,'DELETE FROM office_sessions WHERE seen<? LIMIT 500',[$now-86400000000]);
    }
    echo json_encode($reply,JSON_THROW_ON_ERROR);
} catch(Throwable $e) {
    if (isset($conn) && $conn instanceof mysqli) $conn->rollback();
    error_log('Live Office API unavailable: '.get_class($e));
    officeFail(503);
}
