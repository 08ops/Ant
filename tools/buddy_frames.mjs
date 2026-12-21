// Renders the desktop ant's frames from web/buddy.js to web/buddy/<name>.png (transparent PNGs), so the
// desktop ant (ant/desk.py, standard library only) can show the same drawing as the page.
// Run it again after changing the drawing:  node tools/buddy_frames.mjs [path to msedge.exe or chrome.exe]
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'web', 'buddy');
const SCALE = 1.1;                       // the desktop ant is 132 x 110 px at 100% display scaling
const W = Math.round(120 * SCALE), H = Math.round(100 * SCALE);
const browser = process.argv[2] || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(existsSync);
if (!browser) { console.error('Pass the path to msedge.exe or chrome.exe'); process.exit(1); }

const profile = mkdtempSync(path.join(tmpdir(), 'ant-frames-'));
const PORT = 9351;
const proc = spawn(browser, ['--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let page;
for (let i = 0; i < 100 && !page; i++) {
  try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find(x => x.type === 'page'); } catch { /* not up yet */ }
  await sleep(200);
}
if (!page) { console.error('The browser did not start'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let seq = 0;
const pending = new Map();
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const cmd = (method, params = {}) => new Promise(r => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async expr => (await cmd('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.result?.value;

await cmd('Page.enable');
await cmd('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await cmd('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
await js(`document.documentElement.style.background = 'transparent';
  document.body.style.cssText = 'margin:0;background:transparent';
  document.body.innerHTML = '<div id="f" style="width:${W}px;height:${H}px"></div>';`);
await js(readFileSync(path.join(ROOT, 'web', 'buddy.js'), 'utf8') + '\n;window.Buddy = Buddy;');
const names = await js('Object.keys(Buddy.FRAMES)');
mkdirSync(OUT, { recursive: true });
for (const name of names) {
  await js(`document.getElementById('f').innerHTML = Buddy.svg(Buddy.FRAMES[${JSON.stringify(name)}]).replace('<svg ', '<svg width="${W}" height="${H}" ')`);
  await sleep(60);
  const shot = await cmd('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
  writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(shot.result.data, 'base64'));
  console.log(`web/buddy/${name}.png`);
}
ws.close();
proc.kill();
await sleep(300);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* the browser may still hold it for a moment */ }
