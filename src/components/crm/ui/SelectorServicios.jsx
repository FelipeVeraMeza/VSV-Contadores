// src/components/crm/ui/SelectorServicios.jsx
//
// Elegir qué servicios le interesan a un prospecto.
//
// ANTES: los 18 servicios del catálogo se pintaban todos como botones, siempre.
// Ocupaban seis filas en la ficha y otras cuatro en el formulario de alta, y en
// una ficha de ancho fijo eso empujaba hacia abajo todo lo que de verdad se mira
// (las notas, la agenda). Pedido de Felipe (08-09): «el listado se ve mal, quita
// espacio. Sugiero cambiarlo por una lista desplegable y que al seleccionar
// queden como burbujas en el cuadro los campos seleccionados».
//
// AHORA: el cuadro muestra SOLO lo elegido, como burbujas con su ✕. Para sumar
// uno se escribe y se elige del desplegable, que filtra mientras se teclea. Si
// lo que se escribió no existe en el catálogo, el mismo desplegable ofrece
// crearlo —así no se pierde el alta al vuelo, que es como entró la mitad del
// catálogo—.
//
// Se usa en los dos lugares donde se elegían servicios, para que no vuelvan a
// divergir: la ficha del prospecto (PersonaDetailDrawer) y el alta
// (CrearClienteModal).
import React, { useState, useRef, useEffect } from 'react';
import { Plus, X, Search, Loader2 } from 'lucide-react';

const SelectorServicios = ({
    servicios = [],          // catálogo completo [{ id, nombre }]
    seleccionados = [],      // ids marcados
    onToggle,                // (id) => void — marca o desmarca
    onCrear,                 // (nombre) => Promise — alta al vuelo (opcional)
    creando = false,
    placeholder = 'Buscar o agregar un servicio…',
    disabled = false,
}) => {
    const [query, setQuery] = useState('');
    const [abierto, setAbierto] = useState(false);
    const caja = useRef(null);

    // Cerrar al hacer clic afuera: si no, el desplegable queda tapando lo de
    // abajo justo en la pantalla donde el espacio es el problema.
    useEffect(() => {
        const fuera = (e) => { if (caja.current && !caja.current.contains(e.target)) { setAbierto(false); } };
        document.addEventListener('mousedown', fuera);
        return () => document.removeEventListener('mousedown', fuera);
    }, []);

    const q = query.trim().toLowerCase();
    const elegidos = servicios.filter(s => seleccionados.includes(s.id));
    // El desplegable ofrece lo que NO está elegido: lo elegido ya se ve arriba
    // como burbuja, repetirlo en la lista solo confunde sobre qué hace un clic.
    const candidatos = servicios
        .filter(s => !seleccionados.includes(s.id))
        .filter(s => !q || s.nombre.toLowerCase().includes(q));

    const existeIgual = servicios.some(s => s.nombre.trim().toLowerCase() === q);
    const puedeCrear = Boolean(onCrear) && q.length > 0 && !existeIgual;

    const crear = async () => {
        if (!puedeCrear || creando) return;
        await onCrear(query.trim());
        setQuery('');
    };

    // Enter: si hay una sola coincidencia, la marca. Si no hay ninguna, crea.
    // Es el camino rápido de quien ya sabe lo que busca y no quiere soltar el
    // teclado.
    const onKeyDown = (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (candidatos.length === 1) { onToggle(candidatos[0].id); setQuery(''); return; }
        if (puedeCrear) crear();
    };

    return (
        <div ref={caja} className="relative">
            {/* El cuadro: burbujas de lo elegido + el buscador dentro */}
            <div
                onClick={() => !disabled && setAbierto(true)}
                className={`flex flex-wrap items-center gap-1 bg-white border border-[#efe8dd] rounded-lg px-2 py-1.5 min-h-[34px] ${disabled ? 'opacity-60' : 'cursor-text focus-within:border-emerald-500'}`}
            >
                {elegidos.map(s => (
                    <span key={s.id} className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                        {s.nombre}
                        <button
                            type="button" disabled={disabled}
                            onClick={(e) => { e.stopPropagation(); onToggle(s.id); }}
                            title={`Quitar ${s.nombre}`}
                            className="hover:text-emerald-200 disabled:cursor-not-allowed"
                        >
                            <X size={10} />
                        </button>
                    </span>
                ))}
                <div className="flex items-center gap-1 flex-1 min-w-[110px]">
                    <Search size={11} className="text-slate-400 shrink-0" />
                    <input
                        value={query} disabled={disabled}
                        onChange={(e) => { setQuery(e.target.value); setAbierto(true); }}
                        onFocus={() => setAbierto(true)}
                        onKeyDown={onKeyDown}
                        placeholder={elegidos.length === 0 ? placeholder : 'Agregar otro…'}
                        className="flex-1 min-w-0 bg-transparent text-[11px] text-slate-900 outline-none placeholder:text-slate-400"
                    />
                </div>
            </div>

            {abierto && !disabled && (
                <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-[#efe8dd] rounded-xl shadow-2xl max-h-52 overflow-y-auto py-1">
                    {candidatos.map(s => (
                        <button
                            type="button" key={s.id}
                            onClick={() => { onToggle(s.id); setQuery(''); }}
                            className="block w-full text-left px-3 py-1.5 text-[11px] text-slate-700 hover:bg-emerald-50 hover:text-emerald-700"
                        >
                            {s.nombre}
                        </button>
                    ))}

                    {candidatos.length === 0 && !puedeCrear && (
                        <p className="px-3 py-2 text-[10px] text-slate-400 italic">
                            {servicios.length === 0
                                ? 'El catálogo está vacío. Escribe para crear el primero.'
                                : q ? 'Sin coincidencias.' : 'Ya están todos elegidos.'}
                        </p>
                    )}

                    {/* Alta al vuelo: lo que se escribió no está en el catálogo */}
                    {puedeCrear && (
                        <button
                            type="button" onClick={crear} disabled={creando}
                            className="flex items-center gap-1.5 w-full text-left px-3 py-1.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-50 border-t border-[#efe8dd] mt-1 pt-2 disabled:opacity-50"
                        >
                            {creando ? <Loader2 size={11} className="animate-spin" /> : <Plus size={11} />}
                            Crear «{query.trim()}»
                        </button>
                    )}
                </div>
            )}
        </div>
    );
};

export default SelectorServicios;
