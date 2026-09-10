import React from 'react';
import { motion } from 'framer-motion';
import { 
    ShieldCheck, AlertTriangle, Calendar, 
    Bell, Brain, Loader2 
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { useQuery } from '@tanstack/react-query';
import { getRentaMetricsApi } from '@/services/rentaService';

const OperacionRentaDashboard = ({ empresaId }) => {
    const { user } = useAuth();

    const { data: rentaData, isLoading } = useQuery({
        queryKey: ['renta-metrics', empresaId],
        queryFn: async () => {
            const res = await getRentaMetricsApi(user?.sessionId, empresaId);
            if (!res.ok) throw new Error("Error al obtener métricas de renta");
            return res.json();
        },
        enabled: !!empresaId && !!user?.sessionId,
        staleTime: 1000 * 60 * 15, // 15 minutos de caché analítica
    });

    const showToast = (desc) => toast({ 
        title: "Asistente IA", 
        description: desc || "Funcionalidad en desarrollo" 
    });

    if (isLoading) {
        return (
            <div className="flex flex-col items-center justify-center py-20">
                <Loader2 className="h-10 w-10 text-teal-500 animate-spin mb-4" />
                <p className="text-slate-500 animate-pulse uppercase tracking-widest text-[10px] font-black">
                    Calculando Capital Propio Tributario...
                </p>
            </div>
        );
    }

    // SIN DATOS NO SE INVENTA NADA (10-09-2026).
    //
    // Antes cada tarjeta tenía un valor de respaldo escrito a mano:
    //
    //     cumplimiento  || 'Al día'          <- con un escudo VERDE
    //     regimen       || 'Propyme General'
    //     liquidez      || '1.85'
    //     endeudamiento || 45
    //     rentabilidad  || 12.5
    //
    // Cuando el servidor no respondía —que es SIEMPRE, porque el módulo no
    // está construido— la pantalla mostraba igual esas cifras. El usuario veía
    // «Estado Cumplimiento: Al día» en verde para cualquier empresa.
    //
    // Se quitó el backend que las inventaba, pero el respaldo del frontend
    // seguía afirmando lo mismo: el mismo bug, una capa más arriba. Comprobado
    // en el navegador, no deducido.
    const sinDatos = !rentaData;

    const summaryCards = [
        { title: 'Régimen Tributario', value: rentaData?.regimen, icon: ShieldCheck, color: 'text-green-400' },
        { title: 'Estado Cumplimiento', value: rentaData?.cumplimiento, icon: ShieldCheck, color: 'text-green-400' },
        { title: 'Próxima Declaración', value: rentaData?.proximaDeclaracion, icon: Calendar, color: 'text-blue-600' },
        { title: 'Observaciones SII', value: rentaData ? `${rentaData.observacionesCount || 0} Pendientes` : null, icon: AlertTriangle, color: 'text-yellow-400' },
    ];

    const kpiCards = [
        { title: 'Liquidez', value: rentaData?.kpis?.liquidez, description: 'Activo Cte / Pasivo Cte' },
        { title: 'Endeudamiento', value: rentaData?.kpis?.endeudamiento != null ? `${rentaData.kpis.endeudamiento}%` : null, description: 'Pasivo Total / Patrimonio' },
        { title: 'Rentabilidad', value: rentaData?.kpis?.rentabilidad != null ? `${rentaData.kpis.rentabilidad}%` : null, description: 'Utilidad / Ingresos' },
    ];

    return (
        <div className="space-y-8">
            {/* Se dice que el modulo no esta construido, en vez de rellenar las
                tarjetas con cifras de ejemplo. Un modulo vacio no engana a
                nadie; uno que afirma «Al dia» en verde, si. */}
            {sinDatos && (
                <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
                    <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
                    <div>
                        <p className="text-sm font-semibold text-amber-900">
                            Operacion Renta todavia no esta construido
                        </p>
                        <p className="text-sm text-amber-800 mt-0.5">
                            Las cifras que aparecian aqui eran de ejemplo y se retiraron:
                            no salian de la contabilidad de esta empresa. No tomes decisiones
                            con esta pantalla hasta que el modulo lea datos reales.
                        </p>
                    </div>
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                {summaryCards.map((card, index) => {
                    const Icon = card.icon;
                    return (
                        <motion.div
                            key={index}
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.5, delay: index * 0.1 }}
                            className="bg-slate-50 p-6 rounded-xl border border-[#efe8dd] hover:bg-slate-100 transition-colors"
                        >
                            <div className="flex items-center space-x-4">
                                <Icon className={`h-8 w-8 ${card.color}`} />
                                <div>
                                    <p className="text-sm text-slate-500 uppercase text-[10px] font-bold tracking-tighter">{card.title}</p>
                                    <p className={`text-lg font-semibold ${card.value ? 'text-slate-900' : 'text-slate-400'}`}>
                                        {card.value || 'Sin datos'}
                                    </p>
                                </div>
                            </div>
                        </motion.div>
                    );
                })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                <div className="lg:col-span-2 space-y-6">
                    <motion.div
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.6 }}
                        className="bg-slate-50 p-6 rounded-xl border border-[#efe8dd] shadow-2xl"
                    >
                        <h3 className="text-xl font-semibold text-slate-900 mb-6 uppercase tracking-tighter italic">Indicadores Financieros Clave</h3>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            {kpiCards.map((kpi, index) => (
                                <div key={index} className="bg-slate-50 p-4 rounded-lg text-center border border-[#efe8dd] group hover:border-teal-500/50 transition-all">
                                    <p className={`text-2xl font-bold group-hover:scale-110 transition-transform ${kpi.value ? 'text-teal-600' : 'text-slate-300'}`}>
                                        {kpi.value || '--'}
                                    </p>
                                    <p className="text-slate-700 font-medium text-sm">{kpi.title}</p>
                                    <p className="text-[10px] text-slate-400 uppercase font-bold">{kpi.description}</p>
                                </div>
                            ))}
                        </div>
                    </motion.div>

                    <motion.div
                        initial={{ opacity: 0, x: -20 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.6, delay: 0.1 }}
                        className="bg-slate-50 p-6 rounded-xl border border-[#efe8dd] overflow-hidden relative"
                    >
                        <div className="absolute top-0 right-0 w-32 h-32 bg-teal-500/10 blur-3xl rounded-full"></div>
                        <h3 className="text-xl font-semibold text-slate-900 mb-4">Asistente IA Tributario</h3>
                        <div className="flex items-center space-x-4 bg-gradient-to-r from-teal-500/20 to-cyan-500/20 p-4 rounded-lg border border-teal-500/20">
                            <Brain className="h-10 w-10 text-teal-700 flex-shrink-0 animate-pulse" />
                            <div>
                                {/* Sin respuesta del servidor NO se inventa una
                                    recomendacion: decia «la IA ha detectado 3
                                    optimizaciones» sin haber analizado nada. */}
                                <p className={`text-sm font-medium ${rentaData?.aiSuggestion ? 'text-slate-700' : 'text-slate-400'}`}>
                                    {rentaData?.aiSuggestion || 'El asistente todavia no analiza esta empresa.'}
                                </p>
                                <Button 
                                    onClick={() => showToast("Analizando facturas de proveedores...")} 
                                    size="sm" 
                                    variant="link" 
                                    className="text-teal-600 px-0 h-auto font-bold uppercase text-[10px] tracking-widest"
                                >
                                    Ver recomendaciones
                                </Button>
                            </div>
                        </div>
                    </motion.div>
                </div>

                <motion.div
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.6, delay: 0.1 }}
                    className="bg-slate-50 p-6 rounded-xl border border-[#efe8dd] h-full"
                >
                    <h3 className="text-xl font-semibold text-slate-900 mb-6 uppercase tracking-tighter italic">Alertas y Recordatorios</h3>
                    <div className="space-y-6">
                        {/* Las dos alertas de respaldo se quitaron: anunciaban un
                            vencimiento «en 15 dias» y un PPM «insuficiente» sin
                            haber mirado ninguna declaracion de esta empresa. Una
                            alerta falsa es peor que ninguna: se actua sobre ella. */}
                        {!rentaData?.alerts?.length && (
                            <p className="text-sm text-slate-400">
                                No hay alertas: el modulo todavia no revisa las
                                declaraciones de esta empresa.
                            </p>
                        )}
                        {(rentaData?.alerts || []).map((alert, i) => (
                            <div key={i} className="flex items-start space-x-3 group cursor-default">
                                <Bell className={`h-5 w-5 mt-1 ${alert.color || 'text-teal-600'} group-hover:rotate-12 transition-transform`} />
                                <div>
                                    <p className="font-bold text-slate-900 text-sm">{alert.title}</p>
                                    <p className="text-xs text-slate-500 leading-relaxed">{alert.desc}</p>
                                </div>
                            </div>
                        ))}
                    </div>
                </motion.div>
            </div>
        </div>
    );
};

export default OperacionRentaDashboard;