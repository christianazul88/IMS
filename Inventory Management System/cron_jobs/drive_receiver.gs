// Deploy as a web app executing as your account, with access set to Anyone.
// Requests still require the HMAC secret stored in Script Properties.
// Script property: IMS_REPORT_SECRET (same value as private upload.json).
const REPORT_FOLDERS = {
  inbound: '1pgofU7y8uC4Gnj1qFM4_KbhGPqbMg01b',
  outbound: '1jAefS1MeW2ccNmipPjg23wulSzmFcOww',
  barcode_history: '1bYtJCXUGEkWcIlrdh2O-DTNIGSK9kTGe',
  ending_inventory: '1b-uZDFp-y1OgbiJkEHV5UvCR1SROHn8j'
};
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function doPost(e) {
  const json = value => ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
  const lock = LockService.getScriptLock();
  try {
    const request = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('IMS_REPORT_SECRET');
    if (!secret || typeof request.payload !== 'string') throw new Error('Unauthorized');
    const expected = Utilities.computeHmacSha256Signature(request.payload, secret, Utilities.Charset.UTF_8)
      .map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
    if (request.signature !== expected) throw new Error('Unauthorized');

    const report = JSON.parse(request.payload);
    if (report.type === 'database_archive') return receiveArchive(report, json, lock);
    if (report.type === 'database_backup') return receiveDatabaseBackup(report, json, lock);
    // Accept the prior PHP uploader's .csv request name during VPS rollout.
    // The Drive artifact is always a formatted .xlsx workbook.
    const nameMatch = /^(inbound|outbound|barcode_history)_(\d{4}-\d{2}-\d{2})\.(?:csv|xlsx)$/.exec(report.name || '');
    const endingMatch = /^ending_inventory_(\d{4}-\d{2}-\d{2})_([A-Za-z0-9_-]{1,60})_([a-f0-9]{64})\.csv$/.exec(report.name || '');
    if ((!nameMatch && !endingMatch) || typeof report.csv !== 'string' || !report.csv.length) {
      throw new Error('Invalid report');
    }
    const kind = endingMatch ? 'ending_inventory' : nameMatch[1];
    const fileName = endingMatch ? report.name : kind + '_' + nameMatch[2] + '.xlsx';
    const mimeType = endingMatch ? 'text/csv' : XLSX_MIME;
    const values = Utilities.parseCsv(report.csv);
    if (!values.length || !values[0].length) throw new Error('Report has no header row');
    const columns = Math.max.apply(null, values.map(row => row.length));
    if (values.length > 1048576 || columns > 16384) throw new Error('Report exceeds Excel worksheet limits');
    const table = values.map(row => {
      const normalized = row.slice();
      while (normalized.length < columns) normalized.push('');
      return normalized;
    });

    lock.waitLock(30000);
    const folder = DriveApp.getFolderById(REPORT_FOLDERS[kind]);
    const matches = folder.getFilesByName(fileName);
    let previousFile = null;
    if (matches.hasNext()) {
      previousFile = matches.next();
      if (matches.hasNext()) throw new Error('Duplicate report filenames need review');
      if (previousFile.getMimeType() !== mimeType) {
        throw new Error('An existing file has the report filename but a different file type');
      }
    }

    const workbook = endingMatch
      ? Utilities.newBlob(report.csv, 'text/csv', fileName)
      : createWorkbookBlob(kind, fileName, table);
    if (previousFile) previousFile.setTrashed(true);
    let file;
    try {
      file = folder.createFile(workbook);
    } catch (error) {
      if (previousFile) previousFile.setTrashed(false);
      throw error;
    }
    // Echo the request name so both the old CSV-name client and the new XLSX
    // client can verify their upload; Drive always stores fileName above.
    return json({ok: true, id: file.getId(), name: report.name, mimeType: mimeType, folder: kind});
  } catch (error) {
    console.error(error.message);
    return json({ok: false, error: error.message});
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

// Authorize the transfer without giving the VPS a Google account access token.
function receiveArchive(report, json, lock) {
  if (!/^database_backup_\d{8}_\d{6}_[a-f0-9]{12}\.sql\.gz$/.test(report.name || '') ||
      !Number.isSafeInteger(report.size) || report.size < 1 || !/^[a-f0-9]{64}$/.test(report.sha256 || '') ||
      !Number.isInteger(report.timestamp) || Math.abs(Date.now() / 1000 - report.timestamp) > 600 ||
      !['start', 'verify'].includes(report.action)) throw new Error('Invalid archive request');
  const folderId = PropertiesService.getScriptProperties().getProperty('IMS_BACKUP_FOLDER_ID') ||
    '1EftYHxSL-ECYoaLb7k2_NIxn79atTRJg';
  const folder = DriveApp.getFolderById(folderId);
  if (folder.getSharingAccess() !== DriveApp.Access.PRIVATE) throw new Error('Backup folder must have restricted access');
  lock.waitLock(30000);
  const matches = folder.getFilesByName(report.name);
  if (report.action === 'start' && !matches.hasNext()) {
    const response = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true, followRedirects: false,
      headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
        'X-Upload-Content-Type': 'application/gzip', 'X-Upload-Content-Length': String(report.size)},
      payload: JSON.stringify({name: report.name, parents: [folderId], mimeType: 'application/gzip'})
    });
    const headers = response.getHeaders();
    const session = headers.Location || headers.location;
    if (response.getResponseCode() !== 200 || !session) throw new Error('Cannot start Drive upload');
    return json({ok: true, session: session, folder: folderId});
  }
  const id = report.action === 'start' ? matches.next().getId() : report.id;
  if (!id || (report.action === 'start' && matches.hasNext())) throw new Error('Missing or ambiguous backup');
  const file = Drive.Files.get(id, {fields: 'id,name,size,sha256Checksum,parents,trashed,mimeType'});
  if (file.trashed || file.name !== report.name || file.mimeType !== 'application/gzip' ||
      Number(file.size) !== report.size || file.sha256Checksum !== report.sha256 ||
      !file.parents || !file.parents.includes(folderId)) throw new Error('Stored archive verification failed');
  const result = {ok: true, id: file.id, folder: folderId, name: file.name, size: report.size, sha256: file.sha256Checksum};
  if (report.action === 'verify' && report.retention === true) {
    result.retention = removeOldDatabaseBackups(file.name, null, folder);
  }
  return json(result);
}

// Backups are kept as separate immutable files in the requested parent folder.
// Retrying an interrupted response succeeds only if the stored bytes match.
function receiveDatabaseBackup(report, json, lock) {
  const folderId = '1FG7fL_0EqiExd92K4MQKOUioFftiz9Z1';
  if (!/^database_backup_\d{8}_\d{6}_[a-f0-9]{12}\.sql\.gz(?:\.part\d{6}|\.manifest\.json)?$/.test(report.name || '') ||
      typeof report.data !== 'string' || !/^[a-f0-9]{64}$/.test(report.sha256 || '') ||
      !Number.isInteger(report.size) || report.size < 1 || report.size > 20 * 1024 * 1024 ||
      report.data.length > 4 * Math.ceil((20 * 1024 * 1024) / 3)) {
    throw new Error('Invalid database backup');
  }
  const mimeType = /\.manifest\.json$/.test(report.name) ? 'application/json' :
    /\.part\d{6}$/.test(report.name) ? 'application/octet-stream' : 'application/gzip';
  const bytes = Utilities.base64Decode(report.data);
  const digest = data => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, data)
    .map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
  if (bytes.length !== report.size || digest(bytes) !== report.sha256) throw new Error('Backup checksum mismatch');
  const retentionRequested = report.retention_days !== undefined;
  if (retentionRequested && (report.retention_days !== 3 || !Number.isInteger(report.retention_requested_at) ||
      Math.abs(Date.now() / 1000 - report.retention_requested_at) > 600 || /\.part\d{6}$/.test(report.name))) {
    throw new Error('Invalid retention request');
  }
  lock.waitLock(30000);
  const folder = DriveApp.getFolderById(folderId);
  const matches = folder.getFilesByName(report.name);
  let file;
  if (matches.hasNext()) {
    file = matches.next();
    if (matches.hasNext() || file.getSize() !== report.size || digest(file.getBlob().getBytes()) !== report.sha256) {
      throw new Error('A different file already uses this backup name');
    }
  } else {
    file = folder.createFile(Utilities.newBlob(bytes, mimeType, report.name));
    if (file.getSize() !== report.size || digest(file.getBlob().getBytes()) !== report.sha256) {
      throw new Error('Stored backup checksum mismatch');
    }
  }
  const result = {ok: true, id: file.getId(), name: report.name, size: report.size,
    sha256: report.sha256, mimeType: mimeType, folder: folderId};
  if (retentionRequested) result.retention = removeOldDatabaseBackups(report.name, bytes, folder);
  return json(result);
}

// Called only after a new complete backup has been stored and verified. The
// Drive advanced service (v3) is required for permanent deletion.
function removeOldDatabaseBackups(anchorName, bytes, folder) {
  const today = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyyMMdd');
  const cutoffDate = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(4, 6)) - 1, Number(today.slice(6, 8)) - 3));
  const cutoff = Utilities.formatDate(cutoffDate, 'UTC', 'yyyyMMdd');
  const base = anchorName.replace(/\.manifest\.json$/, '');
  const baseMatch = /^database_backup_(\d{8})_\d{6}_[a-f0-9]{12}\.sql\.gz$/.exec(base);
  if (!baseMatch || baseMatch[1] <= cutoff || baseMatch[1] > today) throw new Error('Backup is too old or has a future date for retention');

  if (anchorName.endsWith('.manifest.json')) {
    const manifest = JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8'));
    if (manifest.format !== 'ims-database-backup-parts-v1' || manifest.name !== base ||
        !Array.isArray(manifest.parts) || !manifest.parts.length || manifest.parts.length > 10000 ||
        !Number.isSafeInteger(manifest.size) || manifest.size < 1 || !/^[a-f0-9]{64}$/.test(manifest.sha256 || '')) {
      throw new Error('Invalid completed backup manifest');
    }
    let total = 0;
    manifest.parts.forEach((part, index) => {
      const expected = base + '.part' + String(index + 1).padStart(6, '0');
      if (!part || part.name !== expected || !part.id || !Number.isSafeInteger(part.size) || part.size < 1 ||
          !/^[a-f0-9]{64}$/.test(part.sha256 || '')) throw new Error('Invalid completed backup part');
      const stored = Drive.Files.get(part.id, {fields: 'id,name,size,sha256Checksum,parents,trashed', supportsAllDrives: true});
      if (stored.trashed || stored.name !== part.name || Number(stored.size) !== part.size ||
          stored.sha256Checksum !== part.sha256 || !Array.isArray(stored.parents) || !stored.parents.includes(folder.getId())) {
        throw new Error('A completed backup part is missing or differs from its manifest');
      }
      total += part.size;
    });
    if (total !== manifest.size) throw new Error('Completed backup size mismatch');
  }

  const files = folder.getFiles();
  const expired = [];
  while (files.hasNext()) {
    const file = files.next();
    const match = /^database_backup_(\d{8})_\d{6}_[a-f0-9]{12}\.sql\.gz(?:\.part\d{6}|\.manifest\.json)?$/.exec(file.getName());
    if (!match || match[1] > cutoff) continue;
    const stamp = match[1];
    const date = new Date(Date.UTC(Number(stamp.slice(0, 4)), Number(stamp.slice(4, 6)) - 1, Number(stamp.slice(6, 8))));
    if (Utilities.formatDate(date, 'UTC', 'yyyyMMdd') !== stamp) continue;
    expired.push({id: file.getId(), name: file.getName()});
  }
  // Remove manifests first so a partly cleaned set is never presented as complete.
  expired.sort((a, b) => Number(b.name.endsWith('.manifest.json')) - Number(a.name.endsWith('.manifest.json')));
  expired.forEach(file => Drive.Files.remove(file.id, {supportsAllDrives: true}));
  return {cutoff: cutoff, deleted: expired.length};
}

function createWorkbookBlob(kind, fileName, table) {
  const escapeXml = value => String(value == null ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const columnName = number => {
    let name = '';
    while (number > 0) {
      const remainder = (number - 1) % 26;
      name = String.fromCharCode(65 + remainder) + name;
      number = Math.floor((number - 1) / 26);
    }
    return name;
  };
  const preferredWidths = {
    Barcode: 21, Description: 38, Supplier: 27, Customer: 30,
    'Supplier Return (RTS) Status (as of report run)': 48,
    'Reason for Supplier Return': 36, 'Supplier Return Reference': 28,
    'Received By': 25, 'Prepared By': 25,
    Warehouse: 24, 'Date Acquired': 22, 'Date Sent': 22,
    'Event Date': 22, 'Activity Type': 42, 'Reason': 40,
    'Result / Status': 36, 'Reference No.': 30,
    'Related Inbound ID': 22, 'Related Outbound Reference': 34,
    'Customer Order Number': 24, 'Customer': 30,
    'Customer Return Fault / Supplier Requested Outcome': 42,
    'Customer Return Fault Type': 26, 'Recorded By': 25
  };
  const reportDate = (fileName.match(/_(\d{4}-\d{2}-\d{2})\.xlsx$/) || [])[1] || '';
  const reportGuides = {
    inbound: {
      title: 'Daily Inbound Report',
      note: 'Each row is an item received on this date. RTS means Return to Supplier; those columns show later supplier-return activity for these barcodes, as of the report run. Customer returns belong in the Outbound report.'
    },
    outbound: {
      title: 'Daily Outbound Report',
      note: 'Each row is an item sent to a customer on this date. Customer Returns are items brought back by customers; these details match the same outbound transaction. Supplier RTS details belong in the Inbound report.'
    },
    barcode_history: {
      title: 'Returns & Supplier RTS — Barcode Activity History',
      note: 'Each row is one event, so a barcode can appear more than once. Customer Returns link to an outbound order; Return to Supplier (RTS) events link to the original inbound record. These are separate processes.'
    }
  };
  const guide = reportGuides[kind] || {title: 'Daily Inventory Report', note: ''};
  const displayTable = [
    [guide.title],
    [`Report date: ${reportDate}`],
    [guide.note],
    ...table
  ];
  const headerRowNumber = 4;
  const lastColumn = columnName(table[0].length);
  const cols = table[0].map((title, index) =>
    `<col min="${index + 1}" max="${index + 1}" width="${preferredWidths[title] || 20}" customWidth="1"/>`
  ).join('');
  const rows = displayTable.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      const ref = columnName(columnIndex + 1) + (rowIndex + 1);
      const style = rowIndex === 0 ? 3 : rowIndex === headerRowNumber - 1 ? 1 : rowIndex < headerRowNumber - 1 ? 4 : 2;
      return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    }).join('');
    const height = rowIndex === 0 ? 34 : rowIndex === 2 ? 44 : rowIndex === headerRowNumber - 1 ? 38 : 22;
    return `<row r="${rowIndex + 1}" ht="${height}" customHeight="1">${cells}</row>`;
  }).join('');
  const lastCell = lastColumn + displayTable.length;
  const filter = `<autoFilter ref="A${headerRowNumber}:${lastCell}"/>`;
  const mergedGuides = [1, 2, 3].map(row =>
    `<mergeCell ref="A${row}:${lastColumn}${row}"/>`
  ).join('');
  const merges = `<mergeCells count="3">${mergedGuides}</mergeCells>`;

  const parts = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets><sheet name="${kind === 'inbound' ? 'Inbound' : kind === 'outbound' ? 'Outbound' : 'Returns &amp; Supplier RTS'}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="4"><font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FF202124"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="16"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font><font><sz val="10"/><color rgb="FF44546A"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EAED"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor rgb="FF1F4E78"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9EAF7"/><bgColor rgb="FFD9EAF7"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFDADCE0"/></left><right style="thin"><color rgb="FFDADCE0"/></right><top style="thin"><color rgb="FFDADCE0"/></top><bottom style="thin"><color rgb="FFDADCE0"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastCell}"/><sheetViews><sheetView showGridLines="1" tabSelected="1" workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A5" sqref="A5"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${cols}</cols><sheetData>${rows}</sheetData>${filter}${merges}<pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/></worksheet>`]
  ];
  const blobs = parts.map(([path, content]) => Utilities.newBlob(content, 'application/xml', path));
  const zipped = Utilities.zip(blobs, fileName);
  return Utilities.newBlob(zipped.getBytes(), XLSX_MIME, fileName);
}
