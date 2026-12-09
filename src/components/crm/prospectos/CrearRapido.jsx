// CREAR PROSPECTO RÁPIDO · 08-12-2026 (#17, #18, #19)
// Nombre, teléfono y qué servicio: con eso se crea, con contacto para hoy. El
// origen es una lista fija (la base guarda el canal; Meta y oficina virtual
// van como campaña). El formulario completo sigue en «Crear prospecto».
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { crearPersonaApi, getCatalogosApi } from '@/services/personaService';
import { guardarExtraApi } from '@/services/prospectosService';
import { Ventana, Opciones, BTN, BTN_VERDE, INPUT } from './piezas';

// Lo que se ve → [origen en la base, campaña]
const ORIGENES = {
  whatsapp: ['WhatsApp', 'whatsapp', null], referido: ['Referido', 'manual', null], llamada: ['Llamada', 'manual', null],
  web: ['Página web', 'web', null], meta: ['Meta (Facebook / Instagram)', 'web', 'Meta'], ov: ['Oficina virtual', 'web', 'Oficina virtual'],
};

export default function CrearRapido({ sessionId, onCerrar, onCreado }) {
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [servicio, setServicio] = useState('');
  const [necesidad, setNecesidad] = useState('');
  const [origen, setOrigen] = useState('whatsapp');
  const [referido, setReferido] = useState('');
  const [servicios, setServicios] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const [duplicados, setDuplicados] = useState(null);

  useEffect(() => {
    getCatalogosApi(sessionId).then((r) => r.json()).then((d) => setServicios(d.servicios || [])).catch(() => {});
  }, [sessionId]);

  const crear = async (forzar = false) => {
    if (!nombre.trim() && !telefono.trim()) return;
    setGuardando(true);
    try {
      const [, origenBase, campana] = ORIGENES[origen];
      const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santiago' });
      const r = await crearPersonaApi(sessionId, {
        nombre: nombre.trim(), telefonos: telefono.trim() ? [telefono.trim()] : [], origen: origenBase,
        serviciosInteres: servicio ? [servicio] : [], necesidad: necesidad.trim() || null,
        estadoComercial: 'Nuevo', proximoContacto: hoy, forzar,
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 409 && d.duplicados) { setDuplicados(d.duplicados); setGuardando(false); return; }
      if (!r.ok || !d.success) throw new Error(d.message || 'No se pudo crear.');
      const id = d.persona?.id;
      if (id && (campana || (origen === 'referido' && referido.trim()))) {
        await guardarExtraApi(sessionId, id, { campana, ...(origen === 'referido' ? { referidoPor: referido.trim() } : {}) }).catch(() => {});
      }
      toast({ title: 'Prospecto creado', description: 'Quedó para contactar hoy.' });
      onCreado?.(id);
      onCerrar?.();
    } catch (e) {
      toast({ variant: 'destructive', title: 'No se creó', description: e.message });
    }
    setGuardando(false);
  };

  return (
    <Ventana titulo="Prospecto rápido" subtitulo="Lo mínimo para no perderlo. El resto se completa en su ficha." onCerrar={onCerrar} ocupado={guardando}
      pie={<>
        <button className={BTN} onClick={onCerrar} disabled={guardando}>Cancelar</button>
        <button className={BTN_VERDE} onClick={() => crear(!!duplicados)} disabled={guardando || (!nombre.trim() && !telefono.trim())}>
          {guardando && <Loader2 size={13} className="animate-spin" />} {duplicados ? 'Crear de todas formas' : 'Crear'}
        </button>
      </>}>
      <div className="space-y-3">
        <div className="grid sm:grid-cols-2 gap-2">
          <label className="block"><span className="text-[12px] font-medium text-slate-600">Nombre</span>
            <input autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre y apellido" className={`${INPUT} mt-1`} /></label>
          <label className="block"><span className="text-[12px] font-medium text-slate-600">Teléfono</span>
            <input value={telefono} onChange={(e) => setTelefono(e.target.value)} placeholder="+56 9 1234 5678" inputMode="tel" className={`${INPUT} mt-1`} /></label>
        </div>
        <label className="block"><span className="text-[12px] font-medium text-slate-600">Servicio que le interesa</span>
          <select value={servicio} onChange={(e) => setServicio(e.target.value)} className={`${INPUT} mt-1`}>
            <option value="">— Elegir —</option>
            {servicios.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
          </select></label>
        <label className="block"><span className="text-[12px] font-medium text-slate-600">Su caso (opcional)</span>
          <input value={necesidad} onChange={(e) => setNecesidad(e.target.value)} placeholder="Ej: vende ropa por Instagram, quiere boletear" className={`${INPUT} mt-1`} /></label>
        <div>
          <p className="text-[12px] font-medium text-slate-600 mb-1.5">Cómo llegó</p>
          <Opciones chico opciones={Object.entries(ORIGENES).map(([k, [t]]) => [k, t])} valor={origen} onCambio={setOrigen} />
          {origen === 'referido' && <input value={referido} onChange={(e) => setReferido(e.target.value)} placeholder="¿Quién lo recomendó?" className={`${INPUT} mt-2`} />}
        </div>
        {duplicados && (
          <div className="text-[12px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
            Ya hay {duplicados.length === 1 ? 'una ficha parecida' : `${duplicados.length} fichas parecidas`}: {duplicados.slice(0, 3).map((x) => x.nombreCompleto || x.nombre).filter(Boolean).join(', ')}.
            Revisa antes de crear otra.
          </div>
        )}
      </div>
    </Ventana>
  );
}
