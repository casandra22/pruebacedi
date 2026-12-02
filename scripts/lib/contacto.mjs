// Datos de contacto (ficha "Datos de contacto" del panel, guardada en
// content/contacto.json). Los usan sync-partials.mjs (pie de página) y
// build-contenido.mjs (Contacto, Biblioteca, Servicios, Inicio).

import fs from "node:fs";
import path from "node:path";

export function loadContacto(root) {
  const c = JSON.parse(fs.readFileSync(path.join(root, "content", "contacto.json"), "utf8"));
  const s = (v) => String(v ?? "").trim();
  const horarios = (c.horarios || [])
    .map((h) => ({ dias: s(h.dias), horas: s(h.horas) }))
    .filter((h) => h.dias || h.horas);
  const data = {
    whatsapp: s(c.whatsapp),
    email: s(c.email),
    calle: s(c.calle),
    barrio: s(c.barrio),
    ciudad: s(c.ciudad),
    mapa_link: s(c.mapa_link),
    instagram: s(c.instagram),
    facebook: s(c.facebook),
    canal_whatsapp: s(c.canal_whatsapp),
    horarios,
  };
  // Solo los dígitos, como los pide wa.me: "+54 9 351 817-5972" -> "5493518175972".
  data.whatsappDigits = data.whatsapp.replace(/\D/g, "");
  data.direccion = [data.calle, data.barrio, data.ciudad].filter(Boolean).join(", ");
  data.mapaEmbed =
    "https://maps.google.com/maps?q=" +
    ["Cedilij", data.calle, data.ciudad]
      .filter(Boolean)
      .map((p) => encodeURIComponent(p).replace(/%20/g, "+"))
      .join(",+") +
    "&z=17&output=embed";
  // "Martes y jueves: 9:30 a 12:30 h…", una línea por franja.
  data.horariosLineas = horarios.map((h) => [h.dias, h.horas].filter(Boolean).join(": "));
  return data;
}
