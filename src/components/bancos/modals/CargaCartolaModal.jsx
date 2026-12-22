import { useState, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { FileSpreadsheet, Loader2, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { leerFilasCartola, etiquetaCuenta } from '@/lib/cartola';

// CARGAR CARTOLA · 07-10-2026
// El lector buscaba las columnas exactas de la cartola BCI (FECHA, MOVIMIENTO,
// N DOCUMENTO…) y pasaba la glosa a MAYÚSCULAS: con otro banco no encontraba
// nada, y con BCI la misma cartola subida por Excel y por el robot entraba dos
// veces (abril-2026). Ahora lee con lib/cartola.js (sinónimos de los bancos
// chilenos, monto con signo, fechas en cualquier formato), conserva la glosa
// como viene y MUESTRA lo que leyó antes de guardar: cuántos movimientos, de
// qué fecha a qué fecha y qué filas no se pudieron leer.
const clp = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
const dia = (f) => (f ? f.split('-').reverse().join('-') : '—');

const CargaCartolaModal = ({ isOpen, setIsOpen, onCartolaCargada, isUploading, cuenta }) => {
    const [archivo, setArchivo] = useState(null);
    const [lectura, setLectura] = useState(null);
    const [leyendo, setLeyendo] = useState(false);
    const [error, setError] = useState('');
    const fileInputRef = useRef(null);

    const reiniciar = () => {
        setArchivo(null); setLectura(null); setError('');
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const elegir = (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        setArchivo(f); setLectura(null); setError(''); setLeyendo(true);
        const reader = new FileReader();
        reader.onload = async (ev) => {
            try {
                const { read, utils } = await import('xlsx');
                const libro = read(new Uint8Array(ev.target.result), { type: 'array' });
                const hoja = libro.Sheets[libro.SheetNames[0]];
                const filas = utils.sheet_to_json(hoja, { header: 1, raw: true, defval: '' });
                const r = leerFilasCartola(filas);
                if (r.motivo) setError(r.motivo);
                else if (!r.movimientos.length) setError('El archivo no tiene movimientos con fecha y monto.');
                setLectura(r);
            } catch {
                setError('El archivo está dañado o no es una planilla (Excel o CSV).');
            } finally {
                setLeyendo(false);
            }
        };
        reader.onerror = () => { setError('No se pudo leer el archivo.'); setLeyendo(false); };
        reader.readAsArrayBuffer(f);
    };

    const movs = lectura?.movimientos || [];
    const fechas = movs.map((m) => m.fecha).sort();
    const abonos = movs.reduce((s, m) => s + m.abono, 0);
    const cargos = movs.reduce((s, m) => s + m.cargo, 0);
    const ocupado = leyendo || isUploading;

    const guardar = async () => {
        const ok = await onCartolaCargada(movs);
        if (ok !== false) reiniciar();
    };

    return (
        <Dialog open={isOpen} onOpenChange={(open) => { if (!ocupado) { setIsOpen(open); if (!open) reiniciar(); } }}>
            <DialogContent className="sm:max-w-[520px] bg-white border-[#efe8dd] text-slate-700">
                <DialogHeader>
                    <DialogTitle className="text-base font-semibold text-slate-900">Subir cartola</DialogTitle>
                    <DialogDescription className="text-xs text-slate-500">
                        {cuenta ? <>A la cuenta <b className="text-slate-700">{etiquetaCuenta(cuenta)}</b>. </> : null}
                        Excel o CSV descargado de la banca en línea (BCI, Santander, Chile, Estado, Itaú, Scotiabank u otro).
                        Lo que ya estaba cargado no se repite.
                    </DialogDescription>
                </DialogHeader>

                <label className="relative flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-[#e2d8c8] bg-slate-50 hover:bg-white px-4 py-6 cursor-pointer text-center">
                    <FileSpreadsheet className="h-8 w-8 text-blue-600/80" />
                    <span className="text-sm text-blue-700">{archivo ? archivo.name : 'Seleccionar archivo'}</span>
                    <span className="text-xs text-slate-400">.xlsx · .xls · .csv</span>
                    <input ref={fileInputRef} type="file" accept=".csv,.xls,.xlsx" onChange={elegir} disabled={ocupado}
                        className="absolute inset-0 opacity-0 cursor-pointer" />
                </label>

                {leyendo && <p className="text-xs text-slate-500 flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" /> Leyendo el archivo…</p>}
                {error && (
                    <p className="text-xs text-rose-700 bg-rose-50 border border-rose-100 rounded-md px-2.5 py-2 flex gap-1.5">
                        <AlertTriangle size={13} className="mt-px shrink-0" /> {error}
                    </p>
                )}
                {movs.length > 0 && (
                    <div className="rounded-md border border-[#efe8dd] text-xs">
                        <div className="px-3 py-2 flex items-center gap-1.5 text-emerald-700 border-b border-[#efe8dd]">
                            <CheckCircle2 size={13} /> {movs.length} movimientos del {dia(fechas[0])} al {dia(fechas[fechas.length - 1])}
                        </div>
                        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 px-3 py-2 tabular-nums">
                            <dt className="text-slate-500">Abonos</dt><dd className="text-right text-emerald-700">{clp(abonos)}</dd>
                            <dt className="text-slate-500">Cargos</dt><dd className="text-right text-rose-600">{clp(cargos)}</dd>
                            {lectura.ignoradas > 0 && <><dt className="text-slate-500">Filas sin fecha (totales, notas)</dt><dd className="text-right text-slate-500">{lectura.ignoradas} ignoradas</dd></>}
                        </dl>
                        {lectura.errores.length > 0 && (
                            <p className="px-3 py-2 border-t border-[#efe8dd] text-amber-700">
                                {lectura.errores.length} fila(s) con monto ilegible no se guardarán (filas {lectura.errores.slice(0, 8).map((e) => e.fila).join(', ')}{lectura.errores.length > 8 ? '…' : ''}).
                            </p>
                        )}
                    </div>
                )}

                <DialogFooter>
                    <Button variant="outline" onClick={() => { setIsOpen(false); reiniciar(); }} disabled={ocupado} className="h-8 text-xs border-[#efe8dd] text-slate-600">Cancelar</Button>
                    <Button onClick={guardar} disabled={ocupado || !movs.length || !cuenta} className="h-8 text-xs bg-emerald-600 text-white hover:bg-emerald-700">
                        {isUploading ? <><Loader2 className="animate-spin h-3.5 w-3.5 mr-1.5" /> Guardando…</> : `Guardar ${movs.length || ''} movimientos`}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default CargaCartolaModal;
