import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY_BYTES = 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.csv': 'text/csv; charset=utf-8',
};

let liveSnapshot = null;
const sseClients = new Set();

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function broadcastSseEvent(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const reqPath = decodeURI((req.url || '/').split('?')[0]);

  // --- ローカルサーバー リアルタイム共有 API ---
  if (reqPath === '/api/live-state') {
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, available: true, snapshot: liveSnapshot });
      return;
    }
    if (req.method === 'POST') {
      try {
        const rawBody = await readRequestBody(req);
        const parsed = JSON.parse(rawBody || '{}');
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.teams)) {
          sendJson(res, 400, { ok: false, error: 'Invalid state payload' });
          return;
        }
        liveSnapshot = {
          teams: parsed.teams,
          tournament: parsed.tournament || null,
          stations: Array.isArray(parsed.stations) ? parsed.stations : (Array.isArray(parsed.settings?.stations) ? parsed.settings.stations : []),
          showFighter: parsed.showFighter !== undefined ? Boolean(parsed.showFighter) : parsed.settings?.showFighter !== false,
          activeView: parsed.activeView === 'tournament' ? 'tournament' : 'draft',
          updatedAt: Date.now(),
        };
        broadcastSseEvent('state', liveSnapshot);
        sendJson(res, 200, { ok: true, updatedAt: liveSnapshot.updatedAt });
      } catch (err) {
        if (err?.message === 'PAYLOAD_TOO_LARGE') {
          sendJson(res, 413, { ok: false, error: 'Payload too large' });
        } else {
          sendJson(res, 400, { ok: false, error: 'Malformed JSON' });
        }
      }
      return;
    }
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
    return;
  }

  if (reqPath === '/api/live-events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    if (liveSnapshot) {
      res.write(`event: state\ndata: ${JSON.stringify(liveSnapshot)}\n\n`);
    }
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // --- 静的ファイル配信 ---
  const safeRelPath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const filePath = path.resolve(__dirname, safeRelPath);
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`500 Server Error: ${err.code}`);
      }
    } else {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    }
  });
});

const heartbeatTimer = setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(': ping\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 25000);
heartbeatTimer.unref();

server.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`スマブラ3on3 チームドラフト サーバーが起動しました！`);
  console.log(`ブラウザまたはOBSブラウザソースで下記URLを開いてください:`);
  console.log(`URL: http://localhost:${PORT}`);
  console.log(`====================================================`);
});
