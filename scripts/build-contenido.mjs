// Genera las partes del sitio que se cargan desde el panel (/admin/,
// Sveltia CMS), a partir de los archivos JSON de content/:
//   - Novedades: novedades.html y el resumen de las 3 últimas en index.html
//   - Equipo: equipo.html (año actual, años anteriores, fundadoras y honoraries)
//   - Artículos académicos: articulos-academicos.html
// Solo reemplaza lo que está entre los marcadores <!-- ...:START --> y
// <!-- ...:END --> de cada página. Sin dependencias externas.
//
// Uso: node scripts/build-contenido.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

const NEW_TAB = '<span class="visually-hidden"> (se abre en una pestaña nueva)</span>';

// ---------- Utilidades ----------

function readEntries(dir) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full)
    .filter((f) => f.endsWith(".json"))
    .map((f) => ({ _slug: f.replace(/\.json$/, ""), ...JSON.parse(fs.readFileSync(path.join(full, f), "utf8")) }));
}

function readJSON(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function str(v) {
  return String(v ?? "").trim();
}

function linkify(escapedText) {
  return escapedText.replace(/(https?:\/\/[^\s<]+)/g, (match) => {
    let trail = "";
    while (match.length && /[.,;:!?)\]"']/.test(match[match.length - 1])) {
      trail = match[match.length - 1] + trail;
      match = match.slice(0, -1);
    }
    return `<a href="${match}" target="_blank" rel="noopener noreferrer">${match}${NEW_TAB}</a>${trail}`;
  });
}

function bodyToHtml(cuerpo) {
  const lines = cuerpo.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  const blocks = [];
  let currentList = null;
  for (const line of lines) {
    if (line.startsWith("- ")) {
      if (!currentList) { currentList = []; blocks.push({ type: "ul", items: currentList }); }
      currentList.push(line.slice(2).trim());
    } else {
      currentList = null;
      blocks.push({ type: "p", text: line });
    }
  }
  return blocks
    .map((b) => {
      if (b.type === "p") return `                  <p>${linkify(escapeHtml(b.text))}</p>`;
      const items = b.items.map((i) => `                    <li>${linkify(escapeHtml(i))}</li>`).join("\n");
      return `                  <ul>\n${items}\n                  </ul>`;
    })
    .join("\n");
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function spliceBetween(content, startMarker, endMarker, innerHtml, endIndent) {
  const re = new RegExp(escapeRegex(startMarker) + "[\\s\\S]*?" + escapeRegex(endMarker));
  if (!re.test(content)) {
    throw new Error(`No se encontró el marcador "${startMarker}" — revisar el HTML.`);
  }
  return content.replace(re, () => `${startMarker}\n${innerHtml}\n${endIndent}${endMarker}`);
}

function updateFile(file, replacements) {
  const p = path.join(ROOT, file);
  let content = fs.readFileSync(p, "utf8");
  for (const [start, end, html, indent] of replacements) {
    content = spliceBetween(content, start, end, html, indent);
  }
  fs.writeFileSync(p, content);
}

// El panel guarda las rutas como "/assets/...". En el HTML van sin la
// barra inicial, porque en GitHub Pages el sitio vive en una subcarpeta.
function localAsset(value, label) {
  const v = str(value);
  if (!v) return "";
  if (/^https?:\/\//i.test(v)) {
    console.warn(`${label}: "${v}" es un link externo, no un archivo subido desde el panel — se ignora.`);
    return "";
  }
  const rel = v.replace(/^\/+/, "");
  if (!fs.existsSync(path.join(ROOT, rel))) {
    console.warn(`${label}: no encontré el archivo ${rel} — se publica sin él.`);
    return "";
  }
  return rel;
}

function safeUrl(value, label) {
  const v = str(value);
  if (v && !/^https?:\/\//i.test(v)) {
    console.warn(`${label}: el link "${v}" no empieza con http:// o https:// — se publica sin ese link.`);
    return "";
  }
  return v;
}

// Ancho y alto de una imagen (JPEG, PNG, GIF, WebP) leyendo su cabecera,
// para poner width/height en el <img> y que la página no salte al cargar.
function imageSize(rel) {
  const b = fs.readFileSync(path.join(ROOT, rel));
  if (b[0] === 0x89 && b.toString("ascii", 1, 4) === "PNG") return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.toString("ascii", 0, 3) === "GIF") return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (chunk === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (chunk === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

function imgTag(rel, alt, indent) {
  const size = imageSize(rel);
  const dims = size ? ` width="${size.w}" height="${size.h}"` : "";
  return `${indent}<img class="about-figure" src="${rel}" alt="${escapeHtml(alt)}"${dims} loading="lazy">`;
}

// ---------- Novedades ----------

// Sin resumen cargado, la tarjeta del inicio usa el comienzo del texto
// completo. El CSS lo corta a 4 líneas; acá solo se evita meter el
// texto entero en el HTML.
function resumenDesdeCuerpo(cuerpo, max = 280) {
  const plano = cuerpo
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^- /, ""))
    .filter(Boolean)
    .join(" ");
  if (plano.length <= max) return plano;
  return plano.slice(0, plano.lastIndexOf(" ", max)) + "…";
}

function buildNovedades() {
  const items = [];
  for (const e of readEntries("content/novedades")) {
    const titulo = str(e.titulo);
    const m = str(e.fecha).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (!titulo || !m || !str(e.cuerpo)) {
      console.warn(`Novedad "${titulo || e._slug}" salteada: faltan datos obligatorios (título, fecha completa o texto).`);
      continue;
    }
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    const tipo = e.tipo === "noticia" ? "noticia" : "actividad";
    items.push({
      slug: e._slug,
      titulo,
      resumen: str(e.resumen) || resumenDesdeCuerpo(str(e.cuerpo)),
      cuerpo: str(e.cuerpo),
      tipo,
      year: y,
      sortKey: `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      fechaDisplay: `${d} de ${MESES[mo - 1]} de ${y}`,
      imagen: localAsset(e.imagen, `Novedad "${titulo}"`),
      imagen_alt: str(e.imagen_alt),
      link_texto: str(e.link_texto),
      link_url: safeUrl(e.link_url, `Novedad "${titulo}"`),
    });
  }

  if (items.length === 0) {
    throw new Error("No hay ninguna novedad completa. Aborto sin tocar el HTML para no vaciar el sitio.");
  }

  items.sort((a, b) => (a.sortKey < b.sortKey ? 1 : a.sortKey > b.sortKey ? -1 : 0));

  const tagLabel = (tipo) => (tipo === "noticia" ? "Noticia" : "Actividad");

  function renderArticle(item) {
    const mediaBlock = item.imagen
      ? `
                <a class="post-image-link" href="${item.imagen}">
                  <div class="news-card-media">
                    <img src="${item.imagen}" alt="${escapeHtml(item.imagen_alt)}" loading="lazy">
                  </div>
                  <span class="post-image-zoom-hint" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M11 8v6M8 11h6"/><path d="M21 21l-4.3-4.3"/></svg>
                  </span>
                  <span class="visually-hidden"> — Ver foto completa</span>
                </a>`
      : "";
    const linkBlock = item.link_url
      ? `\n                  <a class="news-card-link" href="${escapeHtml(item.link_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.link_texto || item.link_url)}${NEW_TAB} →</a>`
      : "";

    return `            <article class="news-card" id="${item.slug}" data-animate data-type="${item.tipo}">
              <div class="news-card-inner">${mediaBlock}
                <div class="news-card-body">
                  <span class="news-tag news-tag--${item.tipo}">${tagLabel(item.tipo)}</span>
                  <span class="news-date">${item.fechaDisplay}</span>
                  <h2>${escapeHtml(item.titulo)}</h2>
${bodyToHtml(item.cuerpo)}${linkBlock}
                </div>
              </div>
            </article>`;
  }

  function renderPreviewCard(item) {
    const mediaBlock = item.imagen
      ? `
            <div class="news-card-media">
              <img src="${item.imagen}" alt="${escapeHtml(item.imagen_alt)}" loading="lazy">
            </div>`
      : "";
    return `          <a class="news-card" href="novedades.html#${item.slug}" data-animate>${mediaBlock}
            <div class="news-card-body">
              <span class="news-tag news-tag--${item.tipo}">${tagLabel(item.tipo)}</span>
              <span class="news-date">${item.fechaDisplay}</span>
              <h3>${escapeHtml(item.titulo)}</h3>
              <p>${linkify(escapeHtml(item.resumen))}</p>
            </div>
          </a>`;
  }

  const years = [...new Set(items.map((it) => it.year))].sort((a, b) => b - a);

  const listaHtml = years
    .map((year) => {
      const articles = items.filter((it) => it.year === year).map(renderArticle).join("\n");
      return `          <p id="year-${year}" class="post-year-marker">${year}</p>\n          <div class="post-list">\n${articles}\n          </div>`;
    })
    .join("\n\n");

  const añosHtml = years.map((y) => `                <li><a href="#year-${y}">${y}</a></li>`).join("\n");
  const previewHtml = items.slice(0, 3).map(renderPreviewCard).join("\n");

  updateFile("novedades.html", [
    ["<!-- NOVEDADES:LISTA:START -->", "<!-- NOVEDADES:LISTA:END -->", listaHtml, "          "],
    ["<!-- NOVEDADES:AÑOS:START -->", "<!-- NOVEDADES:AÑOS:END -->", añosHtml, "                "],
  ]);
  updateFile("index.html", [
    ["<!-- NOVEDADES-PREVIEW:START -->", "<!-- NOVEDADES-PREVIEW:END -->", previewHtml, "          "],
  ]);

  console.log(`Novedades: ${items.length} publicadas (${years.join(", ")}).`);
}

// ---------- Equipo ----------

// Las listas largas van en columnas; las cortas, en una sola.
const COLUMNS_FROM = 16;

function memberList(nombres, indent) {
  const cls = nombres.length >= COLUMNS_FROM ? "member-list member-list--columns" : "member-list";
  const items = nombres.map((n) => `${indent}  <li>${escapeHtml(n)}</li>`).join("\n");
  return `${indent}<ul class="${cls}">\n${items}\n${indent}</ul>`;
}

function cleanGroups(grupos) {
  return (grupos || [])
    .map((g) => ({ nombre: str(g.nombre), integrantes: (g.integrantes || []).map(str).filter(Boolean) }))
    .filter((g) => g.nombre);
}

function buildEquipo() {
  const years = readEntries("content/equipo")
    .filter((e) => Number.isInteger(Number(e.anio)) && Number(e.anio) > 0)
    .map((e) => ({ anio: Number(e.anio), foto: localAsset(e.foto, `Equipo ${e.anio}`), grupos: cleanGroups(e.grupos) }))
    .sort((a, b) => b.anio - a.anio);

  if (years.length === 0) {
    throw new Error("No hay ningún año cargado en Equipo. Aborto sin tocar equipo.html.");
  }

  const [actual, ...anteriores] = years;

  const actualParts = [
    `        <div class="section-head" data-animate>\n          <h2>Equipo ${actual.anio}</h2>\n        </div>`,
  ];
  if (actual.foto) actualParts.push(imgTag(actual.foto, `Equipo CEDILIJ ${actual.anio}`, "        "));
  for (const g of actual.grupos) {
    const contenido = g.integrantes.length ? memberList(g.integrantes, "          ") : "          <p>(a completar)</p>";
    actualParts.push(`        <div class="member-group">\n          <h3>${escapeHtml(g.nombre)}</h3>\n${contenido}\n        </div>`);
  }

  const anterioresHtml = anteriores
    .map((y) => {
      const parts = [`            <h4>${y.anio}</h4>`];
      if (y.foto) parts.push(imgTag(y.foto, `Equipo CEDILIJ ${y.anio}`, "            "));
      for (const g of y.grupos.filter((g) => g.integrantes.length)) {
        parts.push(`            <span class="archive-list-label">${escapeHtml(g.nombre)}</span>`);
        parts.push(memberList(g.integrantes, "            "));
      }
      return `          <div class="archive-year">\n${parts.join("\n")}\n          </div>`;
    })
    .join("\n\n");

  const hist = readJSON("content/fundadoras-honoraries.json");
  const fundadorasHtml = (hist.fundadoras || []).map(str).filter(Boolean)
    .map((n) => `              <li>${escapeHtml(n)}</li>`).join("\n");
  const honorariesHtml = (hist.honoraries || [])
    .filter((h) => str(h.nombre))
    .map((h) => {
      const foto = localAsset(h.foto, `Honorarie "${h.nombre}"`);
      const nombre = escapeHtml(str(h.nombre));
      return foto
        ? `              <li><a class="post-image-link" href="${foto}" data-alt="${escapeHtml(str(h.foto_alt))}">${nombre}</a></li>`
        : `              <li>${nombre}</li>`;
    })
    .join("\n");

  updateFile("equipo.html", [
    ["<!-- EQUIPO:ACTUAL:START -->", "<!-- EQUIPO:ACTUAL:END -->", actualParts.join("\n"), "        "],
    ["<!-- EQUIPO:FUNDADORAS:START -->", "<!-- EQUIPO:FUNDADORAS:END -->", fundadorasHtml, "              "],
    ["<!-- EQUIPO:HONORARIES:START -->", "<!-- EQUIPO:HONORARIES:END -->", honorariesHtml, "              "],
    ["<!-- EQUIPO:ANTERIORES:START -->", "<!-- EQUIPO:ANTERIORES:END -->", anterioresHtml, "          "],
  ]);

  console.log(`Equipo: año actual ${actual.anio}, ${anteriores.length} años anteriores.`);
}

// ---------- Artículos académicos ----------

function buildArticulos() {
  const articulos = readEntries("content/articulos")
    .map((e) => ({
      autores: str(e.autores),
      anio: Number(e.anio),
      titulo: str(e.titulo),
      publicacion: str(e.publicacion),
      href: localAsset(e.archivo, `Artículo "${str(e.titulo)}"`) || safeUrl(e.enlace, `Artículo "${str(e.titulo)}"`),
    }))
    .filter((a) => {
      const ok = a.autores && a.titulo && Number.isInteger(a.anio);
      if (!ok) console.warn(`Artículo "${a.titulo || "(sin título)"}" salteado: faltan autores, año o título.`);
      return ok;
    })
    .sort((a, b) => a.anio - b.anio || a.autores.localeCompare(b.autores, "es") || a.titulo.localeCompare(b.titulo, "es"));

  const conPunto = (s) => (/[.?!…]$/.test(s) ? s : `${s}.`);

  const html = articulos
    .map((a) => {
      const texto = escapeHtml([`${a.autores}.`, `${a.anio}.`, conPunto(a.titulo), a.publicacion && conPunto(a.publicacion)].filter(Boolean).join(" "));
      return a.href
        ? `          <li><a href="${escapeHtml(a.href)}" target="_blank" rel="noopener noreferrer">${texto}${NEW_TAB}</a></li>`
        : `          <li>${texto}</li>`;
    })
    .join("\n");

  updateFile("articulos-academicos.html", [
    ["<!-- ARTICULOS:LISTA:START -->", "<!-- ARTICULOS:LISTA:END -->", html, "          "],
  ]);

  console.log(`Artículos académicos: ${articulos.length}.`);
}

try {
  buildNovedades();
  buildEquipo();
  buildArticulos();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
