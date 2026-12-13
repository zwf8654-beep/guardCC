'use strict';
// Apply the visual differences to the static dashboard of a supported 0.3.6 install.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function fail(message) { throw new Error(message); }
function readFile(file) {
  try {
    if (!fs.lstatSync(file).isFile()) fail('文件类型不受支持：' + path.basename(file));
    return fs.readFileSync(file);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
function within(root, relative) {
  if (typeof relative !== 'string' || relative.split('/').some(p => !p || p === '.' || p === '..' || /[\\:\x00]/.test(p))) {
    fail('资源路径无效。');
  }
  const full = path.join(root, ...relative.split('/'));
  let parent = root;
  for (const part of relative.split('/').slice(0, -1)) {
    parent = path.join(parent, part);
    if (!fs.lstatSync(parent).isDirectory()) fail('资源目录异常：' + relative);
  }
  return full;
}
function fileHash(bytes) { return bytes === null ? null : digest(bytes); }

function render(entry, original) {
  if (entry.file) {
    const result = readFile(within(path.join(__dirname, 'files'), entry.file));
    if (result === null) fail('更新包缺少资源：' + entry.file);
    return result;
  }
  if (!original || !Array.isArray(entry.edits)) fail('缺少原始文件或更新数据。');
  const chunks = [];
  let cursor = 0;
  for (const edit of entry.edits) {
    const {offset, remove, insert} = edit;
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(remove) || offset < cursor ||
        remove < 0 || offset + remove > original.length || typeof insert !== 'string') fail('更新位置无效。');
    chunks.push(original.subarray(cursor, offset), Buffer.from(insert, 'base64'));
    cursor = offset + remove;
  }
  return Buffer.concat([...chunks, original.subarray(cursor)]);
}
function atomicWrite(file, bytes) {
  if (bytes === null) { fs.unlinkSync(file); return; }
  const temp = path.join(path.dirname(file), '.deepblue-' + crypto.randomUUID());
  try {
    const mode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o644;
    fs.writeFileSync(temp, bytes, {flag:'wx', mode});
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function stateOf(entries) {
  for (const e of entries) {
    const hash = fileHash(readFile(e.full));
    if (hash !== e.before && hash !== e.after) fail('文件与此版本不匹配，已停止：' + e.path);
    e.current = hash;
  }
  if (entries.every(e => e.current === e.before)) return 'original';
  if (entries.every(e => e.current === e.after)) return 'applied';
  return 'partial';
}
function useBackup(dir, entries, canCreate) {
  if (!fs.existsSync(dir)) {
    if (!canCreate) fail('缺少原版外观备份，无法继续。');
    const temp = fs.mkdtempSync(dir + '.tmp-');
    try {
      for (const e of entries.filter(e => e.before !== null)) {
        const data = readFile(e.full);
        if (fileHash(data) !== e.before) fail('备份前文件已变化。');
        const dest = path.join(temp, e.before);
        if (!fs.existsSync(dest)) fs.writeFileSync(dest, data, {flag:'wx'});
      }
      fs.renameSync(temp, dir);
    } finally {
      if (fs.existsSync(temp)) fs.rmSync(temp, {recursive:true, force:true});
    }
  }
  if (!fs.lstatSync(dir).isDirectory()) fail('外观备份目录异常。');
  for (const e of entries.filter(e => e.before !== null)) {
    if (fileHash(readFile(path.join(dir, e.before))) !== e.before) fail('原版外观备份校验失败：' + e.path);
  }
}
function lockUpdate(file) {
  const me = {pid:process.pid, host:os.hostname(), nonce:crypto.randomUUID()};
  const claim = () => fs.writeFileSync(file, JSON.stringify(me), {flag:'wx'});
  try {
    claim();
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const existing = readFile(file);
    if (!existing?.length) fail('另一个外观更新正在运行，请稍后重试。');
    const owner = JSON.parse(existing);
    if (owner.host !== me.host || !Number.isSafeInteger(owner.pid) || owner.pid <= 0) fail('另一个外观更新正在运行。');
    try { process.kill(owner.pid, 0); fail('另一个外观更新正在运行。'); }
    catch (probe) { if (probe.code !== 'ESRCH') throw probe; }
    if (!existing.equals(readFile(file))) fail('另一个外观更新正在运行。');
    fs.unlinkSync(file);
    claim();
  }
  return () => { if (JSON.parse(readFile(file)).nonce === me.nonce) fs.unlinkSync(file); };
}
function run() {
  const [cmd, rootArg, override] = process.argv.slice(2);
  const platform = override || ({win32:'win', darwin:'mac'}[process.platform] || '');
  const target = platform.replace(/^--platform=/,'');
  if (!['win','mac'].includes(target) || !['apply','restore','check'].includes(cmd) || !rootArg || !path.isAbsolute(rootArg)) fail('用法：appearance.cjs check|apply|restore <out 目录绝对路径>');
  if (!fs.lstatSync(rootArg).isDirectory()) fail('界面目录不存在。');
  const root = fs.realpathSync(rootArg);
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'manifest-' + target + '.json'), 'utf8').replace(/^\uFEFF/,''));
  const hashes = /^[a-f0-9]{64}$/;
  const seen = new Set();
  if (manifest.schema !== 1 || !manifest.files?.length) fail('更新清单不受支持。');
  const entries = manifest.files.map(e => {
    if ((e.before !== null && !hashes.test(e.before)) || !hashes.test(e.after) || seen.has(e.path) || e.before === e.after) fail('更新清单校验失败。');
    seen.add(e.path);
    return {...e, full:within(root, e.path)};
  });
  const backup = path.join(path.dirname(root), '.guardcc-deepblue-036-original-' + target);
  if (cmd === 'check') {
    const state = stateOf(entries);
    if (state === 'partial') fail('上次外观更新中断，请重新应用或恢复。');
    return state;
  }
  const unlock = lockUpdate(backup + '.lock');
  try {
    const targetState = cmd === 'apply' ? 'applied' : 'original';
    const state = stateOf(entries);
    if (state === targetState) return state;
    useBackup(backup, entries, state === 'original');
    // Compute and verify all output bytes before the first dashboard file is replaced.
    const changes = [];
    for (const e of entries) {
      const targetHash = cmd === 'apply' ? e.after : e.before;
      if (e.current === targetHash) continue;
      const original = e.before === null ? null : readFile(path.join(backup, e.before));
      const next = cmd === 'apply' ? render(e, original) : original;
      if (fileHash(next) !== targetHash) fail('外观数据校验失败：' + e.path);
      changes.push({e, next, previous:readFile(e.full)});
    }
    const written = [];
    try {
      for (const c of changes) {
        if (fileHash(readFile(c.e.full)) !== c.e.current) fail('更新期间文件已变化：' + c.e.path);
        atomicWrite(c.e.full, c.next);
        written.push(c);
      }
      if (stateOf(entries) !== targetState) fail('安装后校验失败。');
    } catch (e) {
      for (const c of written.reverse()) {
        if (fileHash(readFile(c.e.full)) === fileHash(c.next)) atomicWrite(c.e.full, c.previous);
      }
      throw e;
    }
    return targetState;
  } finally { unlock(); }
}
try { console.log(run()); }
catch (e) { console.error(e.message); process.exitCode = 1; }
