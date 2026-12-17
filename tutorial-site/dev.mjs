import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// One command for the daily edit loop:
//   build once -> serve site/ -> watch content/assets/lib -> rebuild -> live-reload the browser.
// No dependencies. Stop with Ctrl+C.

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(ROOT, 'site');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 4173);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
const RELOAD_SCRIPT = "<script>(function(){if(!window.EventSource)return;var es=new EventSource('/__dev_events');es.onmessage=function(e){if(e.data==='reload')location.reload();};})();</script>";

function runBuild() {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'build.mjs')], { encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout.split('\n')[0] + '\n');
  if (result.status !== 0) {
    console.error('[dev] build failed — last output kept (if generated).');
    if (result.stderr) console.error(result.stderr);
    return false;
  }
  return true;
}

function safeFile(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0]); } catch (e) { decoded = '/'; }
  if (decoded === '/' || decoded === '') decoded = '/index.html';
  const full = path.normalize(path.join(SITE, decoded));
  if (!full.startsWith(SITE)) return null;
  return full;
}

const clients = new Set();
let buildTimer = null;
let building = false;
let pendingBuild = false;

function broadcast(message) {
  for (const res of clients) {
    try { res.write('data: ' + message + '\n\n'); } catch (e) { /* dropped below */ }
  }
}

const server = http.createServer(async (req, res) => {
  const reqUrl = req.url || '/';
  if (reqUrl.startsWith('/__dev_events')) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 800\ndata: connected\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD' });
    res.end('Method not allowed');
    return;
  }
  const file = safeFile(reqUrl);
  if (!file) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  try {
    let target = file;
    let st = await fs.promises.stat(target);
    if (st.isDirectory()) {
      target = path.join(target, 'index.html');
      st = await fs.promises.stat(target);
    }
    if (!st.isFile()) throw new Error('not a file');
    const ext = path.extname(target).toLowerCase();
    if (ext === '.html' && req.method !== 'HEAD') {
      const raw = await fs.promises.readFile(target, 'utf8');
      const html = raw.includes('</body>') ? raw.replace('</body>', RELOAD_SCRIPT + '\n</body>') : raw + RELOAD_SCRIPT;
      const body = Buffer.from(html, 'utf8');
      res.writeHead(200, {
        'content-type': MIME[ext], 'content-length': body.length, 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(body);
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'content-length': st.size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(target).pipe(res);
  } catch (err) {
    const raw = await fs.promises.readFile(path.join(SITE, '404.html'), 'utf8').catch(() => '');
    const html = raw.replace('</body>', RELOAD_SCRIPT + '\n</body>');
    const body = Buffer.from(html || 'Not found', 'utf8');
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body);
  }
});

function scheduleBuild() {
  clearTimeout(buildTimer);
  buildTimer = setTimeout(() => {
    if (building) { pendingBuild = true; return; }
    building = true;
    console.log('[dev] change detected — rebuilding…');
    const ok = runBuild();
    building = false;
    if (ok) {
      broadcast('reload');
      console.log('[dev] rebuilt; browser tabs reloaded.');
    }
    if (pendingBuild) { pendingBuild = false; scheduleBuild(); }
  }, 180);
}

const watched = ['content', 'assets', 'lib', 'build.mjs'].map((p) => path.join(ROOT, p));
const watchers = [];
for (const target of watched) {
  try {
    const isDir = fs.statSync(target).isDirectory();
    const w = fs.watch(target, isDir ? { recursive: true } : {}, (eventType, filename) => {
      if (filename && String(filename).includes('~')) return;
      scheduleBuild();
    });
    w.on('error', (err) => console.error('[dev] watcher error:', err.message));
    watchers.push(w);
  } catch (err) {
    console.error('[dev] cannot watch', target, '-', err.message);
  }
}

// Periodic keep-alive comments so the SSE connections do not time out.
const heartbeat = setInterval(() => {
  for (const res of clients) {
    try { res.write(': ping\n\n'); } catch (e) { clients.delete(res); }
  }
}, 20000);

function shutdown() {
  clearInterval(heartbeat);
  clearTimeout(buildTimer);
  for (const w of watchers) { try { w.close(); } catch (e) { /* ignore */ } }
  for (const res of clients) { try { res.end(); } catch (e) { /* ignore */ } }
  clients.clear();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (!runBuild()) process.exit(1);
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error('[dev] port ' + PORT + ' is in use — stop the other server or set PORT');
  else console.error('[dev] server error:', err.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log('[dev] SimpleEngine tutorial site: http://' + HOST + ':' + PORT + '/');
  console.log('[dev] editing content/ or assets/ rebuilds and live-reloads. Ctrl+C stops.');
});
