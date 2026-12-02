// Botón "Imagen" del editor de texto del panel: la foto, su descripción y
// un tamaño a elegir (como en Blogger). Se guarda como imagen de Markdown,
// con el tamaño como título: ![descripción](/assets/img/foto.jpg "grande").
// Sin título = tamaño pequeño, así las fotos cargadas antes siguen igual.
// scripts/lib/markdown.mjs lo convierte en <img class="about-figure ...">.

var TAMANOS = [
  { label: "Pequeño", value: "pequeno" },
  { label: "Mediano", value: "mediano" },
  { label: "Grande (todo el ancho)", value: "grande" },
  { label: "Tamaño original", value: "original" },
];

CMS.registerEditorComponent({
  id: "imagen",
  label: "Imagen",
  icon: "image",
  fields: [
    { name: "src", label: "Imagen", widget: "image" },
    {
      name: "alt",
      label: "Descripción de la imagen",
      widget: "string",
      required: false,
      hint: "Para quienes no pueden ver la imagen: contá qué se ve en ella. Máximo 150 caracteres.",
    },
    { name: "tamano", label: "Tamaño", widget: "select", options: TAMANOS, default: "pequeno" },
  ],
  pattern: /^!\[(?<alt>[^\]]*)\]\((?<src>[^)\s]+)(?:\s+"(?<tamano>[^"]*)")?\)$/m,
  fromBlock: function (match) {
    var g = match.groups || {};
    var tamano = (g.tamano || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    var valido = TAMANOS.some(function (t) { return t.value === tamano; });
    return { src: g.src || "", alt: g.alt || "", tamano: valido ? tamano : "pequeno" };
  },
  toBlock: function (data) {
    data = data || {};
    var src = String(data.src || "").replace(/ /g, "%20");
    if (!src) return "";
    var alt = String(data.alt || "").replace(/[[\]]/g, "");
    var tamano = data.tamano && data.tamano !== "pequeno" ? ' "' + data.tamano + '"' : "";
    return "![" + alt + "](" + src + tamano + ")";
  },
  toPreview: function (data) {
    data = data || {};
    return data.src ? '<img src="' + data.src + '" alt="' + String(data.alt || "").replace(/"/g, "&quot;") + '" style="max-width:100%">' : "";
  },
});
