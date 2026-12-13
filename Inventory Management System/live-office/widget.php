<?php
if (!defined('IMS_OFFICE_WIDGET')) { http_response_code(404); return; }
?>
<link rel="stylesheet" href="../live-office/office.css">
<section id="office" aria-label="LPO Live Office">
  <div class="lo-head">
    <div class="lo-logo" aria-hidden="true">LPO</div>
    <div><h2>Live Office</h2><small data-sync role="status">Connecting…</small></div>
    <div data-count></div>
    <button type="button" data-expand aria-expanded="false">Expand Office ↗</button>
  </div>
  <div data-panel hidden>
    <div class="lo-tools">
      <input type="search" placeholder="Find a teammate" aria-label="Search staff">
      <select aria-label="Warehouse"><option value="">All warehouses</option></select>
      <select aria-label="Department"><option value="">All departments</option></select>
      <button type="button" data-mode>List only</button>
      <button type="button" data-full>Full screen</button>
    </div>
    <div class="lo-layout">
      <div data-map>
        <div data-scroll tabindex="0" aria-label="Office map. Scroll to pan or use the staff list."><canvas width="1280" height="820" aria-label="Animated department floor plan"></canvas></div>
        <div class="lo-tools"><button data-minus aria-label="Zoom out">−</button><button data-fit>Fit</button><button data-plus aria-label="Zoom in">+</button><small>● Active　☾ Away　◌ Stale</small></div>
      </div>
      <aside><div data-detail>Select a teammate to locate them.</div><div data-list></div></aside>
    </div>
    <p data-empty role="status"></p>
  </div>
</section>
<script defer src="../live-office/widget.js?v=2"></script>
