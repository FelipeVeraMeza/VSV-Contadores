// Completar lo que falta en la ficha, o cargar un contrato que ya estaba firmado · 24-12-2026
import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/components/ui/use-toast';
import { Boton, Campo, Modal, Pildoras, inputCls } from '@/components/declaraciones/comunes';
import { leerOFallar } from '@/services/declaracionesService';
import { contratosApi, leerArchivo } from '@/services/contratosService';
import { hoyChile } from '@/lib/hoyChile';
import CompletarDatosSii from '@/components/crm/modals/CompletarDatosSii';

export default function CompletarDatos({ cliente, esAdmin, onCerrar, onListo }) {
  const { user } = useAuth(); const sid = user?.sessionId;
  const [vista, setVista] = useState('datos');
  const [f, setF] = useState({ ...cliente.datos });
  const [archivo, setArchivo] = useState(null); const [fecha, setFecha] = useState(hoyChile());
  const [ocupado, setOcupado] = useState(false);
  const campo = (k) => ({ value: f[k] || '', onChange: (e) => setF({ ...f, [k]: e.target.value }), className: inputCls });
  const hacer = async (fn, listo) => {
    setOcupado(true);
    try { const r = await fn(); toast({ title: listo(r) }); onListo(); } catch (e) { toast({ variant: 'destructive', title: 'No se pudo guardar', description: e.message }); setOcupado(false); }
  };
  // Viaja solo lo que cambió: así no se pisa lo que ya estaba bien.
  const cambios = Object.fromEntries(Object.entries(f).filter(([k, v]) => String(v || '').trim() && v !== cliente.datos[k]));
  return (
    <Modal titulo={cliente.empresa} subtitulo={`${cliente.rut || 'Sin RUT'}, plan ${cliente.plan}`} onCerrar={onCerrar}
      pie={<><Boton onClick={onCerrar}>Cancelar</Boton>{vista === 'datos'
        ? <Boton primario cargando={ocupado} disabled={!Object.keys(cambios).length} onClick={() => hacer(() => leerOFallar(contratosApi.completar(sid, cliente.empresaId, cambios)), () => 'Datos guardados en la ficha')}>Guardar en la ficha</Boton>
        : <Boton primario cargando={ocupado} disabled={!archivo} onClick={() => hacer(async () => leerOFallar(contratosApi.cargar(sid, cliente.empresaId, { archivo: await leerArchivo(archivo), fecha })), (r) => `Contrato ${r.codigo} cargado como firmado`)}>Cargar como firmado</Boton>}</>}>
      {esAdmin && !cliente.doc && <Pildoras valor={vista} onChange={setVista} opciones={[{ id: 'datos', label: 'Datos del contrato' }, { id: 'firmado', label: 'Ya tiene uno firmado' }]} />}
      {vista === 'datos' ? <>
        {cliente.faltan.length > 0 && <p className="text-[13px] text-amber-800">Falta: {cliente.faltan.join(', ')}.</p>}
        <Campo label="Domicilio tributario"><input {...campo('domicilio')} maxLength={250} /></Campo>
        <Campo label="Comuna"><input {...campo('comuna')} maxLength={100} /></Campo>
        <Campo label="Representante legal"><input {...campo('representante')} maxLength={200} /></Campo>
        <Campo label="RUT del representante"><input {...campo('rutRepresentante')} maxLength={15} placeholder="12.345.678-5" /></Campo>
        <Campo label="Correo para firmar" ayuda="Acá llegan el contrato y el código. Queda como primer correo de la ficha."><input type="email" {...campo('correo')} maxLength={250} /></Campo>
        {cliente.tieneClave && <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500"><CompletarDatosSii empresaId={cliente.empresaId} tieneClaveEmpresa onAplicado={onListo} /><span>Trae la dirección y el representante; tú eliges qué guardar.</span></div>}
      </> : <>
        <Campo label="Contrato firmado (PDF, hasta 6 MB)"><input type="file" accept="application/pdf" onChange={(e) => setArchivo(e.target.files?.[0] || null)} className="w-full text-[13px]" /></Campo>
        <Campo label="Fecha en que se firmó"><input type="date" value={fecha} max={hoyChile()} onChange={(e) => setFecha(e.target.value)} className={inputCls} /></Campo>
        <p className="text-xs text-slate-500">Queda como firmado y no se puede cambiar después. Revisa que sea el archivo correcto.</p>
      </>}
    </Modal>
  );
}
