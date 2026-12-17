// Alleen voor lokaal testen: serveert de map public/, precies zoals Netlify dat
// doet. Er draait hier geen spellogica meer; die zit in public/host.js en loopt
// in de browser van de organisator.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { iceServers } from "./netlify/functions/ice.mjs";

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const PORT = Number(process.env.PORT || 3000);
const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".map": "application/json"
};

http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  // Dezelfde TURN-function als op Netlify. Zonder de twee CLOUDFLARE_-variabelen
  // geeft hij 503 en valt de browser terug op alleen STUN.
  if (url.pathname === "/api/ice") {
    iceServers()
      .then(({ status, body }) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body)); })
      .catch(() => { res.writeHead(502).end("{}"); });
    return;
  }
  const file = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "");
  const full = path.resolve(publicDir, file);
  if (!full.startsWith(publicDir + path.sep)) { res.writeHead(403).end("Forbidden"); return; }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404).end("Not found"); return; }
    res.writeHead(200, { "content-type": types[path.extname(full)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(data);
  });
}).listen(PORT, () => console.log(`Typebattle draait op http://localhost:${PORT}`));
