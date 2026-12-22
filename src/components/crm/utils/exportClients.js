import { hoyChile } from '@/lib/hoyChile';

// Convierte la lista de clientes del CRM a filas planas para exportar.
// No incluye contraseñas (SII/Web) por seguridad.
const toRows = (clients = []) => clients.map(c => ({
    'Razón Social': c.razon_social || c.razonSocial || '',
    'RUT': c.rut_encrypted || c.rut || '',
    'Giro': c.giro || '',
    'Representante': c.nombre_rep || c.repNombre || '',
    'RUT Rep.': c.rut_rep_encrypted || c.repRut || '',
    'Correo': c.email_corporativo || c.correo || '',
    'Teléfono': c.whatsapp || c.telefono_corporativo || c.telefono || '',
    'Comuna': c.comuna || '',
    'Ciudad': c.ciudad || '',
    'Plan': c.plan || c.plan_nombre || '',
    'Estado Pago': c.estado_pago || c.pagoServicio || '',
    'Estado F29': c.estado_f29 || c.estadoFormulario || '',
    'Score': c.score ?? '',
    'Ventas': Number(c.ventas_mensuales ?? c.ventas ?? 0),
    'Impuesto a Pagar': Number(c.impuesto_pagar ?? c.neto ?? 0),
    'Nota Importante': c.nota_urgente || c.importante || ''
}));

const nombreArchivo = (ext) => {
    // En hora de Chile: con toISOString, desde las 20/21 h el archivo salía
    // con la fecha de mañana.
    const hoy = hoyChile();
    return `clientes_vsv_${hoy}.${ext}`;
};

export const exportClientsToExcel = async (clients = []) => {
    const { utils, writeFile } = await import('xlsx');
    const rows = toRows(clients);
    const sheet = utils.json_to_sheet(rows);
    const book = utils.book_new();
    utils.book_append_sheet(book, sheet, 'Clientes');
    writeFile(book, nombreArchivo('xlsx'));
};

// Un texto que empieza con = + - @ Excel lo ejecuta como FÓRMULA al abrir el
// CSV: una nota o un nombre escrito así («=HYPERLINK(...)») corre en el equipo
// de quien abre la planilla. Se antepone un apóstrofo, que Excel no muestra.
const sinFormula = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

export const exportClientsToCSV = async (clients = []) => {
    const { utils } = await import('xlsx');
    const rows = toRows(clients).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, sinFormula(v)])));
    const sheet = utils.json_to_sheet(rows);
    // `;` y no `,`: el Excel con configuración chilena usa la coma como
    // decimal y abría cada fila entera en una sola columna.
    const csv = utils.sheet_to_csv(sheet, { FS: ';' });
    // BOM para que Excel abra bien los acentos
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombreArchivo('csv');
    a.click();
    // Se libera DESPUÉS: revocado en la misma vuelta, algunos navegadores
    // (Firefox, Safari) cancelan la descarga antes de empezarla.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};
