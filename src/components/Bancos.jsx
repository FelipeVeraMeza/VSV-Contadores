import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Landmark, Upload, Loader2, Inbox, List, GitMerge, Receipt, Users, Wallet, CreditCard } from 'lucide-react';
import { Button } from '@/components/ui/button';
import CuentasBancarias from '@/components/bancos/CuentasBancarias';
import MovimientosBancarios from '@/components/bancos/MovimientosBancarios';
import BandejaPagos from '@/components/bancos/BandejaPagos';
import { Cargando } from '@/components/bancos/piezas';
import CargaCartolaModal from '@/components/bancos/modals/CargaCartolaModal';
import CuentaBancariaModal from '@/components/bancos/modals/CuentaBancariaModal';
import { useAuth } from '@/hooks/useAuth';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getMovimientosBancariosApi, uploadCartolaApi, listarCuentasApi, crearCuentaApi, editarCuentaApi,
  archivarCuentaApi, sincronizarCuentaApi,
} from '@/services/bancoService';
import { toast } from '@/components/ui/use-toast';
import { ordenarCartola, duplicadosProbables, etiquetaCuenta } from '@/lib/cartola';

// TESORERÍA Y BANCOS · 06-10-2026 / 07-10-2026
//
// Dos pestañas:
//   · «Pagos por aprobar»: la conciliación de la oficina (Flow + transferencias
//     de la cartola) con visto bueno. Ver BandejaPagos.jsx.
//   · «Movimientos»: las CUENTAS de la empresa (BCI y cualquier otro banco) y la
//     cartola de la elegida, con la vista del contador (saldos, cuadratura,
//     exportar). La cuenta elegida y la conexión quedan guardadas: no hay que
//     volver a entrar al banco ni a la cuenta cada vez.
//
// LA CARGA DE CARTOLA NO FUNCIONABA (06-10): el «Subir Excel» hacía un fetch a
// mano sin la sesión. Ahora usa uploadCartolaApi, con la sesión y la cuenta.
// Caja, Gastos y Clientes (05-12-2026): se cargan al abrirlas, los gráficos pesan.
const PANTALLAS = {
  caja: lazy(() => import('@/components/bancos/Caja')),
  egresos: lazy(() => import('@/components/bancos/Egresos')),
  clientes: lazy(() => import('@/components/bancos/Clientes')),
  tarjetas: lazy(() => import('@/components/bancos/CobroAutomatico')),
  conciliar: lazy(() => import('@/components/contabilidad/ConciliacionBancaria')),
};
const AYUDA = {
  pagos: 'Pagos de Flow y transferencias de la cuenta de la oficina, con su factura propuesta.',
  caja: 'Cuánta plata hay en la oficina, cuánta viene y qué hay que pagar.',
  egresos: 'En qué se fue la plata y con qué documento se respalda.',
  clientes: 'Quién pagó, quién se atrasó y cuánto tarda cada cliente.',
  tarjetas: 'Tarjetas guardadas de tus clientes y los cobros que pides: se cargan 1 o 2 días después.',
  conciliar: 'Los pagos que recibió esta empresa con sus facturas.',
};
const leerJson = async (res) => {
  const d = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(d.message || `El servidor respondió ${res.status}.`);
    e.codigo = d.codigo;
    throw e;
  }
  return d;
};
const llaveSeleccion = (empresa) => `bancos.cuenta.${empresa || 'global'}`;
const leerSeleccion = (empresa) => { try { return localStorage.getItem(llaveSeleccion(empresa)); } catch { return null; } };
const guardarSeleccion = (empresa, v) => { try { localStorage.setItem(llaveSeleccion(empresa), v); } catch { /* sin almacenamiento */ } };

const Bancos = () => {
  const { selectedCompany, user } = useAuth();
  const sid = user?.sessionId;
  const empresaActivaId = selectedCompany?.id || user?.empresa_id;
  const nombreVista = selectedCompany ? (selectedCompany.razon_social || selectedCompany.razonSocial) : 'Todas mis empresas';

  // «Conciliar» es para el banco de una empresa cliente; la oficina usa «Pagos por aprobar».
  const esCliente = Boolean(selectedCompany?.id && !(selectedCompany.esPrincipal ?? selectedCompany.es_principal));
  const queryClient = useQueryClient();
  const [elegida, setPestana] = useState(() => { try { return localStorage.getItem('bancos.pestana') || 'pagos'; } catch { return 'pagos'; } });
  const [seleccion, setSeleccion] = useState(() => leerSeleccion(empresaActivaId));
  const [cartolaPara, setCartolaPara] = useState(null);      // cuenta a la que se sube el Excel
  const [subiendo, setSubiendo] = useState(false);
  const [modal, setModal] = useState(null);                  // { modo, cuenta }
  const [guardandoCuenta, setGuardandoCuenta] = useState(false);
  const [sincronizando, setSincronizando] = useState(null);  // id de la cuenta

  const pestana = elegida === 'conciliar' && !esCliente ? 'pagos' : elegida;
  const cambiarPestana = (p) => { setPestana(p); try { localStorage.setItem('bancos.pestana', p); } catch { /* nada */ } };

  const { data: datosCuentas, isLoading: cargandoCuentas } = useQuery({
    queryKey: ['cuentas-bancarias', empresaActivaId || 'Global'],
    queryFn: async () => leerJson(await listarCuentasApi(sid, empresaActivaId)),
    enabled: !!sid && pestana === 'movimientos',
  });
  const cuentas = useMemo(() => datosCuentas?.cuentas || [], [datosCuentas]);

  const { data: movimientos = [], isLoading } = useQuery({
    queryKey: ['movimientos-bancarios', empresaActivaId || 'Global'],
    queryFn: async () => leerJson(await getMovimientosBancariosApi(sid, empresaActivaId)),
    enabled: !!sid && pestana === 'movimientos',
  });

  // La cuenta elegida: la recordada para esta empresa, o la primera (BCI va
  // primero). Con una sola cuenta no hay «todas».
  useEffect(() => { setSeleccion(leerSeleccion(empresaActivaId)); }, [empresaActivaId]);
  useEffect(() => {
    if (!cuentas.length) return;
    const valida = seleccion === 'todas' ? cuentas.length > 1 : cuentas.some((c) => c.id === seleccion);
    if (!valida) setSeleccion(cuentas[0].id);
  }, [cuentas, seleccion]);
  const elegir = (v) => { setSeleccion(v); guardarSeleccion(empresaActivaId, v); };

  const cuentaActiva = cuentas.find((c) => c.id === seleccion) || null;
  const movimientosVista = useMemo(
    () => (cuentaActiva ? movimientos.filter((m) => m.cuentaId === cuentaActiva.id) : movimientos),
    [movimientos, cuentaActiva]);

  // El saldo de cada cuenta: el de su último movimiento en el orden real.
  const saldos = useMemo(() => {
    const repetidos = duplicadosProbables(movimientos);
    const porCuenta = new Map();
    for (const m of movimientos) {
      if (repetidos.has(m.id) || !m.cuentaId) continue;
      if (!porCuenta.has(m.cuentaId)) porCuenta.set(m.cuentaId, []);
      porCuenta.get(m.cuentaId).push(m);
    }
    const salida = new Map();
    for (const [id, lista] of porCuenta) {
      const ultimo = ordenarCartola(lista).at(-1);
      if (ultimo) salida.set(id, { saldo: ultimo.saldo, fecha: ultimo.fecha });
    }
    return salida;
  }, [movimientos]);

  const refrescar = () => {
    queryClient.invalidateQueries({ queryKey: ['cuentas-bancarias'] });
    queryClient.invalidateQueries({ queryKey: ['movimientos-bancarios'] });
  };

  // ---------------------------------------------------------------- acciones
  const subirCartola = async (movimientosLimpios) => {
    if (!cartolaPara) return false;
    setSubiendo(true);
    try {
      const data = await leerJson(await uploadCartolaApi(sid, null, movimientosLimpios, cartolaPara.id));
      toast({ title: 'Cartola cargada', description: data.message });
      elegir(cartolaPara.id);
      setCartolaPara(null);
      refrescar();
      return true;
    } catch (error) {
      toast({ variant: 'destructive', title: 'No se pudo subir la cartola', description: error.message });
      return false;
    } finally {
      setSubiendo(false);
    }
  };

  const sincronizar = async (cuenta, credenciales = {}) => {
    setSincronizando(cuenta.id);
    setModal(null);
    try {
      const data = await leerJson(await sincronizarCuentaApi(sid, cuenta.id, credenciales));
      toast({ title: `${etiquetaCuenta(cuenta)} actualizada`, description: data.message });
      elegir(cuenta.id);
    } catch (error) {
      if (error.codigo === 'SIN_CREDENCIALES') setModal({ modo: 'conectar', cuenta });
      else toast({ variant: 'destructive', title: 'No se pudo actualizar desde el banco', description: error.message });
    } finally {
      setSincronizando(null);
      refrescar();
    }
  };

  const pedirSincronizar = (cuenta) => {
    if (cuenta.conexionGuardada) sincronizar(cuenta);
    else setModal({ modo: 'conectar', cuenta });
  };

  const guardarCuenta = async (datos) => {
    const { modo, cuenta } = modal || {};
    if (modo === 'conectar') return sincronizar(cuenta, datos);
    setGuardandoCuenta(true);
    try {
      const r = modo === 'nueva'
        ? await leerJson(await crearCuentaApi(sid, { empresaId: selectedCompany?.id, ...datos }))
        : await leerJson(await editarCuentaApi(sid, cuenta.id, datos));
      toast({ title: r.message || 'Listo' });
      if (modo === 'nueva' && r.cuenta?.id) elegir(r.cuenta.id);
      // «Olvidar conexión» deja el modal abierto con la cuenta al día.
      if (datos.olvidarConexion) setModal({ modo: 'editar', cuenta: r.cuenta });
      else setModal(null);
      refrescar();
    } catch (error) {
      toast({ variant: 'destructive', title: 'No se pudo guardar la cuenta', description: error.message });
    } finally {
      setGuardandoCuenta(false);
    }
  };

  const archivar = async () => {
    setGuardandoCuenta(true);
    try {
      const r = await leerJson(await archivarCuentaApi(sid, modal.cuenta.id));
      toast({ title: r.message });
      setModal(null);
      refrescar();
    } catch (error) {
      toast({ variant: 'destructive', title: 'No se pudo archivar', description: error.message });
    } finally {
      setGuardandoCuenta(false);
    }
  };

  // El botón de arriba sube a la cuenta elegida; sin cuenta, primero se crea.
  const subirDesdeArriba = () => {
    if (cuentaActiva) return setCartolaPara(cuentaActiva);
    if (cuentas.length === 1) return setCartolaPara(cuentas[0]);
    if (!cuentas.length) {
      if (!selectedCompany?.id) return toast({ variant: 'destructive', title: 'Elige la empresa', description: 'Selecciona la empresa dueña de la cuenta.' });
      return setModal({ modo: 'nueva', cuenta: null });
    }
    toast({ title: 'Elige la cuenta', description: 'Toca la tarjeta de la cuenta a la que pertenece la cartola.' });
  };

  const Pestana = ({ id, icono: Icono, texto }) => (
    <button role="tab" aria-selected={pestana === id} onClick={() => cambiarPestana(id)}
      className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs border ${pestana === id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-[#efe8dd] hover:bg-slate-50'}`}>
      <Icono size={13} /> {texto}
    </button>
  );

  return (
    <div className="flex flex-col h-full animate-in fade-in duration-500 gap-3">
      <CargaCartolaModal
        isOpen={Boolean(cartolaPara)}
        setIsOpen={(o) => { if (!o) setCartolaPara(null); }}
        onCartolaCargada={subirCartola}
        cuenta={cartolaPara}
        isUploading={subiendo}
      />
      <CuentaBancariaModal
        abierto={Boolean(modal)}
        cerrar={() => setModal(null)}
        modo={modal?.modo}
        cuenta={modal?.cuenta}
        ocupado={guardandoCuenta || Boolean(sincronizando)}
        onGuardar={guardarCuenta}
        onArchivar={archivar}
      />

      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 bg-white px-4 py-3 rounded-xl border border-[#efe8dd]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="hidden md:block p-2 rounded-lg bg-emerald-50 text-emerald-700"><Landmark size={20} /></div>
          <div className="min-w-0">
            <h1 className="text-[20px] md:text-[22px] font-semibold tracking-[-0.01em] text-slate-900">Tesorería y bancos</h1>
            <p className="text-xs text-slate-500">
              {AYUDA[pestana] || <>Cuentas y cartolas de: <span className="font-medium text-slate-700">{nombreVista}</span></>}
            </p>
          </div>
        </div>
        <div className="fila-desliza flex md:flex-wrap xl:flex-nowrap xl:shrink-0 items-center gap-2" role="tablist" aria-label="Partes de Bancos">
          <Pestana id="pagos" icono={Inbox} texto="Pagos por aprobar" />
          {esCliente && <Pestana id="conciliar" icono={GitMerge} texto="Conciliar" />}
          <Pestana id="caja" icono={Wallet} texto="Caja" />
          <Pestana id="egresos" icono={Receipt} texto="Gastos" />
          <Pestana id="clientes" icono={Users} texto="Clientes" />
          <Pestana id="tarjetas" icono={CreditCard} texto="Cobro con tarjeta" />
          <Pestana id="movimientos" icono={List} texto="Cuentas y movimientos" />
          {pestana === 'movimientos' && (
            <Button variant="outline" disabled={subiendo}
              className="h-8 px-3 text-xs border-[#efe8dd] text-slate-700 hover:bg-slate-100 rounded-md bg-white"
              onClick={subirDesdeArriba}>
              {subiendo ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Upload className="h-3.5 w-3.5 mr-1.5" />}
              Subir cartola
            </Button>
          )}
        </div>
      </div>

      {pestana === 'pagos' ? (
        <BandejaPagos />
      ) : PANTALLAS[pestana] ? (
        <Suspense fallback={<Cargando />}>{React.createElement(PANTALLAS[pestana])}</Suspense>
      ) : (
        <>
          {cargandoCuentas ? (
            <div className="h-[150px] rounded-lg border border-[#efe8dd] bg-white flex items-center justify-center"><Loader2 className="animate-spin text-slate-400" /></div>
          ) : (
            <CuentasBancarias
              cuentas={cuentas}
              saldos={saldos}
              seleccion={cuentaActiva ? cuentaActiva.id : 'todas'}
              onSeleccionar={elegir}
              onAgregar={() => setModal({ modo: 'nueva', cuenta: null })}
              onEditar={(c) => setModal({ modo: 'editar', cuenta: c })}
              onSincronizar={pedirSincronizar}
              onSubir={(c) => setCartolaPara(c)}
              sincronizando={sincronizando}
              vistaGlobal={!selectedCompany}
              puedeAgregar={Boolean(selectedCompany?.id)}
              totalMovimientos={movimientos.length}
            />
          )}
          {isLoading ? (
            <div className="flex-1 flex items-center justify-center py-12"><Loader2 className="animate-spin text-slate-400" /></div>
          ) : (
            <MovimientosBancarios movimientos={movimientosVista} cuenta={cuentaActiva} nombreEmpresa={cuentaActiva?.razonSocial || nombreVista} />
          )}
        </>
      )}
    </div>
  );
};

export default Bancos;
