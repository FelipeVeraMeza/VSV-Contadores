// Convierte un entero a palabras en español (para la línea "SON: … PESOS").
// Ej: 425518 → "CUATROCIENTOS VEINTICINCO MIL QUINIENTOS DIECIOCHO".
//
// Ortografía (30-09-2026): salía «DIECISEIS», «VEINTIDOS», «UN MILLON» y
// «VEINTIUN MIL» en finiquitos y liquidaciones. Con tilde: DIECISÉIS,
// VEINTIDÓS, VEINTITRÉS, VEINTISÉIS, MILLÓN, y «VEINTIÚN» delante de MIL o
// MILLONES. La usan el finiquito (pantalla) y la liquidación (servidor).
export function numeroALetras(n) {
  n = Math.round(Math.abs(Number(n) || 0));
  if (n === 0) return 'CERO';
  const U = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE'];
  const VEINTI = ['', 'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
  const D = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
  const C = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];
  const centena = (x) => {
    if (x === 0) return '';
    if (x === 100) return 'CIEN';
    const c = Math.floor(x / 100), dd = x % 100, d = Math.floor(dd / 10), u = dd % 10;
    let r = c ? C[c] + ' ' : '';
    if (dd <= 20) r += U[dd];
    else if (dd < 30) r += VEINTI[u];
    else { r += D[d]; if (u) r += ' Y ' + U[u]; }
    return r.trim();
  };
  // Delante de MIL / MILLONES el «uno» se apocopa: UN, VEINTIÚN, TREINTA Y UN.
  const apocopar = (t) => t.replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN');
  const grupo = (x, sing, plur) => x === 1 ? sing : apocopar(centena(x)) + ' ' + plur;
  const millones = Math.floor(n / 1000000), miles = Math.floor((n % 1000000) / 1000), resto = n % 1000;
  let r = '';
  if (millones) r += grupo(millones, 'UN MILLÓN', 'MILLONES') + ' ';
  if (miles) r += grupo(miles, 'MIL', 'MIL') + ' ';
  if (resto) r += centena(resto);
  return r.trim();
}
