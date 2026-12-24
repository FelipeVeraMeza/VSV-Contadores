// La «foto» de los correos de cobranza SIN tarjeta inscrita (requisito 92 del
// cobro automático, 23-12-2026): con todo apagado tienen que salir idénticos.
// Se sacó ANTES de agregar «Pagar con tarjeta». Volver a sacarla solo si el
// texto de los correos cambia a propósito:  node qa/generar-foto-correos-cobranza.mjs
import { writeFileSync } from 'node:fs';
import { fotoCorreos } from './fotoCorreosCobranza.mjs';

writeFileSync(new URL('./fixtures/correos-cobranza-sin-tarjeta.json', import.meta.url), `${JSON.stringify(await fotoCorreos(), null, 1)}\n`);
console.log('Foto guardada en qa/fixtures/correos-cobranza-sin-tarjeta.json');
process.exit(0);
