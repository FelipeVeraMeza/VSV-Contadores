// ============================================================================
// EL DETALLE DE NUESTROS HONORARIOS QUE LEE EL CLIENTE · 29-09-2026
//
// Se habla de NUESTROS honorarios (los de la oficina), en plural: «nuestros
// honorarios suben / bajan / se mantienen». Pedido de Felipe, 29-09-2026.
// ----------------------------------------------------------------------------
// La planilla mensual trae una nota INTERNA por cliente, por ejemplo:
//
//   «SUBE de $50.000 a $100.000 + IVA. Facturación: $23.924.718 ($10.000.000 a
//    $50.000.000). Contabilidad Executive: $100.000 + IVA. RRHH: sin …»
//
// Eso no se le puede mandar tal cual: habla de «contrato PENDIENTE», «valor de
// referencia según reglas actuales», «cobrables». Acá se convierte en un párrafo
// claro que va en el correo de la factura, para TODOS los clientes:
//
//   · SUBE / BAJA  → de cuánto a cuánto y por qué (tramo del movimiento,
//                    trabajadores, o corrección del cálculo)
//   · SE MANTIENE  → se mantiene, y el movimiento del mes
//   · contrato PENDIENTE → se mantiene y el movimiento solo como referencia, SIN
//                    tramo: decir «su tramo es el de $100.000» mientras se le
//                    cobran $50.000 es abrir una conversación que le toca a una
//                    persona, no a un correo automático
//   · de $0 a $X   → empieza a facturarse este servicio
//
// Nunca afirma algo que no calce con lo que se factura: si la nota dice «sube a
// $100.000» pero el neto es $50.000, se cae al texto de «se mantiene».
// ============================================================================

const pesos = (txt) => Number(String(txt || '').replace(/[^\d]/g, '')) || 0;
const clp = (n) => `$${Math.round(n).toLocaleString('es-CL')}`;

// «$0 a $3.000.000» → «hasta $3.000.000»; «$3.000.000 a $10.000.000» → «de …».
const tramoLegible = (t) => {
    const s = String(t || '').trim();
    const m = s.match(/^\$0 a (\$[\d.]+)$/);
    return m ? `hasta ${m[1]}` : `de ${s}`;
};

// Con artículo y sin él, para que la frase no diga «depende de el movimiento».
const MOVIMIENTO = 'el movimiento mensual de su empresa (compras y ventas)';
const DEL_MOVIMIENTO = 'del movimiento mensual de su empresa (compras y ventas)';

// Planes de tarifa plana: el precio no depende del movimiento, y la planilla
// llena «Facturación» con el mismo precio del plan ($10.000). Decirle al cliente
// «su movimiento fue de $10.000» sería falso y confuso.
const PLANES_PLANOS = ['EMPRENDEDOR', 'OFICINA VIRTUAL', 'RRHH'];

/**
 * @param {string} nota        la columna «subir / bajar» de la planilla
 * @param {number} netoFactura el neto que se va a facturar este mes
 * @param {string} [plan]      el plan del cliente (en los de tarifa plana no se habla de movimiento)
 * @returns {{ texto: string, sentido: 'sube'|'baja'|'mantiene'|'nuevo' } | null}
 *          null solo si no hay nada que decir (neto $0 o sin nota)
 */
export function motivoParaCliente(nota, netoFactura, plan = '') {
    const s = String(nota || '').trim();
    const neto = Math.round(Number(netoFactura) || 0);
    if (!s || neto <= 0) return null;

    const plano = PLANES_PLANOS.includes(String(plan || '').trim().toUpperCase());
    const f = s.match(/Facturaci[oó]n:\s*(\$[\d.]*\d)\s*\(([^)]+)\)/i);
    const movimiento = f && !plano && pesos(f[1]) > 0 ? f[1] : null;
    const tramo = f ? f[2] : null;
    const r = s.match(/RRHH:\s*\d+;\s*(\d+)\s+cobrables\s+x\s+(\$[\d.]*\d)/i);
    const rrhh = r && Number(r[1]) > 0
        ? ` Incluye las remuneraciones de ${r[1]} trabajador${r[1] === '1' ? '' : 'es'} (${r[2]} c/u).`
        : '';

    const m = s.match(/^\s*(SUBE|BAJA)\s+de\s+(\$[\d.]+)\s+a\s+(\$[\d.]+)/i);
    if (m) {
        const antes = pesos(m[2]);
        const despues = pesos(m[3]);
        const calza = despues === neto;

        // Empieza a facturarse (antes $0)
        if (calza && antes === 0) {
            let texto = `Desde este mes el servicio de contabilidad de su empresa se factura en ${clp(neto)} + IVA.`;
            if (movimiento) texto += ` Corresponde al tramo ${tramoLegible(tramo)} según ${MOVIMIENTO}, que fue de ${movimiento}.`;
            return { texto: texto + rrhh, sentido: 'nuevo' };
        }

        // Sube o baja de verdad (más que un redondeo)
        if (calza && Math.abs(despues - antes) >= 1000) {
            const sentido = m[1].toUpperCase() === 'SUBE' ? 'sube' : 'baja';
            const verbo = sentido === 'sube' ? 'suben' : 'bajan';
            let texto;
            if (/correcci[oó]n del c[aá]lculo/i.test(s)) {
                texto = `Este mes nuestros honorarios ${verbo} de ${clp(antes)} a ${clp(despues)} + IVA `
                      + 'por una corrección en el cálculo del mes anterior.';
            } else {
                texto = `Este mes nuestros honorarios ${verbo} de ${clp(antes)} a ${clp(despues)} + IVA.`;
                if (movimiento) {
                    texto += ` Este valor depende ${DEL_MOVIMIENTO}: en el último período fue de `
                           + `${movimiento}, que corresponde al tramo ${tramoLegible(tramo)}.`;
                }
            }
            return { texto: texto + rrhh, sentido };
        }
        // Redondeo ($60.504 → $60.500) o nota que no calza: se trata como «se mantiene».
    }

    // SE MANTIENE (o cualquier otra nota)
    let texto = `Nuestros honorarios de este mes se mantienen en ${clp(neto)} + IVA.`;
    const pendiente = /contrato est[aá] PENDIENTE/i.test(s) || !/^\s*SE MANTIENE en/i.test(s);
    if (movimiento) {
        texto += pendiente
            ? ` Como referencia, ${MOVIMIENTO} fue de ${movimiento}.`
            : ` Según ${MOVIMIENTO}, que fue de ${movimiento}, su empresa sigue en el tramo ${tramoLegible(tramo)}.`;
    }
    // Las remuneraciones solo se mencionan si el precio las incluye de verdad
    // (no en un contrato pendiente, donde el precio no se recalculó).
    return { texto: texto + (pendiente ? '' : rrhh), sentido: 'mantiene' };
}
