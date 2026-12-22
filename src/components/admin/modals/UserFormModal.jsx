// PANEL DE USUARIO (crear / editar) · rediseño 19-10-2026
// Era un modal con todo en mayúsculas que no dejaba tocar los permisos por
// módulo ni «solo ve sus empresas» (solo por consola). Ahora, en un panel
// lateral: datos, rol, estado, módulos y empresas, con los errores al lado de
// cada campo.
//
// SIEMPRE POR LA RUTA DE ADMINISTRACIÓN: el guardado de useAuth mandaba el
// perfil propio a /users/me, que ignora rol, empresas y módulos; un
// administrador que se asignaba empresas a sí mismo no guardaba nada y no se
// enteraba. Los resguardos (no cambiar tu rol, no desactivarte, no quitarte
// Administración) están en el servidor.
import { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff, Search } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth.jsx';
import { toast } from '@/components/ui/use-toast';
import { saveUserApi, deleteUserApi, enviarEnlaceClaveApi } from '@/services/userService.js';
import MedidorClave from '@/components/autenticacion/MedidorClave';
import { cleanRut, formatRut } from '@/lib/rut';
import { MODULOS, ROLES, modulosCompletos, validarUsuario } from '@/lib/administracion';
import { PanelLateral, Seccion, Campo, Interruptor, ConfirmarEliminar, BTN, inputCls } from '@/components/admin/AdminUI';

const vacioForm = () => ({
  nombre: '', rut: '', email: '', clave: '', invitar: true, rol: 'Consultor', activo: true,
  veSoloEmpresasAsignadas: false, soloCobranza: false, modulos: modulosCompletos(null), assignedCompanies: [],
});

async function leer(res) {
  const d = await res.json().catch(() => ({}));
  if (!res.ok || d?.success === false) throw new Error(d?.message || d?.error || `Error ${res.status}`);
  return d;
}

export default function UserFormModal({ isOpen, onClose, onSaved, user, companies = [], esYo }) {
  const { user: sesion } = useAuth();
  const [f, setF] = useState(vacioForm);
  const [errores, setErrores] = useState({});
  const [verClave, setVerClave] = useState(false);
  const [q, setQ] = useState('');
  const [soloMarcadas, setSoloMarcadas] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const esNuevo = !user;

  useEffect(() => {
    if (!isOpen) return;
    setErrores({}); setVerClave(false); setQ(''); setSoloMarcadas(false); setConfirmando(false);
    setF(user ? {
      nombre: user.nombre || '', rut: formatRut(user.rut || ''), email: user.email || '', clave: '',
      rol: user.rol || 'Consultor', activo: user.activo !== false,
      veSoloEmpresasAsignadas: user.veSoloEmpresasAsignadas === true,
      soloCobranza: user.soloCobranza === true,
      modulos: modulosCompletos(user.modulos),
      assignedCompanies: (user.assignedCompanies || []).map(String),
    } : vacioForm());
  }, [isOpen, user]);

  const poner = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const asignadas = useMemo(() => new Set(f.assignedCompanies), [f.assignedCompanies]);
  const visibles = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/[.\s-]/g, '');
    return companies
      .filter((c) => !soloMarcadas || asignadas.has(String(c.id)))
      .filter((c) => !t || `${c.razonSocial} ${c.rut}`.toLowerCase().replace(/[.\s-]/g, '').includes(t));
  }, [companies, q, soloMarcadas, asignadas]);
  const alternar = (id) => setF((p) => {
    const s = new Set(p.assignedCompanies);
    if (s.has(id)) s.delete(id); else s.add(id);
    return { ...p, assignedCompanies: [...s] };
  });
  const marcarVisibles = (marcar) => setF((p) => {
    const s = new Set(p.assignedCompanies);
    for (const c of visibles) { if (marcar) s.add(String(c.id)); else s.delete(String(c.id)); }
    return { ...p, assignedCompanies: [...s] };
  });

  const guardar = async () => {
    const e = validarUsuario(f, esNuevo);
    setErrores(e);
    if (Object.keys(e).length) return;
    setGuardando(true);
    try {
      const cuerpo = {
        nombre: f.nombre.trim(), rut: cleanRut(f.rut), email: f.email.trim().toLowerCase(),
        rol: f.rol, activo: f.activo, veSoloEmpresasAsignadas: f.veSoloEmpresasAsignadas,
        ...(user?.id && user.id !== sesion?.id ? { soloCobranza: f.rol === 'Administrador' && f.soloCobranza } : {}),
        modulos: f.modulos, assignedCompanies: f.assignedCompanies,
        ...(f.clave ? { clave: f.clave } : {}),
        ...(esNuevo && f.invitar ? { invitar: true } : {}),
        ...(user?.id ? { id: user.id } : {}),
      };
      const r = await leer(await saveUserApi(cuerpo, sesion?.sessionId, false));
      const aviso = !esNuevo ? f.nombre.trim()
        : r?.invitacion === 'enviado' ? `Le mandamos a ${cuerpo.email} el enlace para elegir su clave.`
        : r?.invitacion ? 'Se creó, pero el correo no salió. Ábrelo y usa «Enviar enlace para elegir clave».'
        : f.nombre.trim();
      toast({ title: esNuevo ? 'Usuario creado' : 'Cambios guardados', description: aviso, variant: r?.invitacion && r.invitacion !== 'enviado' ? 'destructive' : undefined });
      onSaved();
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se pudo guardar', description: err.message });
    } finally { setGuardando(false); }
  };

  const mandarEnlace = async () => {
    setGuardando(true);
    try {
      const r = await leer(await enviarEnlaceClaveApi(user.id, sesion?.sessionId));
      toast({ title: 'Enlace enviado', description: r.message });
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se pudo enviar', description: err.message });
    } finally { setGuardando(false); }
  };

  const eliminar = async () => {
    setGuardando(true);
    try {
      await leer(await deleteUserApi(user.id, sesion?.sessionId));
      toast({ title: 'Usuario eliminado', description: user.nombre });
      onSaved();
    } catch (err) {
      toast({ variant: 'destructive', title: 'No se pudo eliminar', description: err.message });
    } finally { setGuardando(false); }
  };

  return (
    <PanelLateral abierto={isOpen} onCerrar={onClose}
      titulo={esNuevo ? 'Nuevo usuario' : f.nombre || 'Usuario'}
      subtitulo={esNuevo ? 'Entrará con su RUT sin dígito verificador.' : `${user?.rol}${esYo ? ' · tu cuenta' : ''}`}
      pie={(
        <>
          {!esNuevo && !esYo && (
            <ConfirmarEliminar confirmando={confirmando} setConfirmando={setConfirmando} onEliminar={eliminar} ocupado={guardando}
              texto="Se borra la cuenta y sus asignaciones; no se puede deshacer. Si solo quieres quitarle el acceso, desactívala." />
          )}
          {!confirmando && (
            <>
              <span className="flex-1" />
              <button type="button" onClick={onClose} className={BTN.secundario}>Cancelar</button>
              <button type="button" disabled={guardando} onClick={guardar} className={BTN.guardar}>{esNuevo ? 'Crear usuario' : 'Guardar cambios'}</button>
            </>
          )}
        </>
      )}>
      <Seccion titulo="Datos">
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="Nombre completo" obligatorio error={errores.nombre} className="sm:col-span-2">
            <input value={f.nombre} onChange={(e) => poner('nombre', e.target.value.slice(0, 255))} className={inputCls} placeholder="Ej: Juan Pérez" />
          </Campo>
          <Campo etiqueta="RUT" obligatorio error={errores.rut} ayuda="Con él entra al sistema.">
            <input value={f.rut} onChange={(e) => poner('rut', e.target.value.slice(0, 12))} onBlur={() => poner('rut', formatRut(f.rut))} className={`${inputCls} tabular-nums`} placeholder="12.345.678-9" />
          </Campo>
          <Campo etiqueta="Correo" obligatorio error={errores.email}>
            <input type="email" value={f.email} onChange={(e) => poner('email', e.target.value.slice(0, 255))} className={inputCls} placeholder="nombre@empresa.cl" />
          </Campo>
          {esNuevo && (
            <div className="grid gap-1.5 sm:col-span-2" role="radiogroup" aria-label="Cómo recibe su clave" data-testid="modo-clave">
              {[
                { id: true, t: 'Mandarle un correo para que elija su clave', a: 'Recomendado. Le llega un enlace a su correo, válido por 72 horas. Nadie más conoce la clave.' },
                { id: false, t: 'Ponerle una clave ahora', a: 'Tendrás que dársela tú. Pídele que la cambie en Mi perfil.' },
              ].map((o) => (
                <label key={String(o.id)} className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 ${f.invitar === o.id ? 'border-emerald-500 bg-emerald-50/50' : 'border-[#efe8dd] hover:bg-slate-50'}`}>
                  <input type="radio" name="modo-clave" checked={f.invitar === o.id} onChange={() => setF((p) => ({ ...p, invitar: o.id, clave: '' }))} className="mt-0.5 accent-emerald-600" />
                  <span><span className="block text-[13px] text-slate-800">{o.t}</span><span className="block text-xs text-slate-500">{o.a}</span></span>
                </label>
              ))}
            </div>
          )}
          {(!esNuevo || !f.invitar) && (
            <Campo etiqueta={esNuevo ? 'Clave' : 'Clave nueva'} obligatorio={esNuevo} error={errores.clave}
              ayuda={esNuevo ? 'Mínimo 8 caracteres, con letras y números. Ni su RUT ni claves conocidas.' : 'Déjala vacía para no cambiarla. Si la cambias, se cierran sus sesiones abiertas.'} className="sm:col-span-2">
              <span className="relative block">
                <input type={verClave ? 'text' : 'password'} autoComplete="new-password" value={f.clave} onChange={(e) => poner('clave', e.target.value.slice(0, 128))} className={`${inputCls} pr-8`} placeholder={esNuevo ? '' : 'Sin cambios'} />
                <button type="button" onClick={() => setVerClave((v) => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700" aria-label={verClave ? 'Ocultar clave' : 'Mostrar clave'}>
                  {verClave ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </span>
              <MedidorClave clave={f.clave} datos={{ rut: f.rut, nombre: f.nombre, email: f.email }} />
            </Campo>
          )}
          {!esNuevo && (
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
              <button type="button" disabled={guardando} onClick={mandarEnlace} className={BTN.secundario} data-testid="enviar-enlace-clave">
                Enviar enlace para elegir clave
              </button>
              <span className="text-xs text-slate-500">Le llega a {user?.email || 'su correo'}; la clave actual sigue hasta que use el enlace.</span>
            </div>
          )}
        </div>
      </Seccion>

      <Seccion titulo="Rol y estado">
        <div className="grid gap-1.5" role="radiogroup" aria-label="Rol">
          {ROLES.map((r) => (
            <label key={r.id} className={`flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 ${f.rol === r.id ? 'border-emerald-500 bg-emerald-50/50' : 'border-[#efe8dd] hover:bg-slate-50'} ${esYo ? 'cursor-not-allowed opacity-60' : ''}`}>
              <input type="radio" name="rol" value={r.id} checked={f.rol === r.id} disabled={esYo} onChange={() => poner('rol', r.id)} className="mt-0.5 accent-emerald-600" />
              <span><span className="block text-[13px] text-slate-800">{r.id}</span><span className="block text-xs text-slate-500">{r.ayuda}</span></span>
            </label>
          ))}
        </div>
        {esYo && <p className="mt-1 text-xs text-slate-400">No puedes cambiar tu propio rol ni desactivarte: pídeselo a otro administrador.</p>}
        <div className="mt-3">
          <Interruptor checked={f.activo} disabled={esYo} onChange={(v) => poner('activo', v)}
            etiqueta={f.activo ? 'Cuenta activa' : 'Cuenta desactivada'}
            ayuda={f.activo ? 'Puede entrar al sistema.' : 'No puede entrar; sus datos y asignaciones se conservan.'} />
        </div>
      </Seccion>

      <Seccion titulo="Módulos que ve" ayuda="Lo desmarcado desaparece de su menú y el servidor se lo bloquea. Inicio, Bancos, Tickets y Mi perfil los ven todos.">
        <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
          {MODULOS.map((m) => {
            const bloqueado = esYo && m.id === 'admin';
            return (
              <label key={m.id} className={`flex items-center gap-2 text-[13px] text-slate-700 ${bloqueado ? 'opacity-60' : 'cursor-pointer'}`}>
                <input type="checkbox" checked={f.modulos[m.id]} disabled={bloqueado}
                  onChange={(e) => poner('modulos', { ...f.modulos, [m.id]: e.target.checked })} className="accent-emerald-600" />
                {m.nombre}
              </label>
            );
          })}
        </div>
      </Seccion>

      {/* Se guarda en una cuenta que ya existe, y nunca en la propia. */}
      {!esNuevo && f.rol === 'Administrador' && user?.id !== sesion?.id && (
        <Seccion titulo="Perfil">
          <Interruptor checked={f.soloCobranza} onChange={(v) => poner('soloCobranza', v)} etiqueta="Solo Cobranza"
            ayuda={f.soloCobranza ? 'Entra únicamente a Cobranza y a su WhatsApp: no emite facturas, no cambia precios y no ve claves.' : 'Entra a todo lo que permitan los módulos de arriba.'} />
        </Seccion>
      )}

      <Seccion titulo="Empresas" derecha={<span className="text-xs tabular-nums text-slate-500">{asignadas.size} asignada{asignadas.size === 1 ? '' : 's'} de {companies.length}</span>}>
        <Interruptor checked={f.veSoloEmpresasAsignadas} onChange={(v) => poner('veSoloEmpresasAsignadas', v)}
          etiqueta="Solo ve las empresas asignadas"
          ayuda={f.veSoloEmpresasAsignadas ? 'En todo el sistema verá únicamente las empresas marcadas abajo.' : 'Ve todas las empresas de la organización. Las marcadas son «sus» empresas.'} />
        {f.veSoloEmpresasAsignadas && asignadas.size === 0 && (
          <p className="mt-2 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">Con esta opción y ninguna empresa marcada, no verá ninguna empresa.</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="relative min-w-0 flex-1">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar empresa o RUT" className={`${inputCls} pl-7`} />
          </span>
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            <input type="checkbox" checked={soloMarcadas} onChange={(e) => setSoloMarcadas(e.target.checked)} className="accent-emerald-600" /> Solo marcadas
          </label>
        </div>
        <div className="mt-1.5 flex gap-3 text-xs">
          <button type="button" onClick={() => marcarVisibles(true)} className="text-emerald-700 hover:underline">Marcar {q || soloMarcadas ? 'las visibles' : 'todas'}</button>
          <button type="button" onClick={() => marcarVisibles(false)} className="text-slate-500 hover:underline">Desmarcar {q || soloMarcadas ? 'las visibles' : 'todas'}</button>
        </div>
        <div className="mt-1.5 max-h-72 overflow-y-auto rounded-md border border-[#efe8dd]">
          {visibles.length === 0 && <p className="px-3 py-4 text-center text-xs text-slate-400">Ninguna empresa coincide.</p>}
          {visibles.map((c) => {
            const id = String(c.id);
            return (
              <label key={id} className={`flex cursor-pointer items-center gap-2.5 border-b border-slate-100 px-3 py-1.5 last:border-0 ${asignadas.has(id) ? 'bg-emerald-50/40' : 'hover:bg-slate-50'}`}>
                <input type="checkbox" checked={asignadas.has(id)} onChange={() => alternar(id)} className="accent-emerald-600" />
                <span className="min-w-0 flex-1 truncate text-[13px] text-slate-800">{c.razonSocial}</span>
                <span className="shrink-0 tabular-nums text-xs text-slate-400">{formatRut(c.rut || '')}</span>
                {!c.activo && <span className="shrink-0 text-xs text-slate-400">inactiva</span>}
              </label>
            );
          })}
        </div>
      </Seccion>
    </PanelLateral>
  );
}
