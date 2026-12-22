// EL BUSCADOR DEL INICIO · 21-12-2026
// Un cliente (nombre o RUT), una persona de contacto, un prospecto, una factura por su número o algo que se quiere
// hacer. Se abre con «/» o Ctrl+K, y se maneja entero con el teclado.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, CornerDownLeft, FileText, Search, User, UserPlus, X } from 'lucide-react';
import { useEmpresasLista } from '@/hooks/useEmpresasLista';
import { buscarFacturaApi, buscarPersonasApi } from '@/services/dashboardService';
import { accionesDe, buscarAcciones, buscarEmpresas, folioEscrito, plano } from '@/lib/atajos';
import { BORDE } from './piezas';
import { ICONOS } from './iconos';

const ESTADO_FACTURA = { PAGADA: 'pagada', PENDIENTE_PAGO: 'por pagar', POR_EMITIR: 'por emitir', PENDIENTE_RECIBO: 'pagada, falta el recibo', ANULADA: 'anulada' };

const ROL = { pagador: 'Paga', contador: 'Contador', representante: 'Representante' };

const BuscadorInicio = ({ user, recientes, onIr, onElegirEmpresa }) => {
  const [texto, setTexto] = useState('');
  const [folio, setFolio] = useState(null);
  const [abierto, setAbierto] = useState(false);
  const [cual, setCual] = useState(0);
  const caja = useRef(null);
  const campo = useRef(null);
  const { empresas } = useEmpresasLista();
  const veFacturas = user?.modulos?.puedeVerFacturacion !== false;
  const veClientes = user?.modulos?.puedeVerCrm !== false;

  // La factura se busca en el servidor: se espera a que termine de escribir.
  useEffect(() => { const t = setTimeout(() => setFolio(veFacturas ? folioEscrito(texto) : null), 300); return () => clearTimeout(t); }, [texto, veFacturas]);
  const { data: facturas = [], isFetching } = useQuery({
    queryKey: ['inicio-factura', folio], enabled: Boolean(folio), staleTime: 60_000,
    queryFn: async () => { const r = await buscarFacturaApi(user.sessionId, folio); if (!r.ok) throw new Error('sin respuesta'); return (await r.json()).facturas || []; },
  });

  // Y las personas: contactos de los clientes y prospectos.
  const [persona, setPersona] = useState('');
  useEffect(() => { const q = plano(texto); const t = setTimeout(() => setPersona(veClientes && q.length >= 3 && !folioEscrito(texto) ? q : ''), 300); return () => clearTimeout(t); }, [texto, veClientes]);
  const { data: personas = [], isFetching: buscandoPersonas } = useQuery({
    queryKey: ['inicio-personas', persona], enabled: Boolean(persona), staleTime: 60_000, retry: false,
    queryFn: async () => { const r = await buscarPersonasApi(user.sessionId, persona); if (!r.ok) throw new Error('sin respuesta'); return (await r.json()).personas || []; },
  });

  const vacio = !texto.trim();
  const resultados = useMemo(() => {
    const lista = [];
    const cliente = (e) => {
      const q = encodeURIComponent(e.razonSocial);
      return { id: `e-${e.id}`, icono: Building2, titulo: e.razonSocial, detalle: e.esPrincipal ? 'Tu oficina' : veClientes ? 'Abrir su ficha' : 'Trabajar en esta empresa',
        hacer: () => (e.esPrincipal || !veClientes ? onElegirEmpresa(e) : onIr(`/CRM?sub=list&empresa=${e.id}`)),
        mas: e.esPrincipal ? [] : [
          ...(veFacturas ? [{ nombre: 'Lo que debe', hacer: () => onIr(`/facturacion?sub=cobranza&filtro=VENCIDOS&q=${q}`) }] : []),
          ...(veClientes ? [{ nombre: 'Tareas', hacer: () => onIr(`/tareas?sub=todas&empresa=${e.id}`) }] : []),
          { nombre: 'Trabajar aquí', hacer: () => onElegirEmpresa(e) },
        ] };
    };
    // Sin escribir nada: los últimos clientes que abrió.
    if (vacio) return (recientes || []).map((id) => empresas.find((e) => e.id === id)).filter((e) => e && !e.esPrincipal).map(cliente);
    for (const f of folio ? facturas : []) {
      lista.push({ id: `f-${f.folio}-${f.periodo}`, icono: FileText, titulo: `Factura ${f.folio} · ${f.cliente}`, detalle: `${ESTADO_FACTURA[f.estado] || String(f.estado).toLowerCase()} · ${f.periodo}`,
        hacer: () => onIr(`/facturacion?sub=cobranza&periodo=${f.periodo}&q=${f.folio}`) });
    }
    for (const e of buscarEmpresas(empresas, texto)) lista.push(cliente(e));
    for (const x of persona && persona === plano(texto) ? personas : []) {
      lista.push(x.tipo === 'prospecto'
        ? { id: `p-${x.id}`, icono: UserPlus, titulo: x.nombre, detalle: `Prospecto${x.etapa ? ` · ${x.etapa}` : ''}`, hacer: () => onIr(`/CRM?sub=prospectos&persona=${x.id}`) }
        : { id: `c-${x.empresaId}-${plano(x.nombre).replace(/\W+/g, '')}`, icono: User, titulo: x.nombre, detalle: `${ROL[x.rol] || 'Contacto'} · ${x.empresa}`, hacer: () => onIr(`/CRM?sub=list&empresa=${x.empresaId}`) });
    }
    for (const a of buscarAcciones(accionesDe(user), texto).slice(0, 6)) lista.push({ id: `a-${a.id}`, icono: ICONOS[a.icono], titulo: a.nombre, detalle: 'Ir', hacer: () => onIr(a.ruta) });
    return lista;
  }, [texto, vacio, recientes, persona, personas, folio, facturas, empresas, user, veFacturas, veClientes, onIr, onElegirEmpresa]);

  useEffect(() => { setCual(0); }, [texto]);
  useEffect(() => {
    const tecla = (e) => {
      const escribiendo = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
      if ((e.key === '/' && !escribiendo && !e.ctrlKey && !e.metaKey && !e.altKey) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); campo.current?.focus(); }
    };
    const fuera = (e) => { if (!caja.current?.contains(e.target)) setAbierto(false); };
    document.addEventListener('keydown', tecla); document.addEventListener('mousedown', fuera);
    return () => { document.removeEventListener('keydown', tecla); document.removeEventListener('mousedown', fuera); };
  }, []);

  const elegir = (accion) => { setAbierto(false); setTexto(''); accion(); };
  const alTeclear = (e) => {
    if (e.key === 'Escape') { if (texto) setTexto(''); else campo.current?.blur(); setAbierto(false); return; }
    if (!resultados.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setCual((n) => (n + 1) % resultados.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setCual((n) => (n - 1 + resultados.length) % resultados.length); }
    if (e.key === 'Enter') { e.preventDefault(); elegir((resultados[cual] || resultados[0]).hacer); }
  };
  const ver = abierto && (!vacio || resultados.length > 0);

  return (
    <div ref={caja} className="relative" data-testid="inicio-buscador">
      <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-slate-400" aria-hidden />
      <input ref={campo} value={texto} onChange={(e) => { setTexto(e.target.value); setAbierto(true); }} onFocus={() => setAbierto(true)} onKeyDown={alTeclear}
        role="combobox" aria-expanded={ver} aria-controls="inicio-resultados" aria-autocomplete="list" aria-activedescendant={ver && resultados[cual] ? `r-${resultados[cual].id}` : undefined}
        aria-label="Buscar un cliente, una factura o algo que hacer" placeholder="Busca un cliente, factura o acción" autoComplete="off" maxLength={80}
        className={`h-12 w-full rounded-xl border bg-white pl-11 pr-14 text-[15px] text-slate-900 outline-none placeholder:text-slate-500 focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/20 ${BORDE}`} />
      {texto ? (
        <button type="button" onClick={() => { setTexto(''); campo.current?.focus(); }} aria-label="Borrar la búsqueda" className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
      ) : <kbd className="absolute right-4 top-1/2 hidden -translate-y-1/2 rounded border border-slate-300 px-1.5 text-[12px] text-slate-500 sm:block">/</kbd>}

      {ver && (
        <ul id="inicio-resultados" role="listbox" aria-label="Resultados" className={`absolute left-0 right-0 z-30 mt-1.5 max-h-[60dvh] overflow-y-auto rounded-xl border bg-white py-1.5 shadow-lg ${BORDE}`}>
          {vacio && <li role="presentation" className="px-4 pb-1 pt-1.5 text-[12px] text-slate-500">Últimos clientes que abriste</li>}
          {resultados.map((r, i) => {
            const Icono = r.icono;
            return (
              <li key={r.id} id={`r-${r.id}`} role="option" aria-selected={i === cual} onMouseEnter={() => setCual(i)} className={`flex flex-wrap items-center gap-x-1 px-1.5 ${i === cual ? 'bg-[#faf8f4]' : ''}`}>
                <button type="button" tabIndex={-1} onClick={() => elegir(r.hacer)} className="flex min-h-[44px] w-full min-w-0 items-center gap-3 px-2.5 sm:w-auto sm:flex-1 text-left">
                  <Icono className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-[14px] text-slate-900">{r.titulo}</span>
                  <span className="max-w-[45%] shrink-0 truncate text-[12px] text-slate-500">{r.detalle}</span>
                  {i === cual && <CornerDownLeft className="hidden h-3.5 w-3.5 shrink-0 text-slate-400 sm:block" aria-hidden />}
                </button>
                {i === cual && r.mas?.length > 0 && (
                  <span className="flex gap-1 pb-1.5 pl-9 sm:pb-0 sm:pl-0 sm:pr-1">
                    {r.mas.map((m) => <button key={m.nombre} type="button" tabIndex={-1} onClick={() => elegir(m.hacer)} className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[12px] text-slate-700 hover:border-slate-400">{m.nombre}</button>)}
                  </span>
                )}
              </li>
            );
          })}
          {!resultados.length && <li className="px-4 py-3 text-[13px] text-slate-500">{isFetching || buscandoPersonas || (veClientes && plano(texto).length >= 3 && !folioEscrito(texto) && persona !== plano(texto)) ? 'Buscando…' : `Nada calza con «${texto.trim()}».`}</li>}
        </ul>
      )}
    </div>
  );
};

export default BuscadorInicio;
