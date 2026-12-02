// Genera las partes del sitio que se cargan desde el panel (/admin/,
// Sveltia CMS), a partir de los archivos JSON de content/:
//   - Novedades: novedades.html y el resumen de las 3 últimas en index.html
//   - Equipo: equipo.html (año actual, años anteriores, fundadoras y honoraries)
//   - Artículos académicos: articulos-academicos.html
//   - Servicios: servicios.html (tarjetas, ventanas de "Más información" y filtros)
//   - Datos de contacto: contacto.html, el "¿Dónde y cuándo?" de
//     biblioteca.html, las redes y los datos estructurados de index.html
//     (el pie de página lo arma sync-partials.mjs con los mismos datos)
//   - Páginas (content/paginas/): Presentación (quienes-somos.html),
//     Nuestra historia, Distinciones, Publicaciones especiales y los pasos
//     para asociarse de biblioteca.html
// Solo reemplaza lo que está entre los marcadores <!-- ...:START --> y
// <!-- ...:END --> de cada página. Sin dependencias externas.
//
// Uso: node scripts/build-contenido.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadContacto } from "./lib/contacto.mjs";
import { mdToHtml, mdInline } from "./lib/markdown.mjs";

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

function bodyToHtml(cuerpo, indent = "                  ") {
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
      if (b.type === "p") return `${indent}<p>${linkify(escapeHtml(b.text))}</p>`;
      const items = b.items.map((i) => `${indent}  <li>${linkify(escapeHtml(i))}</li>`).join("\n");
      return `${indent}<ul>\n${items}\n${indent}</ul>`;
    })
    .join("\n");
}

function slugify(s) {
  return String(s)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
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
  // El panel puede guardar el nombre codificado ("ejemplo%20im%C3%A1genes.png"
  // para "ejemplo imágenes.png"): se busca el archivo con el nombre real y en
  // el HTML va codificado, que es como lo piden los navegadores.
  const file = decodePath(v.replace(/^\/+/, ""));
  if (!fs.existsSync(path.join(ROOT, file))) {
    console.warn(`${label}: no encontré el archivo ${file} — se publica sin él.`);
    return "";
  }
  return encodeURI(file);
}

function decodePath(p) {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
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
  const b = fs.readFileSync(path.join(ROOT, decodePath(rel)));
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

// tamano: "mediano", "grande" u "original" (lo elegido en el botón "Imagen"
// del panel); cualquier otro valor, o vacío, es el tamaño pequeño de siempre.
const TAMANOS_IMAGEN = ["mediano", "grande", "original"];

function imgTag(rel, alt, indent, tamano = "") {
  const size = imageSize(rel);
  const dims = size ? ` width="${size.w}" height="${size.h}"` : "";
  const t = str(tamano).normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const cls = TAMANOS_IMAGEN.includes(t) ? ` about-figure--${t}` : "";
  return `${indent}<img class="about-figure${cls}" src="${rel}" alt="${escapeHtml(alt)}"${dims} loading="lazy">`;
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
  const honorariesHtml = (hist.honoraries || []).map(str).filter(Boolean)
    .map((n) => `              <li>${escapeHtml(n)}</li>`).join("\n");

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

// ---------- Servicios ----------

// Mismo orden que las opciones de admin/config.yml: define el orden de
// las categorías en la página y de las casillas de los filtros.
const CATEGORIAS = ["Especiales", "Talleres", "Capacitaciones", "Consultoría y asistencia técnica", "Muestras itinerantes"];
const NIVELES = ["Nivel inicial", "Primaria", "Secundaria", "Docentes y mediadores"];
const DONDES = ["En CEDILIJ", "En tu institución"];

const ICON_CAMARA =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.5"/><path d="M8 5l1.5-2h5L16 5"/></svg>';
const ICON_PERSONAS =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 9c1.7 0 3-1.3 3-3s-1.3-3-3-3"/><path d="M21 20c0-2.8-2-5.1-4.7-5.8"/></svg>';
const ICON_RELOJ =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>';
const ICON_LUGAR =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 21s7-6.1 7-11a7 7 0 0 0-14 0c0 4.9 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>';
const ICON_WHATSAPP =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';
const ICON_MAIL =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';

// "En CEDILIJ" + "En tu institución" -> "En CEDILIJ o en tu institución"
function dondeTexto(dondes) {
  return dondes.map((d, i) => (i ? d.charAt(0).toLowerCase() + d.slice(1) : d)).join(" o ");
}

function canonical(values, order) {
  const set = new Set((values || []).map(str));
  return order.filter((v) => set.has(v));
}

function buildServicios() {
  const contacto = loadContacto(ROOT);
  const servicios = readEntries("content/servicios")
    .map((e) => ({
      id: e._slug,
      titulo: str(e.titulo),
      categoria: str(e.categoria),
      niveles: canonical(e.niveles, NIVELES),
      paraQuien: str(e.para_quien) || "A confirmar",
      donde: canonical(e.donde, DONDES),
      duracion: str(e.duracion),
      resumen: str(e.resumen),
      descripcion: str(e.descripcion),
      fotos: (e.fotos || [])
        .map((f) => ({ src: localAsset(f.foto, `Servicio "${str(e.titulo)}"`), alt: str(f.alt) }))
        .filter((f) => f.src),
      orden: Number.isFinite(Number(e.orden)) && str(e.orden) !== "" ? Number(e.orden) : Infinity,
    }))
    .filter((s) => {
      const ok = s.titulo && CATEGORIAS.includes(s.categoria) && s.donde.length && s.resumen;
      if (!ok) console.warn(`Servicio "${s.titulo || s.id}" salteado: faltan título, categoría, dónde o resumen.`);
      return ok;
    })
    .sort(
      (a, b) =>
        CATEGORIAS.indexOf(a.categoria) - CATEGORIAS.indexOf(b.categoria) ||
        a.orden - b.orden ||
        a.titulo.localeCompare(b.titulo, "es")
    );

  if (servicios.length === 0) {
    throw new Error("No hay ningún servicio completo. Aborto sin tocar servicios.html.");
  }

  const consultaTexto = (s) => `Hola! Quiero consultar por la propuesta "${s.titulo}".`;
  const waHref = (s) =>
    contacto.whatsappDigits ? `https://wa.me/${contacto.whatsappDigits}?text=${encodeURIComponent(consultaTexto(s))}` : "";
  const mailHref = (s) =>
    contacto.email
      ? `mailto:${contacto.email}?subject=${encodeURIComponent(`Consulta: ${s.titulo}`)}&body=${encodeURIComponent(consultaTexto(s))}`
      : "";
  const metaLi = (icon, label, value) =>
    `              <li>${icon}<span><strong>${label}:</strong> ${escapeHtml(value)}</span></li>`;
  const NEW_TAB_TEXT = NEW_TAB;

  const tarjetas = servicios
    .map((s) => {
      const media = s.fotos.length
        ? `            <div class="service-card-media">
              <img src="${s.fotos[0].src}" alt="${escapeHtml(s.fotos[0].alt)}" loading="lazy">
            </div>`
        : `            <div class="service-card-media pillar-media--placeholder" aria-hidden="true">
              ${ICON_CAMARA}
              <span>Foto: ${escapeHtml(s.titulo)}</span>
            </div>`;
      const consultar = waHref(s)
        ? `\n                <a class="btn btn-primary" href="${waHref(s)}" target="_blank" rel="noopener noreferrer">Consultar${NEW_TAB_TEXT}</a>`
        : "";
      return `          <article class="service-card" data-categoria="${escapeHtml(s.categoria)}" data-nivel="${escapeHtml(s.niveles.join("|"))}" data-donde="${escapeHtml(s.donde.join("|"))}" data-animate>
${media}
            <div class="service-card-body">
              <span class="news-tag">${escapeHtml(s.categoria)}</span>
              <h3>${escapeHtml(s.titulo)}</h3>
              <ul class="service-card-meta">
${metaLi(ICON_PERSONAS, "Para quién", s.paraQuien)}
${metaLi(ICON_LUGAR, "Dónde", dondeTexto(s.donde))}
              </ul>
              <p class="service-card-resumen">${escapeHtml(s.resumen)}</p>
              <div class="service-card-actions">
                <button type="button" class="btn btn-outline" data-open-dialog="dialog-${s.id}">Más información</button>${consultar}
              </div>
            </div>
          </article>`;
    })
    .join("\n\n");

  const ventanas = servicios
    .map((s) => {
      const placeholder = (n) =>
        `      <div class="pillar-media--placeholder" aria-hidden="true">${ICON_CAMARA}<span>Foto ${n}</span></div>`;
      const media = s.fotos.length
        ? s.fotos.map((f) => `      <img src="${f.src}" alt="${escapeHtml(f.alt)}" loading="lazy">`).join("\n")
        : `${placeholder(1)}\n${placeholder(2)}`;
      const meta = [metaLi(ICON_PERSONAS, "Para quién", s.paraQuien)];
      if (s.duracion) meta.push(metaLi(ICON_RELOJ, "Duración", s.duracion));
      meta.push(metaLi(ICON_LUGAR, "Dónde", dondeTexto(s.donde)));
      const acciones = [];
      if (waHref(s)) {
        acciones.push(`        <a class="btn btn-primary" href="${waHref(s)}" target="_blank" rel="noopener noreferrer">Consultar por WhatsApp${NEW_TAB_TEXT}</a>`);
      }
      if (mailHref(s)) acciones.push(`        <a class="btn btn-outline" href="${mailHref(s)}">Escribir un mail</a>`);
      return `  <dialog class="service-dialog" id="dialog-${s.id}" aria-label="${escapeHtml(s.titulo)}">
    <button class="lightbox-close" type="button" aria-label="Cerrar">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
    </button>
    <div class="service-dialog-scroll">
    <div class="service-dialog-media">
${media}
    </div>
    <div class="service-dialog-body">
      <h2>${escapeHtml(s.titulo)}</h2>
      <ul class="service-card-meta">
${meta.join("\n")}
      </ul>
${bodyToHtml(s.descripcion, "      ")}
      <div class="service-dialog-actions">
${acciones.join("\n")}
      </div>
    </div>
    </div>
  </dialog>`;
    })
    .join("\n\n");

  const grupo = (titulo, prefijo, attr, valores) =>
    `                <div class="service-filter-group">
                  <h3>${titulo}</h3>
                  <ul>
${valores
  .map((v) => `              <li><input type="checkbox" id="filtro-${prefijo}-${slugify(v)}" data-filter-${attr}="${escapeHtml(v)}"><label for="filtro-${prefijo}-${slugify(v)}">${escapeHtml(v)}</label></li>`)
  .join("\n")}
                  </ul>
                </div>`;
  const usados = (key, order) => order.filter((v) => servicios.some((s) => [].concat(s[key]).includes(v)));
  const filtros = [
    grupo("Categoría", "cat", "categoria", usados("categoria", CATEGORIAS)),
    grupo("Nivel / público", "nivel", "nivel", usados("niveles", NIVELES)),
    grupo("Dónde", "donde", "donde", usados("donde", DONDES)),
  ].join("\n");

  updateFile("servicios.html", [
    ["<!-- SERVICIOS:FILTROS:START -->", "<!-- SERVICIOS:FILTROS:END -->", filtros, "                "],
    ["<!-- SERVICIOS:TARJETAS:START -->", "<!-- SERVICIOS:TARJETAS:END -->", tarjetas, "          "],
    ["<!-- SERVICIOS:VENTANAS:START -->", "<!-- SERVICIOS:VENTANAS:END -->", ventanas, "  "],
  ]);

  console.log(`Servicios: ${servicios.length}.`);
}

// ---------- Datos de contacto ----------

function buildContacto() {
  const c = loadContacto(ROOT);

  const metodos = [];
  if (c.whatsappDigits) {
    metodos.push(`          <a class="btn btn-primary" href="https://wa.me/${c.whatsappDigits}" target="_blank" rel="noopener noreferrer">
            ${ICON_WHATSAPP}
            WhatsApp${NEW_TAB}
          </a>`);
  }
  if (c.email) {
    metodos.push(`          <a class="btn btn-primary" href="mailto:${escapeHtml(c.email)}">
            ${ICON_MAIL}
            ${escapeHtml(c.email)}
          </a>`);
  }

  const mapaLink = c.mapa_link
    ? `\n            <a class="footer-map-link" href="${escapeHtml(c.mapa_link)}" target="_blank" rel="noopener noreferrer">Ver mapa más grande${NEW_TAB}</a>`
    : "";
  const visitanos = `          <li data-animate>
            <div>
              <strong>Dirección</strong>
              <span>${escapeHtml(c.direccion)}</span>
            </div>
            <div class="footer-map">
              <iframe class="footer-map-embed" src="${escapeHtml(c.mapaEmbed)}" title="Mapa: CEDILIJ, ${escapeHtml(c.direccion)}" loading="lazy"></iframe>
            </div>${mapaLink}
          </li>
          <li data-animate>
            <div>
              <strong>Horarios de atención</strong>
              <span>${c.horariosLineas.map(escapeHtml).join(".<br>")}${c.horariosLineas.length ? "." : ""}</span>
            </div>
          </li>`;

  const biblioteca = `              <p>${escapeHtml([`En ${c.direccion}`, ...c.horariosLineas].join(". "))}.</p>`;

  const redes = [
    [c.instagram, "Instagram"],
    [c.canal_whatsapp, "Canal de WhatsApp"],
    [c.facebook, "Facebook"],
  ]
    .filter(([url]) => url)
    .map(([url, label]) => `            <a class="btn btn-primary" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}${NEW_TAB}</a>`)
    .join("\n");

  // Datos para buscadores (schema.org). Los horarios quedan afuera: se
  // cargan como texto libre y no se pueden traducir de forma confiable
  // al formato estructurado; mejor no declarar un horario equivocado.
  const ld = {
    "@context": "https://schema.org",
    "@type": "Library",
    name: "CEDILIJ",
    alternateName: "Centro de Difusión e Investigación de Literatura Infantil y Juvenil",
    description:
      "CEDILIJ es una organización que promueve, investiga y difunde la literatura infantil y juvenil desde Córdoba, Argentina, con talleres y actividades varias y una biblioteca y sala de lectura abiertas a toda la comunidad.",
    url: "https://cedilij.com.ar/",
    logo: "https://cedilij.com.ar/assets/img/logo-cedilij.png",
    image: "https://cedilij.com.ar/assets/img/og-image.jpg",
  };
  if (c.email) ld.email = c.email;
  if (c.whatsappDigits) ld.telephone = `+${c.whatsappDigits}`;
  ld.address = {
    "@type": "PostalAddress",
    streetAddress: [c.calle, c.barrio].filter(Boolean).join(", "),
    addressLocality: c.ciudad,
    addressRegion: "Córdoba",
    addressCountry: "AR",
  };
  const sameAs = [c.instagram, c.facebook].filter(Boolean);
  if (sameAs.length) ld.sameAs = sameAs;
  const ldJson = JSON.stringify(ld, null, 2)
    .split("\n")
    .map((l) => `  ${l}`)
    .join("\n")
    .replace(/</g, "\\u003c");
  const ldHtml = `  <script type="application/ld+json">\n${ldJson}\n  </script>`;

  updateFile("contacto.html", [
    ["<!-- CONTACTO:METODOS:START -->", "<!-- CONTACTO:METODOS:END -->", metodos.join("\n"), "          "],
    ["<!-- CONTACTO:VISITANOS:START -->", "<!-- CONTACTO:VISITANOS:END -->", visitanos, "          "],
  ]);
  updateFile("biblioteca.html", [
    ["<!-- CONTACTO:BIBLIOTECA:START -->", "<!-- CONTACTO:BIBLIOTECA:END -->", biblioteca, "              "],
  ]);
  updateFile("index.html", [
    ["<!-- CONTACTO:REDES:START -->", "<!-- CONTACTO:REDES:END -->", redes, "            "],
    ["<!-- CONTACTO:DATOS-ESTRUCTURADOS:START -->", "<!-- CONTACTO:DATOS-ESTRUCTURADOS:END -->", ldHtml, "  "],
  ]);

  console.log("Datos de contacto: aplicados en Contacto, Biblioteca e Inicio.");
}

// ---------- Páginas (textos y listas de content/paginas/) ----------

function readPagina(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "content", "paginas", `${name}.json`), "utf8"));
}

// Opciones comunes para los textos con formato: imágenes con el mismo
// tratamiento que el resto del sitio y "whatsapp" como dirección de link
// apunta al número de los Datos de contacto.
function mdOptions(label, extra = {}) {
  const contacto = loadContacto(ROOT);
  return {
    resolveHref: (href) =>
      href.trim().toLowerCase() === "whatsapp" && contacto.whatsappDigits ? `https://wa.me/${contacto.whatsappDigits}` : href,
    renderImage: (src, alt, indent, tamano) => {
      const rel = localAsset(src, label);
      return rel ? imgTag(rel, alt, indent, tamano) : "";
    },
    ...extra,
  };
}

function copeteHtml(copete) {
  return `        <p>${escapeHtml(str(copete))}</p>`;
}

const COPETE = ["<!-- PAGINA:COPETE:START -->", "<!-- PAGINA:COPETE:END -->"];

// Secciones de texto (título opcional + texto con fotos), alternando el
// fondo crema y el fondo .section-alt como el resto del sitio.
function seccionesHtml(secciones, label) {
  return (secciones || [])
    .filter((s) => str(s.titulo) || str(s.texto))
    .map((s, i) => {
      const cls = i % 2 ? ' class="section-alt"' : "";
      const head = str(s.titulo)
        ? `        <div class="section-head">\n          <h2>${escapeHtml(str(s.titulo))}</h2>\n        </div>\n`
        : "";
      return `    <section${cls} data-animate>
      <div class="container">
${head}${mdToHtml(str(s.texto), mdOptions(label, { indent: "        " }))}
      </div>
    </section>`;
    })
    .join("\n\n");
}

function buildPresentacion() {
  const p = readPagina("presentacion");
  updateFile("quienes-somos.html", [
    [...COPETE, copeteHtml(p.copete), "        "],
    ["<!-- PRESENTACION:SECCIONES:START -->", "<!-- PRESENTACION:SECCIONES:END -->", seccionesHtml(p.secciones, "Presentación"), "    "],
  ]);
}

function buildHistoria() {
  const p = readPagina("nuestra-historia");
  updateFile("nuestra-historia.html", [
    [...COPETE, copeteHtml(p.copete), "        "],
    ["<!-- HISTORIA:SECCIONES:START -->", "<!-- HISTORIA:SECCIONES:END -->", seccionesHtml(p.secciones, "Nuestra historia"), "    "],
  ]);
}

// Ítem de lista con nombre en negrita y descripción (Distinciones y
// Publicaciones especiales), opcionalmente con fotos.
function infoItem(item, label, fotosHtml = "") {
  const desc = str(item.descripcion);
  const span = desc ? `\n              <span>${mdInline(desc, mdOptions(label))}</span>` : "";
  return `          <li data-animate>
            <div>
              <strong>${escapeHtml(str(item.nombre))}</strong>${span}
            </div>${fotosHtml}
          </li>`;
}

function buildDistinciones() {
  const p = readPagina("distinciones");
  const thumb = (f, indent, label) => {
    const rel = localAsset(f.foto, label);
    if (!rel) return "";
    const size = imageSize(rel);
    // Las fotos muy apaisadas (más de 3 veces más anchas que altas) van en
    // el formato ancho, para que no queden diminutas.
    const wide = size && size.w / size.h > 3 ? " distincion-thumb--wide" : "";
    const dims = size ? ` width="${size.w}" height="${size.h}"` : "";
    return `${indent}<img class="distincion-thumb${wide}" src="${rel}" alt="${escapeHtml(str(f.alt))}"${dims} loading="lazy">`;
  };
  const lista = (items) =>
    (items || [])
      .filter((d) => str(d.nombre))
      .map((d) => {
        const label = `Distinción "${str(d.nombre)}"`;
        const fotos = (d.fotos || []).filter((f) => str(f.foto));
        let fotosHtml = "";
        if (fotos.length === 1) {
          fotosHtml = `\n${thumb(fotos[0], "            ", label)}`;
        } else if (fotos.length > 1) {
          fotosHtml = `\n            <div class="distincion-thumb-row">\n${fotos.map((f) => thumb(f, "              ", label)).filter(Boolean).join("\n")}\n            </div>`;
        }
        return infoItem(d, label, fotosHtml.trim() ? fotosHtml : "");
      })
      .join("\n");
  updateFile("distinciones.html", [
    [...COPETE, copeteHtml(p.copete), "        "],
    ["<!-- DISTINCIONES:NACIONALES:START -->", "<!-- DISTINCIONES:NACIONALES:END -->", lista(p.nacionales), "          "],
    ["<!-- DISTINCIONES:INTERNACIONALES:START -->", "<!-- DISTINCIONES:INTERNACIONALES:END -->", lista(p.internacionales), "          "],
  ]);
}

function buildPublicaciones() {
  const p = readPagina("publicaciones-especiales");
  const listas = {
    "EDICIONES-ESPECIALES": p.ediciones_especiales,
    "DOCUMENTOS-EVENTOS": p.documentos_eventos,
    "PROYECTOS-1": p.proyectos_1,
    "PROYECTOS-2": p.proyectos_2,
    "TALLERES-NINOS": p.talleres_ninos,
    "TALLERES-ADULTOS": p.talleres_adultos,
  };
  const reemplazos = [[...COPETE, copeteHtml(p.copete), "        "]];
  for (const [name, items] of Object.entries(listas)) {
    const html = (items || [])
      .filter((it) => str(it.nombre))
      .map((it) => infoItem(it, `Publicación "${str(it.nombre)}"`))
      .join("\n");
    reemplazos.push([`<!-- PUBLICACIONES:${name}:START -->`, `<!-- PUBLICACIONES:${name}:END -->`, html, "          "]);
  }
  updateFile("publicaciones-especiales.html", reemplazos);
}

const FAQ_ICONOS = {
  documento: `            <svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <path d="M6 8a1 1 0 0 1 1-1h6l4 4v9.5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1z" opacity="0.4"/>
              <path d="M9 4h6l4 4v12a1 1 0 0 1-1 1H10a1 1 0 0 1-1-1z"/>
              <path d="M15 4v4h4"/>
              <line x1="11.5" y1="12.5" x2="17" y2="12.5"/>
              <line x1="11.5" y1="15.5" x2="17" y2="15.5"/>
              <line x1="11.5" y1="18.5" x2="15" y2="18.5"/>
            </svg>`,
  pago: `            <svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <rect x="2.5" y="6" width="19" height="13" rx="2"/>
              <path d="M2.5 10h19"/>
              <rect x="15.5" y="11" width="6" height="4.5" rx="1"/>
              <circle cx="18" cy="13.25" r="0.6" fill="currentColor" stroke="none"/>
            </svg>`,
};

// Los pasos son fijos (en el panel solo se edita el texto), así que cada
// dibujo decorativo va siempre con el mismo paso.
const ICONO_POR_PASO = {
  "¿Qué documentación presento?": "documento",
  "¿Cómo pago?": "pago",
};

function buildPasosAsociarse() {
  const p = readPagina("pasos-asociarse");
  // El paso 1 ("¿Dónde y cuándo?") queda fijo en la página y se arma con
  // los Datos de contacto; estos siguen desde el 2.
  const html = (p.pasos || [])
    .filter((paso) => str(paso.titulo))
    .map((paso, i) => {
      const icono = FAQ_ICONOS[ICONO_POR_PASO[str(paso.titulo)]];
      const texto = mdToHtml(str(paso.texto), mdOptions(`Paso "${str(paso.titulo)}"`, { indent: "              ", listClass: "info-sublist" }));
      return `          <li class="faq-item${icono ? " faq-item--icon" : ""}" data-animate>
            <span class="faq-mark" aria-hidden="true">${i + 2}</span>
            <div class="faq-body">
              <h3>${escapeHtml(str(paso.titulo))}</h3>
${texto}
            </div>${icono ? `\n${icono}` : ""}
          </li>`;
    })
    .join("\n");
  updateFile("biblioteca.html", [["<!-- ASOCIARSE:PASOS:START -->", "<!-- ASOCIARSE:PASOS:END -->", html, "          "]]);
}

function buildPaginas() {
  buildPresentacion();
  buildHistoria();
  buildDistinciones();
  buildPublicaciones();
  buildPasosAsociarse();
  console.log("Páginas: Presentación, Nuestra historia, Distinciones, Publicaciones especiales y pasos para asociarse.");
}

try {
  buildNovedades();
  buildEquipo();
  buildArticulos();
  buildServicios();
  buildContacto();
  buildPaginas();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
