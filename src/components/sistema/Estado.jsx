// ============================================================================
// ESTADO · la etiqueta de estado del sistema (16-12-2026)
// ----------------------------------------------------------------------------
// Una sola forma de decir «cómo está algo», con el color de la auditoría de
// diseño (docs/auditoria-diseno): verde = al día, ámbar = por vencer o
// pendiente, rojo = vencido o error, azul = en proceso.
//
// Lo que está BIEN va sin fondo: un punto verde y el texto. Antes cada fila de
// la lista de clientes llevaba tres pastillas de color con borde y en
// MAYÚSCULAS, también las que decían que todo estaba en orden, y la columna se
// leía como un semáforo encendido entero. Ahora solo resalta lo que pide hacer
// algo, que es justo lo que uno busca al recorrer la lista.
// ============================================================================

const TONOS = {
    ok:     { caja: 'text-slate-600',                punto: 'bg-emerald-500' },
    neutro: { caja: 'text-slate-500',                punto: 'bg-slate-300' },
    info:   { caja: 'text-blue-700 bg-blue-50',      punto: 'bg-blue-500' },
    aviso:  { caja: 'text-amber-800 bg-amber-50',    punto: 'bg-amber-500' },
    error:  { caja: 'text-red-700 bg-red-50',        punto: 'bg-red-500' },
};

export const Estado = ({ tono = 'neutro', children, title, className = '' }) => {
    const t = TONOS[tono] || TONOS.neutro;
    return (
        <span
            title={title}
            className={`inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[12px] font-medium leading-tight ${t.caja} ${className}`}
        >
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.punto}`} />
            <span className="truncate">{children}</span>
        </span>
    );
};

export default Estado;
