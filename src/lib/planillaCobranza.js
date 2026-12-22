// CRUCE DE LA PLANILLA DE DEUDORES CON LOS COBROS DEL MES (puro, se prueba en
// qa/casos/cobranza-unificada.test.mjs). Por RUT, nunca por nombre: «E.I.R.L» y
// «EIRL» no se escriben igual, y un nombre mal pareado marca al equivocado.
const soloRut = (v) => String(v || '').replace(/[.\-\s]/g, '').toUpperCase();

/**
 * filas: las de la planilla · cobros: los del mes (con rut y folio).
 * → { totalPlanilla, ruts, deben, sinCobro: [{ rut, nombre }] }
 *   ruts  = TODOS los de la planilla: son los que NO se pueden dar por pagados,
 *           aparezcan o no entre los cobros del mes.
 *   deben = las facturas del mes que son de esos RUT.
 * Lanza si la planilla viene vacía o sin una columna de RUT.
 */
export const cruzarPlanilla = (filas = [], cobros = []) => {
  if (!filas.length) throw new Error('La planilla está vacía.');
  const columnas = Object.keys(filas[0]);
  const colRut = columnas.find((c) => /rut/i.test(c));
  if (!colRut) throw new Error(`La planilla no tiene una columna de RUT. Trae: ${columnas.join(', ')}`);
  const colNombre = columnas.find((c) => /raz[oó]n|nombre|empresa/i.test(c));
  const planilla = new Map();
  for (const f of filas) {
    const r = soloRut(f[colRut]);
    if (r.length > 2) planilla.set(r, colNombre ? String(f[colNombre] || '').trim() : '');
  }
  if (!planilla.size) throw new Error('La columna del RUT está vacía.');
  const deben = cobros.filter((c) => c.folio && planilla.has(soloRut(c.rut)));
  const vistos = new Set(deben.map((c) => soloRut(c.rut)));
  return {
    totalPlanilla: planilla.size, ruts: [...planilla.keys()], deben,
    sinCobro: [...planilla].filter(([r]) => !vistos.has(r)).map(([rut, nombre]) => ({ rut, nombre })),
  };
};
