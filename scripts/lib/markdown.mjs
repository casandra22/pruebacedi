// Conversor mínimo de Markdown a HTML para los textos con formato del
// panel (campos "richtext" de Sveltia, con la barra limitada a negrita,
// cursiva, link, listas e imagen). No pretende cubrir todo Markdown: solo
// lo que esos botones pueden producir. Sin dependencias externas.

const NEW_TAB = '<span class="visually-hidden"> (se abre en una pestaña nueva)</span>';

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Solo links http(s), mailto o a páginas del propio sitio; cualquier otra
// cosa (por ejemplo "javascript:") se publica como texto sin link.
function safeHref(href) {
  const h = href.trim();
  if (/^(https?:\/\/|mailto:)/i.test(h)) return h;
  if (/^[\w./#-]+$/.test(h) && !/^[a-z]+:/i.test(h)) return h;
  return "";
}

// opts.resolveHref(href) permite reemplazar direcciones especiales (por
// ejemplo "whatsapp" por el link al número de los Datos de contacto).
export function mdInline(text, opts = {}) {
  const tokens = [];
  const keep = (html) => `\u0000${tokens.push(html) - 1}\u0000`;
  let s = String(text ?? "");

  // Caracteres escapados con barra invertida: se muestran tal cual.
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!>~|"'<])/g, (_, c) => keep(escapeHtml(c)));

  // Links [texto](dirección)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (m, label, href) => {
    const resolved = opts.resolveHref ? opts.resolveHref(href) : href;
    const url = safeHref(resolved);
    const inner = mdInline(label, { ...opts, noLinks: true });
    if (!url) return keep(inner);
    const external = /^https?:\/\//i.test(url);
    return keep(
      external
        ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${inner}${NEW_TAB}</a>`
        : `<a href="${escapeHtml(url)}">${inner}</a>`
    );
  });

  s = escapeHtml(s);
  s = s.replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, "$1<em>$2</em>");
  s = s.replace(/(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
}

// ![descripción](ruta "tamaño"): el título opcional es el tamaño elegido
// con el botón "Imagen" del panel (ver admin/editor-imagen.js).
const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/;
const LIST_ITEM = /^([-*+]|\d+[.)])\s+(.*)$/;

// opts.indent: sangría de cada bloque; opts.listClass: clase de <ul>/<ol>;
// opts.renderImage(src, alt, indent, tamaño): HTML de una imagen sola en su renglón.
export function mdToHtml(md, opts = {}) {
  const indent = opts.indent ?? "";
  const listClass = opts.listClass ? ` class="${opts.listClass}"` : "";
  const lines = String(md ?? "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let para = [];
  let list = null;

  const flushPara = () => {
    if (para.length) out.push(`${indent}<p>${para.map((l) => mdInline(l, opts)).join("<br>")}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) {
      const items = list.items.map((i) => `${indent}  <li>${mdInline(i, opts)}</li>`).join("\n");
      out.push(`${indent}<${list.tag}${listClass}>\n${items}\n${indent}</${list.tag}>`);
    }
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trim().replace(/\\$/, "");
    if (!line) {
      flushPara();
      flushList();
      continue;
    }
    const img = line.match(IMAGE_LINE);
    if (img) {
      flushPara();
      flushList();
      if (opts.renderImage) {
        const html = opts.renderImage(img[2], img[1], indent, img[3] || "");
        if (html) out.push(html);
      }
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      flushPara();
      flushList();
      out.push(`${indent}<h3>${mdInline(heading[1], opts)}</h3>`);
      continue;
    }
    const item = line.match(LIST_ITEM);
    if (item && !para.length) {
      const tag = /^\d/.test(item[1]) ? "ol" : "ul";
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      list.items.push(item[2]);
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return out.join("\n");
}
