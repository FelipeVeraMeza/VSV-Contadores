// ============================================================================
// BUSCADOR DE CUENTA CONTABLE
// ----------------------------------------------------------------------------
// UX-02, de la reunión con Victor del 10-09-2026:
//
//   «El selector muestra "5101-01 — VENTAS" y se busca escribiendo el código.
//    Nadie se acuerda de los códigos: uno sabe que quiere "ventas", no que
//    quiere 5101-01.»
//
// El plan tiene 289 cuentas (197 imputables). Con un <Select> plano hay que
// conocer el plan de memoria para encontrar una.
//
// POR QUÉ NO SE USÓ EL <Select> QUE YA EXISTE
// El de @/components/ui/select es Radix, y Radix Select se queda con el
// teclado para su propio typeahead: un <input> puesto adentro pierde las
// teclas mientras uno escribe. Por eso acá el desplegable es un div propio.
//
// SE BUSCA POR NOMBRE Y TAMBIÉN POR CÓDIGO: quien ya se sabe el código no
// tiene por qué dejar de usarlo. El código se sigue mostrando, pero como dato
// secundario, que fue justamente lo que pidió Victor.
// ============================================================================
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, Check } from 'lucide-react';
import { filtrarCuentas } from '@/lib/buscarCuenta';

export function BuscadorCuenta({
    cuentas = [],
    value = '',
    onChange,
    placeholder = 'Buscar cuenta por nombre o código…',
    disabled = false,
    className = '',
}) {
    const [abierto, setAbierto] = useState(false);
    const [q, setQ] = useState('');
    const [marcado, setMarcado] = useState(0);
    const caja = useRef(null);
    const inputRef = useRef(null);
    const listaRef = useRef(null);

    const seleccionada = useMemo(
        () => cuentas.find((c) => c.codigo === value) || null,
        [cuentas, value],
    );

    // La regla de qué encuentra una búsqueda vive en @/lib/buscarCuenta, que
    // es lo que cubre la suite: acá solo se pinta el resultado.
    const filtradas = useMemo(() => filtrarCuentas(cuentas, q), [cuentas, q]);

    // Al cambiar el filtro, la marca vuelve arriba: si quedara abajo, Enter
    // elegiría una cuenta que el usuario ya no tiene a la vista.
    useEffect(() => { setMarcado(0); }, [q]);

    useEffect(() => {
        if (!abierto) return undefined;
        const fuera = (e) => {
            if (caja.current && !caja.current.contains(e.target)) setAbierto(false);
        };
        document.addEventListener('mousedown', fuera);
        return () => document.removeEventListener('mousedown', fuera);
    }, [abierto]);

    useEffect(() => {
        if (abierto) inputRef.current?.focus();
        else setQ('');
    }, [abierto]);

    // Mantener a la vista la fila marcada cuando se navega con las flechas.
    useEffect(() => {
        if (!abierto || !listaRef.current) return;
        const fila = listaRef.current.children[marcado];
        fila?.scrollIntoView({ block: 'nearest' });
    }, [marcado, abierto]);

    const elegir = (cuenta) => {
        onChange?.(cuenta.codigo);
        setAbierto(false);
    };

    const teclas = (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setMarcado((i) => Math.min(i + 1, filtradas.length - 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setMarcado((i) => Math.max(i - 1, 0));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            if (filtradas[marcado]) elegir(filtradas[marcado]);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            setAbierto(false);
        }
    };

    return (
        <div ref={caja} className={`relative ${className}`}>
            <button
                type="button"
                disabled={disabled}
                title="Clic para cambiar la cuenta"
                aria-haspopup="listbox"
                aria-expanded={abierto}
                // Lo tercero que pidió Victor, y lo que marcó como MÁS
                // IMPORTANTE: «que se entienda de dónde se cambia». Un
                // desplegable que no se distingue de una etiqueta no invita a
                // tocarlo. De ahí el fondo gris, el cursor de mano, el borde
                // que se enciende al pasar por encima y la palabra «Cambiar»:
                // juntos dicen que esto es una decisión, no un dato fijo.
                className="group flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-[#e5ddd0] bg-slate-50 px-3 text-xs text-slate-900 transition-colors hover:border-emerald-400 hover:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
                {seleccionada ? (
                    // El separador en el texto no es decorativo: si una clase de
                    // Tailwind no llegara a aplicarse, «VENTAS» y «5101-01»
                    // quedarían pegados y se leerían como un solo dato.
                    <span className="flex min-w-0 items-baseline gap-2">
                        <span className="truncate text-slate-700">{seleccionada.descripcion}</span>
                        <span className="shrink-0 font-mono text-[10px] text-slate-400">· {seleccionada.codigo}</span>
                    </span>
                ) : (
                    <span className="text-slate-400">Seleccionar cuenta…</span>
                )}
                {/* «Cambiar» se muestra SIEMPRE, sin punto de corte por ancho
                    de pantalla: es la señal de que la cuenta se puede tocar, y
                    esconderla en el caso angosto vacía de sentido el cambio.
                    El nombre de la cuenta ya trunca si falta espacio. */}
                <span className="flex shrink-0 items-center gap-1 text-[10px] text-slate-400 group-hover:text-emerald-600">
                    Cambiar
                    <ChevronDown className="h-4 w-4" />
                </span>
            </button>

            {abierto && (
                <div className="absolute z-50 mt-1 w-full rounded-md border border-[#efe8dd] bg-white shadow-lg">
                    <div className="flex items-center gap-2 border-b border-[#efe8dd] px-2.5 py-2">
                        <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <input
                            ref={inputRef}
                            value={q}
                            onChange={(e) => setQ(e.target.value)}
                            onKeyDown={teclas}
                            placeholder={placeholder}
                            className="w-full bg-transparent text-xs text-slate-900 placeholder-slate-400 focus:outline-none"
                        />
                    </div>

                    <div ref={listaRef} className="max-h-[260px] overflow-y-auto py-1">
                        {filtradas.length === 0 ? (
                            <p className="px-3 py-3 text-xs text-slate-400">
                                Ninguna cuenta coincide con «{q}».
                            </p>
                        ) : (
                            filtradas.map((c, i) => (
                                <button
                                    key={c.codigo}
                                    type="button"
                                    onClick={() => elegir(c)}
                                    onMouseEnter={() => setMarcado(i)}
                                    className={`flex w-full items-baseline gap-2 px-3 py-1.5 text-left text-xs ${
                                        i === marcado ? 'bg-emerald-50' : ''
                                    }`}
                                >
                                    <Check
                                        className={`h-3 w-3 shrink-0 self-center text-emerald-600 ${
                                            c.codigo === value ? '' : 'invisible'
                                        }`}
                                    />
                                    <span className="truncate text-slate-700">{c.descripcion}</span>
                                    <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-400">
                                        · {c.codigo}
                                    </span>
                                </button>
                            ))
                        )}
                    </div>

                    {q && filtradas.length > 0 && (
                        <p className="border-t border-[#efe8dd] px-3 py-1.5 text-[10px] text-slate-400">
                            {filtradas.length} de {cuentas.length} cuentas
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}

export default BuscadorCuenta;
