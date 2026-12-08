'use strict';

// In-memory tests only: no Google or database calls are made.
const assert = require('assert').strict;
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const RealDate = Date;
const now = RealDate.parse('2026-12-14T19:30:00Z'); // Dec 15, Manila.
class FixedDate extends RealDate {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}
const day = date => `database_backup_${date}_030000_abcdef123456.sql.gz`;
const formatDate = (value, zone) => {
  const date = new RealDate(value.valueOf() + (zone === 'Asia/Manila' ? 8 * 3600000 : 0));
  return String(date.getUTCFullYear()).padStart(4, '0') +
    String(date.getUTCMonth() + 1).padStart(2, '0') + String(date.getUTCDate()).padStart(2, '0');
};
const sha256 = bytes => crypto.createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const files = new Map();
const removed = [];
let created = 0;
const addFile = (name, bytes, id) => {
  const file = {getId: () => id, getName: () => name, getSize: () => bytes.length,
    getBlob: () => ({getBytes: () => Array.from(bytes)})};
  files.set(name, file);
  return file;
};
addFile(day('20261212') + '.manifest.json', Buffer.from('old'), 'old-manifest');
addFile(day('20261212') + '.part000001', Buffer.from('old'), 'old-part');
addFile(day('20261211'), Buffer.from('old'), 'older');
addFile(day('20261213'), Buffer.from('keep'), 'keep');
addFile(day('20260230'), Buffer.from('invalid date'), 'invalid');
addFile('inbound_2026-12-01.xlsx', Buffer.from('report'), 'report');
const folder = {
  getId: () => 'folder',
  getFilesByName(name) {
    const file = files.get(name); let used = false;
    return {hasNext: () => Boolean(file) && !used, next: () => { used = true; return file; }};
  },
  getFiles() {
    const items = Array.from(files.values()); let index = 0;
    return {hasNext: () => index < items.length, next: () => items[index++]};
  },
  createFile(blob) { created++; return addFile(blob.name, Buffer.from(blob.bytes), 'new'); }
};
let partMatches = true;
const part = {id: 'new-part', name: day('20261215') + '.part000001', size: 3, sha256: 'a'.repeat(64)};
const utilities = {
  Charset: {UTF_8: 'utf8'}, DigestAlgorithm: {SHA_256: 'sha256'}, formatDate,
  base64Decode: value => Array.from(Buffer.from(value, 'base64')),
  computeHmacSha256Signature: (value, key) => Array.from(crypto.createHmac('sha256', key).update(value).digest()),
  computeDigest: (_, value) => Array.from(crypto.createHash('sha256').update(Buffer.from(value)).digest()),
  newBlob: (bytes, mime, name) => ({bytes, name, getDataAsString: () => Buffer.from(bytes).toString('utf8')})
};
const lock = {hasLock: () => true, waitLock: () => {}, releaseLock: () => {}};
const sandbox = {
  Date: FixedDate, Utilities: utilities, console: {error: () => {}},
  PropertiesService: {getScriptProperties: () => ({getProperty: () => 'test-secret'})},
  LockService: {getScriptLock: () => lock}, DriveApp: {getFolderById: () => folder},
  Drive: {Files: {
    get: () => partMatches ? {name: part.name, size: '3', sha256Checksum: part.sha256, parents: ['folder'], trashed: false} : {name: 'wrong'},
    remove: id => removed.push(id)
  }},
  ContentService: {MimeType: {JSON: 'json'}, createTextOutput: text => ({setMimeType: () => JSON.parse(text)})}
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'drive_receiver.gs'), 'utf8'), sandbox);

const send = report => {
  const payload = JSON.stringify(report);
  const signature = crypto.createHmac('sha256', 'test-secret').update(payload).digest('hex');
  return sandbox.doPost({postData: {contents: JSON.stringify({payload, signature})}});
};
const bytes = Buffer.from('new');
const report = {type: 'database_backup', name: day('20261215'), data: bytes.toString('base64'), size: bytes.length, sha256: sha256(bytes)};
assert.equal(send({...report, retention_days: 3, retention_requested_at: now / 1000 - 601}).ok, false);
assert.equal(send({...report, name: report.name + '.part000001', retention_days: 3, retention_requested_at: now / 1000}).ok, false);
assert.equal(created, 0);
assert.deepEqual(removed, []);

const manifest = {format: 'ims-database-backup-parts-v1', name: day('20261215'), size: 3, sha256: 'b'.repeat(64), parts: [part]};
const manifestBytes = Array.from(Buffer.from(JSON.stringify(manifest)));
partMatches = false;
assert.throws(() => sandbox.removeOldDatabaseBackups(manifest.name + '.manifest.json', manifestBytes, folder));
assert.deepEqual(removed, []);
partMatches = true;
const result = sandbox.removeOldDatabaseBackups(manifest.name + '.manifest.json', manifestBytes, folder);
assert.equal(result.cutoff, '20261212');
assert.equal(result.deleted, 3);
assert.deepEqual(removed, ['old-manifest', 'old-part', 'older']);
removed.length = 0;
assert.throws(() => sandbox.removeOldDatabaseBackups(day('20261212'), [], folder));
assert.deepEqual(removed, []);
console.log('Retention safety checks passed.');
