// PANEL DE EMPRESA (crear / editar) · rediseño 19-10-2026
// Era un modal en mayúsculas que exigía giro, régimen, dirección, comuna,
// ciudad y el RUT y correo del SII para guardar cualquier cosa (140 empresas sin
// giro no se podían ni desactivar). Ahora solo razón social y RUT son
// obligatorios (decisión de Felipe) y arriba se dice qué le falta.
//
// Las claves del SII NO se muestran: el servidor solo dice si hay una guardada
// y se escribe una nueva para reemplazarla. Se agregó la «Clave SII · Empresa»,
// que es la que usa el robot para compras y ventas (antes solo en el CRM).
import { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { getCompanyByIdApi, saveCompanyApi, deleteCompanyApi } from '@/services/companyService';
import { formatRut } from '@/lib/rut';
import { validarEmpresa, cuerpoEmpresa, faltantesEmpresa, separarTelefono } from '@/lib/administracion';
import { PanelLateral, Seccion, Campo, Interruptor, ConfirmarEliminar, BTN, inputCls } from '@/components/admin/AdminUI';

const PREFIJOS = ['+56', '+54', '+51', '+52', '+1', '+34'];
const vacia = () => ({
  razonSocial: '', rut: '', giro: '', regimenTributario: '', emailCorporativo: '', prefijo: '+56', telefono: '',
  direccion: '', comuna: '', ciudad: '', nombreRep: '', rutRep: '', siiRut: '', siiEmail: '',
  siiPassword: '', webPassword: '', activo: true, siiClaveGuardada: false, webClaveGuardada: false,
});

async function leer(res) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || `Error ${res.status}`);
  return d;
}

const ClaveGuardada = ({ guardada }) => (guardada
  ? <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700"><CheckCircle2 size={11} /> guardada</span>
  : <span className="inline-flex items-center gap-1 text-[11px] text-amber-700"><AlertTriangle size={11} /> no hay</span>);

export default function EmpresaFormModal({ abierto, empresaId, nombre, onCerrar, onGuardado }) {
  const { user } = useAuth();
  const sid = user?.sessionId;
  const [f, setF] = useState(vacia);
  const [errores, setErrores] = useState({});
  const [cargando, setCargando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const esNueva = !empresaId;

  useEffect(() => {
    if (!abierto) return undefined;
    setErrores({}); setConfirmando(false);
    if (esNueva) { setF(vacia()); return undefined; }
    let vigente = true;
    setCargando(true);
    (async () => {
      try {
        const d = await leer(await getCompanyByIdApi(empresaId, sid));
        if (!vigente) return;
        const { prefijo, telefono } = separarTelefono(d.telefonoCorporativo);
        setF({
          ...vacia(), ...d, id: d.id, prefijo, telefono,
          rut: formatRut(d.rut || ''), rutRep: d.rutRep ? formatRut(d.rutRep) : '', siiRut: d.siiRut ? formatRut(d.siiRut) : '',
          activo: d.activo !== false, siiPassword: '', webPassword: '',
        });
      } catch (err) {
        toast({ variant: 'destructive', title: 'No se pudo abrir la empresa', description: err.message });
        onCerrar();
      } finally { if (vigente) setCargando(false); }
    })();
    return () => { vigente = false; };
  }, [abierto, empresaId]); // eslint-disable-line react-hooks/exhaustive-deps

  const poner = (k) => (e) => setF((p) => ({ ...p, [k]: e?.target ? e.target.value : e }));
  const rutAlSalir = (k) => () => setF((p) => ({ ...p, [k]: p[k] ? formatRut(p[k]) : '' }));
  const faltan = esNueva ? [] : faltantesEmpresa(f);

  const guardar = async () => {
    const e = validarEmpresa(f, esNueva);
    setErrores(e);
    if (Object.keys(e).length) {
      toast({ variant: 'destructive', title: 'Revisa los campos marcados' });
      return;
    }
    setGuardando(true);
    try {
      await leer(await saveCompanyApi(cuerpoEmpresa(f), sid));
      toast({ title: esNueva ? 'Empresa creada' : 'Cambios guardados', description: f.razonSocial.trim() });
      onGuardado();
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se pudo guardar', description: err.message });
    } finally { setGuardando(false); }
  };

  const eliminar = async () => {
    setGuardando(true);
    try {
      await leer(await deleteCompanyApi(empresaId, sid));
      toast({ title: 'Empresa eliminada', description: f.razonSocial });
      onGuardado();
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se pudo eliminar', description: err.message });
    } finally { setGuardando(false); }
  };

  return (
    <PanelLateral abierto={abierto} onCerrar={onCerrar} cargando={cargando}
      titulo={esNueva ? 'Nueva empresa' : (f.razonSocial || nombre || 'Empresa')}
      subtitulo={esNueva ? 'Solo la razón social y el RUT son obligatorios.' : `RUT ${f.rut || '—'}`}
      pie={(
        <>
          {!esNueva && (
            <ConfirmarEliminar confirmando={confirmando} setConfirmando={setConfirmando} onEliminar={eliminar} ocupado={guardando}
              texto="Se borra la empresa con su dirección, credenciales y asignaciones; no se puede deshacer. Si dejó de ser cliente, desactívala." />
          )}
          {!confirmando && (
            <>
              <span className="flex-1" />
              <button type="button" onClick={onCerrar} className={BTN.secundario}>Cancelar</button>
              <button type="button" disabled={guardando} onClick={guardar} className={BTN.guardar}>{esNueva ? 'Crear empresa' : 'Guardar cambios'}</button>
            </>
          )}
        </>
      )}>
      {faltan.length > 0 && (
        <p className="mb-3 flex items-start gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle size={13} className="mt-px shrink-0" /> Falta: {faltan.join(', ')}.
        </p>
      )}

      <Seccion titulo="Identificación">
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="Razón social" obligatorio error={errores.razonSocial} className="sm:col-span-2">
            <input value={f.razonSocial} onChange={poner('razonSocial')} className={inputCls} placeholder="Como figura en el SII" />
          </Campo>
          <Campo etiqueta="RUT" obligatorio error={errores.rut}>
            <input value={f.rut} onChange={poner('rut')} onBlur={rutAlSalir('rut')} className={`${inputCls} tabular-nums`} placeholder="76.123.456-7" />
          </Campo>
          <Campo etiqueta="Régimen tributario">
            <input value={f.regimenTributario} onChange={poner('regimenTributario')} className={inputCls} placeholder="Ej: ProPyme General" />
          </Campo>
          <Campo etiqueta="Giro" className="sm:col-span-2">
            <input value={f.giro} onChange={poner('giro')} className={inputCls} placeholder="Ej: Venta de artículos electrónicos" />
          </Campo>
        </div>
        <div className="mt-3">
          <Interruptor checked={f.activo} onChange={(v) => setF((p) => ({ ...p, activo: v }))}
            etiqueta={f.activo ? 'Empresa activa' : 'Empresa inactiva'}
            ayuda={f.activo ? 'Aparece en los selectores y se trabaja con ella.' : 'Queda guardada con su historia, pero fuera del trabajo diario.'} />
        </div>
      </Seccion>

      <Seccion titulo="Contacto y dirección">
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="Correo" error={errores.emailCorporativo}>
            <input type="email" value={f.emailCorporativo} onChange={poner('emailCorporativo')} className={inputCls} placeholder="contacto@empresa.cl" />
          </Campo>
          <Campo etiqueta="Teléfono" error={errores.telefono}>
            {/* Grilla y no flex: el w-full de inputCls le ganaba al ancho del
                prefijo y el número quedaba fuera del panel. */}
            <span className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-1.5">
              <select value={f.prefijo} onChange={poner('prefijo')} className={inputCls} aria-label="Prefijo">
                {PREFIJOS.map((p) => <option key={p}>{p}</option>)}
              </select>
              <input value={f.telefono} onChange={(e) => setF((p) => ({ ...p, telefono: e.target.value.replace(/\D/g, '').slice(0, 12) }))} className={`${inputCls} tabular-nums`} placeholder="912345678" />
            </span>
          </Campo>
          <Campo etiqueta="Dirección" className="sm:col-span-2">
            <input value={f.direccion} onChange={poner('direccion')} className={inputCls} placeholder="Calle y número" />
          </Campo>
          <Campo etiqueta="Comuna"><input value={f.comuna} onChange={poner('comuna')} className={inputCls} /></Campo>
          <Campo etiqueta="Ciudad"><input value={f.ciudad} onChange={poner('ciudad')} className={inputCls} /></Campo>
        </div>
      </Seccion>

      <Seccion titulo="Representante legal">
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="Nombre"><input value={f.nombreRep} onChange={poner('nombreRep')} className={inputCls} /></Campo>
          <Campo etiqueta="RUT" error={errores.rutRep}>
            <input value={f.rutRep} onChange={poner('rutRep')} onBlur={rutAlSalir('rutRep')} className={`${inputCls} tabular-nums`} placeholder="12.345.678-9" />
          </Campo>
        </div>
      </Seccion>

      <Seccion titulo="Acceso al SII" ayuda="Las claves no se muestran. Escribe una nueva solo si quieres reemplazar la guardada.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="RUT para el SII" error={errores.siiRut}>
            <input value={f.siiRut} onChange={poner('siiRut')} onBlur={rutAlSalir('siiRut')} className={`${inputCls} tabular-nums`} />
          </Campo>
          <Campo etiqueta="Correo para el SII" error={errores.siiEmail}>
            <input type="email" value={f.siiEmail} onChange={poner('siiEmail')} className={inputCls} />
          </Campo>
          <Campo etiqueta={<>Clave SII · Empresa {!esNueva && <ClaveGuardada guardada={f.webClaveGuardada} />}</>} error={errores.webPassword}
            ayuda="Con el RUT de la empresa. La usa el robot para compras y ventas.">
            <input type="password" autoComplete="new-password" value={f.webPassword} onChange={poner('webPassword')} className={inputCls} placeholder={f.webClaveGuardada ? 'Sin cambios' : ''} />
          </Campo>
          <Campo etiqueta={<>Clave SII · Representante {!esNueva && <ClaveGuardada guardada={f.siiClaveGuardada} />}</>} error={errores.siiPassword}
            ayuda="Con el RUT del representante legal, no con el de la empresa.">
            <input type="password" autoComplete="new-password" value={f.siiPassword} onChange={poner('siiPassword')} className={inputCls} placeholder={f.siiClaveGuardada ? 'Sin cambios' : ''} />
          </Campo>
        </div>
      </Seccion>
    </PanelLateral>
  );
}
