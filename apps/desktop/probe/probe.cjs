// Đo thử các cách phóng to khi mở cửa sổ (nhánh thử, không merge). In kết quả ra stdout dạng `PROBE {json}`.
const { app, BrowserWindow, screen } = require('electron');
const variant = process.env.PROBE_VARIANT;
const fs = require('node:fs');
const T0 = Date.now();
const marks = [];
const mark = (n) => marks.push([n, Date.now()]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const html = `<!doctype html><title>probe</title><style>html,body{margin:0;height:100%;background:#00a000;overflow:hidden}
.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(60px,1fr));gap:2px}.g i{height:20px;background:#00a000;border:1px solid #009800}</style>
<div class=g>${'<i>x</i>'.repeat(3000)}</div>`;
const size = (wa) => ({ width: Math.min(1280, wa.width - 80), height: Math.min(800, wa.height - 60) });
async function main() {
  await app.whenReady();
  const d = screen.getPrimaryDisplay();
  const opt = { width: 1280, height: 800, minWidth: 720, minHeight: 480, show: false, title: 'probe' };
  if (variant === 'clamp') Object.assign(opt, size(d.workAreaSize));
  if (variant.startsWith('presize')) Object.assign(opt, d.workAreaSize);
  if (variant === 'bg' || variant === 'bg-early') opt.backgroundColor = '#0000c0';
  if (variant === 'green') opt.backgroundColor = '#00a000';
  const win = new BrowserWindow(opt);
  const created = win.getBounds();
  for (const e of ['show', 'maximize', 'unmaximize', 'resize', 'focus', 'ready-to-show']) win.on(e, () => mark(e));
  const ready = new Promise((r) => win.once('ready-to-show', r));
  if (variant === 'early' || variant === 'bg-early') win.maximize();
  void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await ready;
  if (variant === 'now') win.show();
  else if (variant === 'show-then-max') { win.show(); win.maximize(); }
  else if (variant === 'opacity') {
    win.setOpacity(0); win.maximize();
    await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    win.setOpacity(1); win.show();
  } else { win.maximize(); win.show(); }
  mark('done');
  await sleep(1500);
  const snap = () => ({ max: win.isMaximized(), vis: win.isVisible(), foc: win.isFocused(), b: win.getBounds(), n: win.getNormalBounds(), c: win.getContentSize() });
  const out = { variant, sf: d.scaleFactor, screen: d.size, work: d.workArea, created, opened: snap() };
  if (variant !== 'now') {
    win.minimize(); await sleep(400); win.restore(); await sleep(400); out.minRestoreMax = win.isMaximized();
    win.hide(); await sleep(300); win.show(); await sleep(300); out.hideShowMax = win.isMaximized();
    win.unmaximize(); await sleep(500); out.unmax = snap();
    win.maximize(); await sleep(300); win.setContentSize(1000, 600); await sleep(500); out.setSizeWhileMax = snap();
    win.maximize(); await sleep(300); win.unmaximize(); await sleep(300); win.setContentSize(1000, 600); await sleep(300); out.unmaxThenSet = snap();
  }
  out.marks = marks; out.t0 = T0;
  console.log('PROBE ' + JSON.stringify(out));
  fs.appendFileSync(process.env.PROBE_OUT, JSON.stringify(out) + '\n');
  app.exit(0);
}
main().catch((e) => { console.log('PROBE-ERR ' + e.stack); app.exit(1); });
