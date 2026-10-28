import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { esErrorDeCarga, recargarPorVersionNueva } from '@/lib/versionNueva';

// Red de seguridad de cada sección: sin esto, un error al mostrar una pantalla
// (o al bajar su archivo después de un despliegue) desmontaba la página entera
// y quedaba en blanco. Ver lib/versionNueva.js.
//
// En MainPage va con key = ruta, así que al cambiar de sección se reinicia solo:
// un error en Contabilidad no deja trabado el CRM.
class ErrorDePantalla extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, recargando: false };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    if (esErrorDeCarga(error) && recargarPorVersionNueva()) {
      this.setState({ recargando: true });
      return;
    }
    console.error('❌ Error al mostrar la pantalla:', error, info);
  }

  reintentar = () => this.setState({ error: null, recargando: false });

  render() {
    const { error, recargando } = this.state;
    if (!error) return this.props.children;

    const deCarga = esErrorDeCarga(error);

    if (recargando) {
      return (
        <div className="min-h-[50vh] w-full flex items-center justify-center text-sm text-slate-500">
          Hay una versión nueva del sistema. Actualizando…
        </div>
      );
    }

    return (
      <div className="min-h-[50vh] w-full flex flex-col items-center justify-center text-center gap-4 p-8">
        <div className="w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
          <AlertTriangle size={26} />
        </div>
        <div>
          <h2 className="text-slate-900 font-black text-lg">
            {deCarga ? 'No se pudo cargar esta sección' : 'Algo salió mal en esta sección'}
          </h2>
          <p className="text-slate-500 text-sm mt-1 max-w-md">
            {deCarga
              ? 'Puede ser la conexión o que el sistema se acaba de actualizar. Recarga la página para traer la versión nueva.'
              : 'Ocurrió un error al mostrar esta pantalla. Puedes reintentar, ir a otra sección o recargar la página.'}
          </p>
          {error?.message && (
            <p className="text-[10px] text-slate-400 mt-2 font-mono break-all max-w-md">{error.message}</p>
          )}
        </div>
        <div className="flex gap-2">
          {!deCarga && (
            <button onClick={this.reintentar} className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-colors">
              <RotateCcw size={14} /> Reintentar
            </button>
          )}
          <button onClick={() => window.location.reload()} className={`${deCarga ? 'bg-emerald-600 hover:bg-emerald-500 text-white' : 'bg-slate-50 hover:bg-slate-100 text-slate-600'} px-4 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-colors`}>
            Recargar página
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorDePantalla;
