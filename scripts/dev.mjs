// Para probar el panel en la compu, sin cuentas ni inicio de sesión:
// sirve el sitio en http://localhost:8080 y regenera las páginas cada vez
// que cambia algo en content/.
//
// Uso: node scripts/dev.mjs
// Después, en Chrome o Edge: http://localhost:8080/admin/ →
// "Trabajar con un repositorio local" → elegir la carpeta del sitio.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.PORT) || 8080;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".yml": "text/yaml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".ico": "image/x-icon",
};

http
  .createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split("?")[0]);
    if (rel.endsWith("/")) rel += "index.html";
    const full = path.join(ROOT, rel);
    if (!full.startsWith(ROOT + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(full, (err, data) => {
      if (err) {
        res.writeHead(404).end("No encontrado");
        return;
      }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(full)] || "application/octet-stream", "Cache-Control": "no-store" });
      res.end(data);
    });
  })
  .listen(PORT, () => {
    console.log(`Sitio: http://localhost:${PORT}/`);
    console.log(`Panel: http://localhost:${PORT}/admin/  (abrir en Chrome o Edge)`);
  });

let timer = null;
fs.watch(path.join(ROOT, "content"), { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log("\nCambió el contenido, regenerando las páginas…");
    spawnSync(process.execPath, [path.join(ROOT, "scripts", "sync-partials.mjs")], { stdio: "ignore" });
    spawnSync(process.execPath, [path.join(ROOT, "scripts", "build-contenido.mjs")], { stdio: "inherit" });
  }, 400);
});
