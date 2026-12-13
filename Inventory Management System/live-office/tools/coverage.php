<?php
if (PHP_SAPI!=='cli') {http_response_code(404);exit;}
require dirname(__DIR__).'/office.php';
$root=dirname(__DIR__,2);
$routes=officeRooms();
$map=[];
$nav=file_get_contents($root.'/page_properties/nav.php');
preg_match_all('~href=["\']\.\./([a-zA-Z0-9_% -]+)(?:/|["\'?])~',$nav,$matches);
$links=array_map('strtolower',array_map('rawurldecode',$matches[1]));
echo "# Live Office route coverage\n\nGenerated from shared-header pages and navigation links. Excludes old copies, prototypes, vendor and development directories. Only authenticated full-page views report presence.\n\n";
foreach (glob($root.'/*',GLOB_ONLYDIR) as $dir) {
    $route=basename($dir);
    $key=strtolower($route);
    if (preg_match('/( orig| copy| prototype|original|^vendor|^devonly|^500$|^page_properties$|^config$|^authentication$)/i',$key))continue;
    $header=false;
    foreach (glob($dir.'/*.php') as $file) {
        if(str_contains(file_get_contents($file),'page_properties/header.php')){$header=true;break;}
    }
    if (!$header && !in_array($key,$links,true))continue;
    $map[$routes[$key][0]??'General'][]=$route.($header?'':' (no shared header)');
}
ksort($map);
foreach ($map as $name=>$items)echo '## ',$name,"\n\n",implode(', ',$items),"\n\n";
