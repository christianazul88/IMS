<?php
function officeEnabled(): bool {
    return getenv('IMS_LIVE_OFFICE') === '1';
}
function officeViewer(string $role, string $access): bool {
    return in_array($role,['Administrator','Superadmin'],true) ||
        in_array('view_live_office',array_map('trim',explode(',',$access)),true);
}
function officeRef(): string {
    return hash('sha256', $_SESSION['office_nonce'] ?? $_SESSION['auth_token'] ?? '');
}
function officeQuery(mysqli $db, string $sql, array $args=[]): mysqli_stmt {
    $q=$db->prepare($sql);
    $q->execute($args);
    return $q;
}
function officeRooms(): array {
    static $routes=[];
    if (!$routes) foreach(require __DIR__.'/rooms.php' as $room=>$names)
        foreach(explode(' ',$names) as $route) $routes[strtolower(rawurldecode($route))]=[$room,rawurldecode($route)];
    return $routes;
}
function officeNow(): int { return (int)floor(microtime(true)*1000000); }

// Best effort only. No office write is part of an inventory transaction.
function officeConfirmed(mysqli $db,string $action): void {
    try {
        if (!officeEnabled() || empty($_SESSION['user_id'])) return;
        $tab=$_SERVER['HTTP_X_OFFICE_TAB'] ?? $_POST['_office_tab'] ?? '';
        $gen=$_SERVER['HTTP_X_OFFICE_GENERATION'] ?? $_POST['_office_generation'] ?? '';
        if (!preg_match('/^[a-f0-9]{32}$/D',$tab) || !ctype_digit((string)$gen)) return;
        $now=officeNow();
        officeQuery($db,"UPDATE office_tabs SET activity=?,action_until=? WHERE ref=? AND tab=? AND generation=? AND focused=1 AND seen>?",
            [$action,$now+6000000,officeRef(),$tab,$gen,$now-60000000]);
    } catch(Throwable $e) { error_log('Office event unavailable'); }
}
function officeRevoke(mysqli $db): void {
    try {
        if (officeEnabled()) officeQuery($db,'UPDATE office_sessions SET revoked=? WHERE ref=?',[officeNow(),officeRef()]);
    } catch(Throwable $e) { error_log('Office logout unavailable'); }
}
function officeIdentity(mysqli $db): array {
    $uid=$_SESSION['user_id'] ?? '';
    if (!$uid) officeFail(401);
    if ($uid==='8527a891e224136950ff32ca212b45bc93f69fbb801c3b1ebedac52775f99e61' &&
        ($_SESSION['email']??'')==='lpo_admin@lpo.com') return [$uid,true,null];
    // Legacy IMS users have an empty string for active. Numeric comparison coerces it to disabled.
    $row=officeQuery($db,"SELECT u.warehouse_access,p.position_name,p.access FROM users u JOIN user_position p ON p.hashed_id=u.user_position WHERE u.hashed_id=? AND BINARY u.status IN ('','1') AND u.first_login='false' LIMIT 1",[$uid])->get_result()->fetch_assoc();
    if (!$row) officeFail(403);
    $scope=array_values(array_filter(array_map('trim',explode(',',(string)$row['warehouse_access']))));
    return [$uid,officeViewer($row['position_name'],(string)$row['access']),$scope];
}
function officeFail(int $code): never { http_response_code($code); exit; }
function officeList(mysqli $db,?array $scope,int $now,array $cursor): array {
    $rows=officeQuery($db,"SELECT s.uid,t.*,u.user_fname,u.user_lname,u.warehouse_access,p.position_name,w.warehouse_name,
        a.hair,a.shirt,a.accessory FROM office_sessions s JOIN office_tabs t ON t.ref=s.ref
        LEFT JOIN users u ON u.hashed_id=s.uid LEFT JOIN user_position p ON p.hashed_id=u.user_position
        LEFT JOIN warehouse w ON w.hashed_id=t.warehouse LEFT JOIN office_avatars a ON a.uid=s.uid
        WHERE s.revoked IS NULL AND t.seen>? AND (BINARY u.status IN ('','1') OR s.uid=?)
        ORDER BY (t.seen>?) DESC,t.touched DESC,t.generation DESC,t.focused DESC",[$now-180000000,'8527a891e224136950ff32ca212b45bc93f69fbb801c3b1ebedac52775f99e61',$now-60000000])->get_result();
    $seen=$versions=$changes=[];
    $routes=officeRooms();
    while ($r=$rows->fetch_assoc()) {
        $id=substr(hash('sha256','office:'.$r['uid']),0,24);
        if (isset($seen[$id])) continue;
        $seen[$id]=true;
        $wh=$r['warehouse'];
        $assigned=array_map('trim',explode(',',(string)$r['warehouse_access']));
        if ($scope!==null && ($wh ? !in_array($wh,$scope,true) : !array_intersect($scope,$assigned))) continue;
        if ($wh && (!$r['warehouse_name'] || !in_array($wh,array_map('trim',explode(',',(string)$r['warehouse_access'])),true))) continue;
        $status=$now-$r['seen']>=60000000?'Stale':(!$r['focused'] || $now-$r['touched']>=180000000?'Away':'Active');
        $special=$r['uid']==='8527a891e224136950ff32ca212b45bc93f69fbb801c3b1ebedac52775f99e61';
        $entry=['id'=>$id,'name'=>$special?'LPO Admin':(trim($r['user_fname'].' '.$r['user_lname']) ?: 'Staff'),
            'role'=>$special?'Administrator':($r['position_name'] ?: 'Staff'),'warehouse'=>$r['warehouse_name'] ?: 'General',
            'module'=>$r['module'],'room'=>$routes[strtolower($r['module'])][0]??'General',
            'status'=>$status,'action'=>$status==='Active' && $r['action_until']>$now?$r['activity']:'',
            'seen'=>intdiv((int)$r['seen'],1000),'avatar'=>[$r['hair'],$r['shirt'],$r['accessory']]];
        $versions[$id]=substr(hash('sha256',json_encode($entry)),0,16);
        if (($cursor[$id]??null)!==$versions[$id]) $changes[]=$entry;
    }
    return ['cursor'=>$versions,'changes'=>$changes,'removed'=>array_keys(array_diff_key($cursor,$versions))];
}
