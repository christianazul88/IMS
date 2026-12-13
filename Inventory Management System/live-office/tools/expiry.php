<?php
if (PHP_SAPI!=='cli') {http_response_code(404);exit;}
require dirname(__DIR__).'/office.php';
$db=new mysqli('127.0.0.1','root','','ims_office_fixture',3398);
if (!str_contains(str_replace('\\','/',$db->query('SELECT @@datadir')->fetch_row()[0]),'/office-test/data/')) throw new Exception('Wrong test database');
$db->begin_transaction();
try {
    $now=officeNow();
    $ref=hash('sha256','crash-fixture');
    $uid=hash('sha256','fixture1');
    officeQuery($db,'DELETE FROM office_sessions WHERE uid=?',[$uid]);
    officeQuery($db,'INSERT INTO office_sessions(ref,uid,login_at,seen) VALUES(?,?,?,?)',[$ref,$uid,$now,$now]);
    officeQuery($db,"INSERT INTO office_tabs(ref,tab,warehouse,module,focused,generation,seq,touched,seen) VALUES(?,?,'A','dashboard',1,1,1,?,?)",[$ref,str_repeat('c',32),$now,$now]);
    foreach ([0=>'Active',61=>'Stale',181=>'Missing'] as $seconds=>$expected) {
        $snapshot=officeList($db,['A'],$now+$seconds*1000000,[]);
        $status=array_column($snapshot['changes'],'status','name')['Maria Test']??'Missing';
        if ($status!==$expected) throw new Exception("Expected $expected at $seconds, got $status");
        echo "$seconds seconds: $status\n";
    }
    officeQuery($db,'UPDATE office_tabs SET touched=? WHERE ref=?',[$now-181000000,$ref]);
    if (array_column(officeList($db,['A'],$now,[])['changes'],'status','name')['Maria Test']!=='Away') throw new Exception('Idle threshold failed');
    officeQuery($db,'UPDATE office_sessions SET revoked=? WHERE ref=?',[$now,$ref]);
    if (in_array('Maria Test',array_column(officeList($db,['A'],$now,[])['changes'],'name'),true)) throw new Exception('Revocation failed');
    echo "Idle and revocation passed\n";
} finally { $db->rollback(); }
