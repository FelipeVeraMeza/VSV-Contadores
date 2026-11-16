// PÍXEL DE META EN LA OFICINA VIRTUAL (16-11-2026)
// ----------------------------------------------------------------------------
// Las campañas de Meta (Ventas → Sitio web → Maximizar conversiones) necesitan
// ver el píxel en simple-pyme.cl/octopus/oficina-virtual. Eventos:
//   PageView          landing y «Contratar» (el código base, al cargar)
//   InitiateCheckout  al apretar «Pagar con Flow»
//   Purchase          cuando el servidor confirma el pago (una vez por solicitud)
//
// El código base NO va en index.html: lo pega scripts/armar-sitio.mjs solo en
// la copia de la oficina virtual. Así no corre en Octopus (la app interna) ni
// en local (npm run dev), y las pruebas no ensucian las campañas.
//
// EL TOKEN NO VA A META: /oficina-virtual/solicitud/:token lleva el acceso del
// cliente en la URL y el píxel le manda a Meta la URL completa. En esa ruta el
// código base no se carga. La compra se informa desde /meta-compra.html (sin
// token, en un iframe oculto y sin referrer), que también arma armar-sitio.mjs.
// ============================================================================

export const PIXEL_META_ID = '1424800861460419';

const CARGADOR = "!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');";

/** El <script> que va en el <head> de la oficina virtual (PageView). */
export function codigoBasePixel() {
  return `<script>
\t\t\t(function () {
\t\t\t\t// La solicitud lleva el acceso del cliente en la URL: no se manda a Meta.
\t\t\t\tif (/\\/solicitud\\//.test(location.pathname)) return;
\t\t\t\t${CARGADOR}
\t\t\t\tfbq('init', '${PIXEL_META_ID}');
\t\t\t\tfbq('track', 'PageView');
\t\t\t})();
\t\t</script>`;
}

/** /meta-compra.html: informa la compra con lo que trae la URL (?id, ?v, ?plan). */
export function paginaCompra() {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="robots" content="noindex, nofollow" />
<meta name="referrer" content="no-referrer" />
<title>Simple Pyme</title>
<script>
(function () {
  var q = new URLSearchParams(location.search);
  var id = q.get('id'), valor = Number(q.get('v')), plan = q.get('plan');
  if (!id || !(valor > 0)) return;
  ${CARGADOR}
  fbq('init', '${PIXEL_META_ID}');
  fbq('track', 'Purchase',
    { value: valor, currency: 'CLP', content_name: 'Oficina virtual', content_type: 'product', content_ids: plan ? [plan] : [] },
    { eventID: 'ov-compra-' + id });
})();
</script>
</head>
<body></body>
</html>
`;
}

// ---------------------------------------------------------------------------
// EN LA APP (navegador)
// ---------------------------------------------------------------------------

/** Manda un evento si el píxel está cargado; si no (local, Octopus), nada. */
export function eventoMeta(nombre, datos) {
  try { if (typeof window !== 'undefined' && typeof window.fbq === 'function') window.fbq('track', nombre, datos || {}); } catch { /* el píxel nunca rompe la página */ }
}

export const pixelActivo = () => typeof window !== 'undefined' && typeof window.fbq === 'function';

const CLAVE_COMPRAS = 'ov_meta_compras';

/**
 * Informa a Meta la compra de una solicitud pagada, una sola vez por navegador
 * (y Meta descarta duplicados por eventID si el cliente abre el enlace en otro).
 * Solo en producción: en local no existe /meta-compra.html.
 */
export function informarCompraMeta({ codigo, monto, plan }) {
  if (!import.meta.env.PROD || !codigo || !(Number(monto) > 0)) return;
  let hechas = [];
  try { hechas = JSON.parse(localStorage.getItem(CLAVE_COMPRAS) || '[]'); } catch { hechas = []; }
  if (hechas.includes(codigo)) return;
  const f = document.createElement('iframe');
  const q = new URLSearchParams({ id: codigo, v: String(Math.round(Number(monto))) });
  if (plan) q.set('plan', plan);
  f.src = `/meta-compra.html?${q}`;
  f.referrerPolicy = 'no-referrer';
  f.setAttribute('aria-hidden', 'true');
  f.tabIndex = -1;
  f.style.cssText = 'position:absolute;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(f);
  try { localStorage.setItem(CLAVE_COMPRAS, JSON.stringify([...hechas, codigo].slice(-20))); } catch { /* sin almacenamiento: Meta deduplica por eventID */ }
}
