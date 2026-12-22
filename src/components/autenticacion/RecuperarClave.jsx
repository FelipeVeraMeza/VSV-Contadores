// ============================================================================
// ¿OLVIDASTE TU CLAVE? — los dos pasos públicos (28-10-2026)
// ----------------------------------------------------------------------------
//   /recuperar-clave            → escribe su RUT y se le manda un enlace
//   /restablecer-clave?token=…  → elige la clave nueva
//
// El enlace llega SIEMPRE al correo que la cuenta ya tenía registrado; acá no
// se pide ningún correo. Y la respuesta es la misma exista o no la cuenta.
// ============================================================================
import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2, Mail, KeyRound, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { API_BASE_URL } from '../../../config.js';
import { claveAceptable } from '@/lib/politicaClave';
import MedidorClave from './MedidorClave';

const enviar = async (ruta, cuerpo) => {
  const res = await fetch(`${API_BASE_URL}${ruta}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
  const d = await res.json().catch(() => ({}));
  return { ok: res.ok && d.success !== false, message: d.message, problemas: d.problemas };
};

function Marco({ icono: Icono, titulo, sub, children }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#fdfcf9] via-[#f4eee3] to-[#eadfce] px-4">
      <div className="w-full max-w-sm rounded-2xl border border-[#efe8dd] bg-white p-7 shadow-sm">
        <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl bg-[#199b4d]/10">
          <Icono className="h-5 w-5 text-emerald-600" />
        </div>
        <h1 className="text-xl font-bold text-[#1a1c1e]">{titulo}</h1>
        <p className="mt-1 text-sm text-slate-500">{sub}</p>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}

const claseInput = 'w-full rounded-lg border border-[#e5ddd0] bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/20';
const claseBoton = 'flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-40';

export function RecuperarClave() {
  const [rut, setRut] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [mensaje, setMensaje] = useState(null);

  const pedir = async (e) => {
    e.preventDefault();
    setEnviando(true);
    try {
      const r = await enviar('/auth/olvide-clave', { identificador: rut.trim() });
      setMensaje({ ok: r.ok, texto: r.message || 'Si los datos corresponden a una cuenta, te enviamos un enlace al correo registrado.' });
    } catch {
      setMensaje({ ok: false, texto: 'No se pudo conectar con el servidor.' });
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Marco icono={Mail} titulo="¿Olvidaste tu clave?" sub="Escribe tu RUT y te mandamos un enlace al correo que tienes registrado con nosotros.">
      {mensaje?.ok ? (
        <div className="space-y-4">
          <p className="rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">{mensaje.texto}</p>
          <Link to="/login" className="block text-center text-sm font-bold text-emerald-600 hover:underline">Volver a entrar</Link>
        </div>
      ) : (
        <form onSubmit={pedir} className="space-y-4">
          <label className="block">
            <span className="text-xs font-bold text-slate-700">RUT (sin dígito verificador)</span>
            <input className={`${claseInput} mt-1`} value={rut} onChange={(e) => setRut(e.target.value)} placeholder="12345678" inputMode="numeric" autoFocus />
          </label>
          {mensaje && !mensaje.ok && <p className="text-sm text-red-600">{mensaje.texto}</p>}
          <button type="submit" disabled={!rut.trim() || enviando} className={claseBoton}>
            {enviando && <Loader2 className="h-4 w-4 animate-spin" />} Enviar enlace
          </button>
          <Link to="/login" className="block text-center text-xs font-bold text-slate-400 hover:text-slate-600">Volver</Link>
        </form>
      )}
    </Marco>
  );
}

export function RestablecerClave() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') || '';
  // Viene de la invitación al crear la cuenta (01-12-2026), no de «olvidé mi clave».
  const bienvenida = params.get('bienvenida') === '1';
  const [clave, setClave] = useState('');
  const [repetida, setRepetida] = useState('');
  const [ver, setVer] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [estado, setEstado] = useState(null);

  // La misma regla del servidor (src/lib/politicaClave.js). El RUT y el nombre
  // los mira el servidor, que sabe de qué cuenta es el enlace.
  const largoOk = claveAceptable(clave);
  const iguales = clave === repetida;

  const guardar = async (e) => {
    e.preventDefault();
    setEnviando(true);
    try {
      const r = await enviar('/auth/restablecer-clave', { token, clave });
      setEstado({ ok: r.ok, texto: r.message, problemas: r.problemas });
    } catch {
      setEstado({ ok: false, texto: 'No se pudo conectar con el servidor.' });
    } finally {
      setEnviando(false);
    }
  };

  if (estado?.ok) {
    return (
      <Marco icono={CheckCircle2} titulo={bienvenida ? 'Cuenta lista' : 'Clave cambiada'} sub={bienvenida ? 'Ya puedes entrar con tu RUT (sin dígito verificador) y la clave que elegiste.' : (estado.texto || 'Ya puedes entrar con tu clave nueva.')}>
        <button onClick={() => navigate('/login', { replace: true })} className={claseBoton}>Entrar</button>
      </Marco>
    );
  }

  return (
    <Marco icono={KeyRound} titulo={bienvenida ? 'Elige tu clave' : 'Elige tu clave nueva'} sub={bienvenida ? 'Con ella y tu RUT vas a entrar a Simple Pyme. Mínimo 8 caracteres, con letras y números.' : 'Mínimo 8 caracteres, con letras y números. Al guardarla se cierran tus sesiones abiertas en otros equipos.'}>
      {!token ? (
        <div className="space-y-4">
          <p className="text-sm text-red-600">Este enlace está incompleto. Pide uno nuevo.</p>
          <Link to="/recuperar-clave" className="block text-center text-sm font-bold text-emerald-600 hover:underline">Pedir otro enlace</Link>
        </div>
      ) : (
        <form onSubmit={guardar} className="space-y-4">
          <label className="block">
            <span className="text-xs font-bold text-slate-700">Clave nueva</span>
            <span className="relative mt-1 block">
              <input type={ver ? 'text' : 'password'} className={`${claseInput} pr-9`} value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="new-password" autoFocus />
              <button type="button" onClick={() => setVer(v => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400" aria-label={ver ? 'Ocultar clave' : 'Mostrar clave'}>
                {ver ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </span>
            <MedidorClave clave={clave} />
          </label>
          <label className="block">
            <span className="text-xs font-bold text-slate-700">Repítela</span>
            <input type={ver ? 'text' : 'password'} className={`${claseInput} mt-1`} value={repetida} onChange={(e) => setRepetida(e.target.value)} autoComplete="new-password" />
            {repetida && !iguales && <span className="mt-1 block text-xs text-red-600">No coinciden.</span>}
          </label>
          {estado && !estado.ok && (
            <p className="text-sm text-red-600">
              {estado.texto}{' '}
              {/* Si lo rechazado fue la clave, el enlace sigue sirviendo: solo hay que elegir otra. */}
              {!estado.problemas?.length && <Link to="/recuperar-clave" className="font-bold underline">Pedir otro enlace</Link>}
            </p>
          )}
          <button type="submit" disabled={!largoOk || !iguales || enviando} className={claseBoton}>
            {enviando && <Loader2 className="h-4 w-4 animate-spin" />} Guardar clave
          </button>
        </form>
      )}
    </Marco>
  );
}
