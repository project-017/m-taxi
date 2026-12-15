// Lokal ishga tushirish: Vercel muhitiga o'xshash (statik fayllar + /api funksiyalar)
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... ADMIN_PASSWORD=... npm run dev
// .env fayli bo'lsa, undagi qiymatlar ham o'qiladi.
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
try {
  for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}

const PORT = process.env.PORT || 3000;
const pub = path.join(root, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

function enhance(req, res, query) {
  req.query = query;
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => { if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); return res; };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  let p = url.pathname;

  // Lokal sinov: Supabase REST so'rovlarini PostgREST'ga uzatish (LOCAL_POSTGREST=http://127.0.0.1:3002)
  if (process.env.LOCAL_POSTGREST && p.startsWith('/rest/v1/')) {
    const chunks = []; for await (const ch of req) chunks.push(ch);
    const target = process.env.LOCAL_POSTGREST + req.url.replace('/rest/v1', '');
    const headers = { ...req.headers }; delete headers.host; delete headers['content-length'];
    const r = await fetch(target, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    res.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !['content-encoding', 'transfer-encoding', 'content-length'].includes(k))));
    return res.end(Buffer.from(await r.arrayBuffer()));
  }

  if (p.startsWith('/api/')) {
    const m = p.match(/^\/api\/(admin|driver|app)(\/.*)?$/);
    const name = m ? m[1] : p.slice(5).replace(/\/$/, '');
    const file = path.join(root, 'api', name + '.js');
    if (!/^[a-z]+$/.test(name) || !fs.existsSync(file)) { res.statusCode = 404; return res.end('Not found'); }
    const query = Object.fromEntries(url.searchParams);
    if (m && m[2]) query.path = m[2].slice(1);
    const chunks = []; for await (const ch of req) chunks.push(ch);
    const raw = Buffer.concat(chunks).toString();
    enhance(req, res, query);
    try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = raw; }
    return require(file)(req, res);
  }

  // cleanUrls: /admin → public/admin/index.html, /driver/ → public/driver/index.html
  let file = path.join(pub, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(pub)) { res.statusCode = 403; return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  else if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
  if (!fs.existsSync(file)) { res.statusCode = 404; return res.end('Topilmadi'); }
  res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`m-taxi: http://localhost:${PORT}  (admin: /admin, haydovchi: /driver)`));
