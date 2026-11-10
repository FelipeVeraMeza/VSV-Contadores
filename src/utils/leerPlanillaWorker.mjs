// El hilo aislado que lee la planilla de gastos del cliente (ver leerPlanillaAislada.js).
import { parentPort, workerData } from 'node:worker_threads';
import { leerGastos } from '../lib/gastosMenores.js';

try {
    const r = leerGastos(Buffer.from(workerData.bytes), { hoy: workerData.hoy });
    // Solo datos planos de vuelta: nada que arrastre prototipos del hilo.
    parentPort.postMessage({ ok: true, r: JSON.parse(JSON.stringify(r)) });
} catch (e) {
    parentPort.postMessage({ ok: false, error: String(e?.message || e) });
}
