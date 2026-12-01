import { useState } from 'react';
import { Helmet } from 'react-helmet';
import { motion } from 'framer-motion';
import { 
  Fingerprint,
  Lock,
  Eye, 
  EyeOff, 
  Loader2, 
  ShieldCheck,
  ArrowRight,
  Clock
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from '@/components/ui/use-toast';
import { Link, useNavigate, useSearchParams, useLocation } from 'react-router-dom';

const LoginPage = ({ onLogin }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [formData, setFormData] = useState({
    identificador: '',
    clave: ''
  });
  // ¿Se llegó acá porque caducó la sesión? El sistema ya redirigía con
  // `?expired=true` desde antes, pero NADIE lo leía: uno aparecía en el login
  // sin explicación, como si hubiera cerrado sesión solo. Decirlo cuesta una
  // línea y evita la duda de «¿me echó el sistema o me equivoqué en algo?».
  const [params] = useSearchParams();
  const sesionExpiro = params.get('expired') === 'true';
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  // Bloq Mayús activado: la causa más común de «mi clave no funciona» (01-12-2026).
  const [mayusculas, setMayusculas] = useState(false);
  const revisarMayusculas = (e) => setMayusculas(!!e.getModifierState?.('CapsLock'));

  const handleChange = (e) => {
    const { id, value } = e.target;

    // El campo es el RUT SIN dígito verificador. Se deja escribir solo números
    // (y la arroba/letras del correo, para la cuenta master, que es la única
    // que entra con email). Los puntos y el guion se descartan solos.
    if (id === 'identificador') {
      // 01-12-2026: antes solo se reconocía el correo cuando ya tenía la «@»,
      // así que «felipe…» se borraba letra por letra y la cuenta master no podía
      // escribir su correo (solo pegarlo). Cualquier letra que no sea la K del
      // dígito, o un «@», «.» o «_» entre letras, ya dice que es un correo.
      const esCorreo = /[@_]|[a-jl-zA-JL-Z]/.test(value);
      const limpio = esCorreo ? value.trim() : value.replace(/[^0-9kK]/g, '');
      setFormData({ ...formData, identificador: limpio });
      return;
    }

    setFormData({ ...formData, [id]: value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const { identificador, clave } = formData;

    if (!identificador || !clave) {
      toast({
        title: "Faltan datos",
        description: "Escribe tu RUT y tu contraseña.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    try {
      const result = await onLogin(identificador.trim(), clave);

      if (!result.success) {
        toast({
          title: "No pudimos dejarte entrar",
          description: result.message === 'Credenciales inválidas'
            ? `El RUT o la contraseña no coinciden.${mayusculas ? ' Ojo: tienes activadas las mayúsculas.' : ''} Si no la recuerdas, usa «¿Olvidaste tu clave?».`
            : (result.message || 'El RUT o la contraseña no coinciden.'),
          variant: "destructive",
        });
      } else {
        toast({
          title: "Listo",
          description: "Te damos la bienvenida.",
          className: "bg-emerald-500 border-none text-white",
        });
        // VOLVER A DONDE IBA · 06-10-2026
        // ProtectedRoute guarda en `state.from` la página que se pidió sin
        // sesión, pero acá se iba SIEMPRE al dashboard. Por eso el enlace de un
        // correo a una tarea terminaba en la portada si había que iniciar
        // sesión primero. Solo rutas internas: nada que empiece con «//».
        const desde = location.state?.from;
        const destino = desde?.pathname && desde.pathname.startsWith('/') && !desde.pathname.startsWith('//')
          && desde.pathname !== '/login'
          ? `${desde.pathname}${desde.search || ''}`
          : '/dashboard';
        navigate(destino, { replace: true });
      }
    } catch (err) {
      toast({
        title: "Sin conexión",
        description: "No pudimos conectar con el servidor. Revisa tu internet e inténtalo de nuevo.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <Helmet>
        <title>Acceso - Octopus</title>
      </Helmet>
      
      <div className="min-h-screen w-full flex items-center justify-center bg-[#fbfaf7] p-4 font-sans relative overflow-hidden">
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-emerald-200/50 blur-[120px] rounded-full" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] bg-green-200/50 blur-[120px] rounded-full" />

        <div className="w-full max-w-md relative z-10">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="bg-white border border-[#efe8dd] rounded-[2rem] shadow-xl shadow-black/[0.06] overflow-hidden"
          >
            <div className="p-8 md:p-10">
              <div className="flex flex-col items-center mb-10">
                <motion.div 
                  whileHover={{ scale: 1.05 }}
                  className="w-16 h-16 bg-[#199b4d] rounded-2xl flex items-center justify-center mb-5 shadow-lg shadow-emerald-600/30"
                >
                  <ShieldCheck className="h-9 w-9 text-white" />
                </motion.div>
                <h1 className="text-4xl font-black text-[#1a1c1e] text-center tracking-tighter uppercase italic leading-none">
                  OCTO<span className="text-[#199b4d]">PUS</span>
                </h1>
                <p className="text-slate-500 text-[10px] font-bold uppercase tracking-[0.4em] mt-3">
                  Sistema de Gestión Central
                </p>
              </div>

              {sesionExpiro && (
                <div className="mb-5 flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
                  <Clock className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-amber-800 leading-snug">
                    <b>Tu sesión expiró.</b> Por seguridad se cierra sola tras un rato
                    sin usarla. Vuelve a entrar para seguir donde ibas.
                  </p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="identificador" className="text-xs font-bold text-slate-600 uppercase ml-1 tracking-wider">
                    RUT
                  </Label>
                  <div className="relative group">
                    <Fingerprint className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 group-focus-within:text-[#199b4d] transition-colors" />
                    <Input
                      id="identificador"
                      type="text"
                      inputMode="numeric"
                      autoComplete="username"
                      placeholder="18358147"
                      value={formData.identificador}
                      onChange={handleChange}
                      className="pl-12 !bg-white !border-[#e5ddd0] !text-slate-900 placeholder:!text-slate-400 focus:!border-[#199b4d] focus:!ring-2 focus:!ring-[#199b4d]/20 transition-all h-12 rounded-xl font-mono tracking-wide"
                      required
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 font-medium ml-1">
                    Sin puntos y <span className="font-bold text-slate-500">sin el dígito verificador</span>.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="clave" className="text-xs font-bold text-slate-600 uppercase tracking-wider ml-1">
                    Contraseña
                  </Label>
                  <div className="relative group">
                    <Lock className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 group-focus-within:text-[#199b4d] transition-colors" />
                    <Input
                      id="clave"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="••••••••"
                      autoComplete="current-password"
                      value={formData.clave}
                      onChange={handleChange}
                      onKeyUp={revisarMayusculas}
                      onKeyDown={revisarMayusculas}
                      onBlur={() => setMayusculas(false)}
                      className="pl-12 pr-12 !bg-white !border-[#e5ddd0] !text-slate-900 placeholder:!text-slate-400 focus:!border-[#199b4d] focus:!ring-2 focus:!ring-[#199b4d]/20 transition-all h-12 rounded-xl"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition-colors"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {mayusculas && (
                    <p className="text-[11px] font-medium text-amber-700 ml-1" role="status" data-testid="aviso-mayusculas">
                      Tienes activadas las mayúsculas (Bloq Mayús).
                    </p>
                  )}
                </div>

                <motion.div whileTap={{ scale: 0.98 }} className="pt-4">
                  <Button 
                    type="submit" 
                    disabled={isLoading} 
                    className="w-full h-12 bg-[#199b4d] hover:bg-[#147a3d] text-white rounded-xl font-bold uppercase text-sm tracking-widest shadow-lg shadow-emerald-600/25 transition-all"
                  >
                    {isLoading ? (
                      <div className="flex items-center gap-3">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <span>Verificando...</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span>Entrar al Sistema</span>
                        <ArrowRight size={18} />
                      </div>
                    )}
                  </Button>
                </motion.div>
              </form>

              <div className="text-center mt-10 space-y-4">
                <p className="text-slate-500 text-xs font-medium">
                  ¿Aún no tienes cuenta?{' '}
                  <Link to="/register" className="text-[#199b4d] hover:text-[#147a3d] transition-colors font-bold underline underline-offset-4">
                    Regístrate aquí
                  </Link>
                </p>
                {/* 28-10-2026: antes solo decía «pídele al administrador». Ahora
                    manda un enlace al correo que la cuenta ya tenía registrado. */}
                <button
                  type="button"
                  onClick={() => navigate('/recuperar-clave')}
                  className="block w-full text-slate-400 hover:text-slate-600 text-[10px] font-bold uppercase tracking-widest transition-colors"
                >
                  ¿Olvidaste tu clave?
                </button>
              </div>
            </div>
          </motion.div>
          
          <div className="mt-8 flex items-center justify-center gap-4 text-[9px] text-slate-400 font-bold uppercase tracking-[0.3em]">
             <span>Octopus v2.0</span>
             <div className="w-1 h-1 bg-slate-300 rounded-full" />
             <span>Secure Access</span>
          </div>
        </div>
      </div>
    </>
  );
};

export default LoginPage;