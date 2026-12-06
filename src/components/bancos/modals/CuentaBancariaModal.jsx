import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, Lock, ShieldCheck, Archive } from 'lucide-react';
import { BANCOS, bancoConRobot, nombreBanco, etiquetaCuenta } from '@/lib/cartola';

// UNA CUENTA BANCARIA · 07-10-2026
// Tres usos del mismo formulario:
//   · 'nueva'    → banco, tipo, número, alias y (si el banco tiene robot) la
//                  conexión, que por defecto QUEDA GUARDADA.
//   · 'editar'   → lo mismo, más «olvidar conexión» y «archivar».
//   · 'conectar' → solo RUT y clave: lo que se pide al sincronizar una cuenta
//                  que todavía no tiene la conexión guardada.
// La clave nunca vuelve del servidor: de una conexión guardada solo se ve el
// RUT enmascarado y la fecha.
const TIPOS = [
    { id: 'corriente', texto: 'Cuenta corriente' },
    { id: 'vista', texto: 'Cuenta vista / RUT' },
    { id: 'ahorro', texto: 'Cuenta de ahorro' },
    { id: 'otra', texto: 'Otra' },
];
const campo = 'h-8 text-xs bg-white border-[#efe8dd] text-slate-700';
const etiqueta = 'block text-[11px] text-slate-500 mb-1';
const fecha = (f) => (f ? new Date(f).toLocaleDateString('es-CL') : '');

const CuentaBancariaModal = ({ abierto, cerrar, modo = 'nueva', cuenta = null, ocupado = false, onGuardar, onArchivar }) => {
    const [banco, setBanco] = useState('BCI');
    const [tipo, setTipo] = useState('corriente');
    const [numero, setNumero] = useState('');
    const [alias, setAlias] = useState('');
    const [usuario, setUsuario] = useState('');
    const [clave, setClave] = useState('');
    const [guardar, setGuardar] = useState(true);
    const [cambiarConexion, setCambiarConexion] = useState(false);
    const [confirmarArchivo, setConfirmarArchivo] = useState(false);

    useEffect(() => {
        if (!abierto) return;
        setBanco(cuenta?.banco || 'BCI');
        setTipo(cuenta?.tipo || 'corriente');
        setNumero(cuenta?.numeroCuenta || '');
        setAlias(cuenta?.alias || '');
        setUsuario(''); setClave(''); setGuardar(true);
        setCambiarConexion(false); setConfirmarArchivo(false);
    }, [abierto, cuenta]);

    const conRobot = bancoConRobot(banco);
    const guardada = modo === 'editar' && cuenta?.conexionGuardada && banco === cuenta?.banco;
    const pideConexion = modo === 'conectar' || (conRobot && (!guardada || cambiarConexion));

    const enviar = () => {
        const credenciales = usuario || clave ? { usuario, clave } : {};
        if (modo === 'conectar') return onGuardar({ ...credenciales, guardar });
        const datos = { banco, tipo, numeroCuenta: numero, alias };
        // En una cuenta nueva sin «guardar», la conexión no se manda: se pedirá
        // al sincronizar.
        if (conRobot && (guardar || modo === 'editar')) Object.assign(datos, credenciales);
        return onGuardar(datos);
    };

    const titulo = modo === 'nueva' ? 'Agregar cuenta bancaria' : modo === 'editar' ? 'Editar cuenta' : `Conectar ${nombreBanco(cuenta?.banco)}`;

    return (
        <Dialog open={abierto} onOpenChange={(o) => !ocupado && !o && cerrar()}>
            <DialogContent className="sm:max-w-[460px] bg-white border-[#efe8dd] text-slate-700">
                <DialogHeader>
                    <DialogTitle className="text-base font-semibold text-slate-900">{titulo}</DialogTitle>
                    <DialogDescription className="text-xs text-slate-500">
                        {modo === 'conectar'
                            ? <>Para descargar la cartola de <b className="text-slate-700">{etiquetaCuenta(cuenta)}</b> se entra a la banca en línea con estos datos.</>
                            : 'Cada cuenta tiene su propia cartola. BCI se sincroniza solo; los demás bancos se cargan con el Excel de la banca en línea.'}
                    </DialogDescription>
                </DialogHeader>

                {modo !== 'conectar' && (
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className={etiqueta} htmlFor="cb-banco">Banco</label>
                            <select id="cb-banco" value={banco} onChange={(e) => setBanco(e.target.value)} disabled={ocupado}
                                className={`${campo} w-full rounded-md border px-2`}>
                                {BANCOS.map((b) => <option key={b.id} value={b.id}>{b.nombre}{b.robot ? ' · automático' : ''}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className={etiqueta} htmlFor="cb-tipo">Tipo</label>
                            <select id="cb-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} disabled={ocupado}
                                className={`${campo} w-full rounded-md border px-2`}>
                                {TIPOS.map((t) => <option key={t.id} value={t.id}>{t.texto}</option>)}
                            </select>
                        </div>
                        <div>
                            <label className={etiqueta} htmlFor="cb-numero">N° de cuenta</label>
                            <Input id="cb-numero" value={numero} onChange={(e) => setNumero(e.target.value)} disabled={ocupado}
                                placeholder="Ej: 70809538" inputMode="numeric" className={campo} />
                        </div>
                        <div>
                            <label className={etiqueta} htmlFor="cb-alias">Nombre corto (opcional)</label>
                            <Input id="cb-alias" value={alias} onChange={(e) => setAlias(e.target.value)} disabled={ocupado}
                                placeholder="Ej: Cuenta principal" maxLength={80} className={campo} />
                        </div>
                    </div>
                )}

                {modo !== 'conectar' && !conRobot && (
                    <p className="text-[11px] text-slate-500 bg-slate-50 rounded-md px-2.5 py-2">
                        {nombreBanco(banco)} todavía no tiene descarga automática: su cartola se sube con «Subir cartola» (Excel o CSV).
                    </p>
                )}

                {guardada && !cambiarConexion && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-100 bg-emerald-50 px-2.5 py-2 text-xs">
                        <span className="flex items-center gap-1.5 text-emerald-800">
                            <ShieldCheck size={14} /> Conexión guardada · {cuenta.usuarioMascara}{cuenta.credencialesAt ? ` · desde ${fecha(cuenta.credencialesAt)}` : ''}
                        </span>
                        <span className="flex gap-2">
                            <button type="button" onClick={() => setCambiarConexion(true)} className="text-blue-700 hover:underline">Cambiar clave</button>
                            <button type="button" onClick={() => onGuardar({ olvidarConexion: true })} disabled={ocupado} className="text-rose-700 hover:underline">Olvidar</button>
                        </span>
                    </div>
                )}

                {pideConexion && (
                    <div className="space-y-2 rounded-md border border-[#efe8dd] px-3 py-2.5">
                        <p className="text-[11px] text-slate-500 flex items-center gap-1.5"><Lock size={12} /> Acceso a la banca en línea (empresa o apoderado)</p>
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label className={etiqueta} htmlFor="cb-rut">RUT de acceso</label>
                                <Input id="cb-rut" value={usuario} onChange={(e) => setUsuario(e.target.value)} disabled={ocupado}
                                    placeholder="12.345.678-9" autoComplete="off" className={campo} />
                            </div>
                            <div>
                                <label className={etiqueta} htmlFor="cb-clave">Clave</label>
                                <Input id="cb-clave" type="password" value={clave} onChange={(e) => setClave(e.target.value)} disabled={ocupado}
                                    placeholder="••••••••" autoComplete="new-password" className={campo} />
                            </div>
                        </div>
                        {/* 05-12-2026: el robot entra 6 veces al día; con la clave de una persona
                            puede cerrarle la sesión o bloquearla. */}
                        <p className="text-[11px] text-slate-500">
                            Mejor un usuario <b>solo de consulta</b> creado para el sistema en la banca de empresas (en BCI: Administración › Usuarios, perfil de consulta de cartolas), no la clave personal de un socio.
                        </p>
                        {modo !== 'editar' && (
                            <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
                                <input type="checkbox" checked={guardar} onChange={(e) => setGuardar(e.target.checked)} disabled={ocupado} className="mt-0.5" />
                                <span>Guardar la conexión para no volver a ingresarla. Queda cifrada; nadie puede verla, solo usarla para descargar la cartola.</span>
                            </label>
                        )}
                    </div>
                )}

                {modo === 'editar' && confirmarArchivo && (
                    <p className="text-xs text-amber-800 bg-amber-50 rounded-md px-2.5 py-2">
                        La cuenta deja de aparecer y su conexión se borra. Sus movimientos se conservan (siguen en «Todas las cuentas»).
                    </p>
                )}

                <DialogFooter className="gap-2 sm:justify-between">
                    {modo === 'editar' ? (
                        <Button variant="ghost" disabled={ocupado}
                            onClick={() => (confirmarArchivo ? onArchivar() : setConfirmarArchivo(true))}
                            className="h-8 text-xs text-rose-700 hover:bg-rose-50">
                            <Archive size={13} className="mr-1.5" /> {confirmarArchivo ? 'Sí, archivar' : 'Archivar cuenta'}
                        </Button>
                    ) : <span />}
                    <div className="flex gap-2">
                        <Button variant="outline" onClick={cerrar} disabled={ocupado} className="h-8 text-xs border-[#efe8dd] text-slate-600">Cancelar</Button>
                        <Button onClick={enviar} disabled={ocupado || (modo === 'conectar' && (!usuario || !clave))}
                            className="h-8 text-xs bg-slate-900 text-white hover:bg-slate-800">
                            {ocupado ? <Loader2 className="animate-spin h-3.5 w-3.5 mr-1.5" /> : null}
                            {modo === 'conectar' ? 'Conectar y descargar' : modo === 'nueva' ? 'Agregar cuenta' : 'Guardar cambios'}
                        </Button>
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default CuentaBancariaModal;
