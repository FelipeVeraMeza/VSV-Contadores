// ============================================================================
// TAREAS · lo que servidor y pantalla tienen que decir igual · 23-12-2026
// ----------------------------------------------------------------------------
// Las tarjetas de Inicio daban un número y la lista mostraba otro porque cada
// una tenía su propia idea de «atrasada». Acá vive una sola vez, sin base ni
// React, para que la usen las dos puntas.
// ============================================================================
export const ESTADOS_ABIERTOS = ['pendiente', 'en_proceso', 'en_revision'];
export const estaAbierta = (t) => ESTADOS_ABIERTOS.includes(t?.estado || 'pendiente');

export const NOMBRE_ESTADO = {
    pendiente: 'Pendiente', en_proceso: 'En proceso', en_revision: 'En revisión', completada: 'Finalizada', cancelada: 'Cancelada',
};
export const NOMBRE_PRIORIDAD = { baja: 'Baja', media: 'Media', alta: 'Alta', critica: 'Crítica' };

export const DIAS_PROXIMAS = 7;
export const DIAS_RECIENTES = 7;
export const DIAS_QUIETA = 30;

// QUÉ MIRAR. Cada foco ya dice en qué estado tiene que estar la tarea, así que
// el filtro de estado no se le suma: «Cerradas esta semana» + «Pendientes» daría
// siempre cero y parecería que falta información.
export const FOCOS = {
    atrasadas:       'Atrasadas',
    hoy:             'Vencen hoy',
    proximas:        `Vencen en ${DIAS_PROXIMAS} días`,
    criticas:        'Críticas',
    sin_fecha:       'Sin fecha de entrega',
    sin_responsable: 'Sin responsable',
    quietas:         `Sin movimiento hace ${DIAS_QUIETA} días`,
    madre_cerrada:   'Abiertas con la madre cerrada',
    creadas:         'Las que creé yo',
    recientes:       `Cerradas en los últimos ${DIAS_RECIENTES} días`,
};

// Las opciones de orden. La primera es la de siempre.
export const ORDENES = {
    '':            'Orden normal (estado y vencimiento)',
    vence:         'Vence primero',
    prioridad:     'Más urgente primero',
    actualizada:   'Movida hace menos',
    quieta:        'Movida hace más',
    creada:        'Creada hace menos',
    antigua:       'Creada hace más',
    titulo:        'Nombre (A a Z)',
    responsable:   'Responsable (A a Z)',
};

const DIA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' });
/** El día de Chile (AAAA-MM-DD) de un instante. */
export const diaChile = (v) => {
    const f = v instanceof Date ? v : new Date(v);
    return Number.isNaN(f.getTime()) ? null : DIA.format(f);
};

/** Días que faltan para el vencimiento, contados por DÍA de Chile. Negativo = pasó. */
export const diasPara = (fecha, ahora = new Date()) => {
    const a = fecha ? diaChile(fecha) : null;
    if (!a) return null;
    return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${diaChile(ahora)}T00:00:00Z`)) / 86400000);
};

// ATRASADA = venció AYER o antes y sigue abierta. Comparar el instante pintaba de
// rojo a mediodía lo que se entrega hoy a las 9:00, e incluía las canceladas.
export const estaAtrasada = (t, ahora = new Date()) => estaAbierta(t) && (diasPara(t?.venceAt, ahora) ?? 0) < 0;

/** «hoy», «mañana», «hace 3 días»: dice más que una fecha. */
export const cuandoTexto = (fecha, ahora = new Date()) => {
    const d = diasPara(fecha, ahora);
    if (d === null) return null;
    if (d === 0) return 'hoy';
    if (d === 1) return 'mañana';
    if (d === -1) return 'ayer';
    return d < 0 ? `hace ${-d} días` : `en ${d} días`;
};

/** La lista visible, para Excel. Separada por punto y coma, que es lo que abre Excel en Chile. */
export const tareasACsv = (tareas) => {
    // Una celda que empieza con = + - @ Excel la ejecuta como fórmula.
    const celda = (v) => {
        let s = String(v ?? '').replace(/\r?\n/g, ' ');
        if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
        return /[";]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const dia = (v) => { const d = v ? diaChile(v) : null; return d ? d.split('-').reverse().join('-') : ''; };
    const filas = tareas.map((t) => [
        t.titulo, t.padreTitulo, NOMBRE_ESTADO[t.estado] || t.estado, NOMBRE_PRIORIDAD[t.prioridad] || t.prioridad, t.responsableNombre,
        t.proyectoNombre, t.empresaNombre, dia(t.venceAt), estaAtrasada(t) ? 'Sí' : 'No', dia(t.createdAt), dia(t.updatedAt),
        t.subtareasTotal ? `${t.subtareasHechas} de ${t.subtareasTotal}` : '', t.comentarios || 0,
    ]);
    const cabeza = ['Tarea', 'Tarea madre', 'Estado', 'Prioridad', 'Responsable', 'Proyecto', 'Empresa', 'Vence', 'Atrasada', 'Creada', 'Último cambio', 'Subtareas hechas', 'Comentarios'];
    return `﻿${[cabeza, ...filas].map((f) => f.map(celda).join(';')).join('\r\n')}`;
};
