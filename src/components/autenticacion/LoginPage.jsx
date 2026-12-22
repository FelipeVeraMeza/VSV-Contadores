import { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet';
import { LogoOctopusCompleto } from '@/components/armazon/MarcaOctopus';
import { vestirPestana } from '@/lib/instalarApp';
import { motion } from 'framer-motion';
import { 
  Fingerprint,
  Lock,
  Eye, 
  EyeOff, 
  Loader2, 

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

  useEffect(() => { vestirPestana('octopus'); }, []);

  return (
    <>
      <Helmet>
        <title>Acceso - Octopus</title>
      </Helmet>
      
      <div className="min-h-[100dvh] w-full flex items-center justify-center bg-[#fbfaf7] p-4 font-sans relative overflow-hidden">
        {/* Dos manchas suaves de fondo. Van como degradé y no como desenfoque: en un
            teléfono el `blur` de 120 px se notaba al escribir. */}
        <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(50% 40% at 0% 0%, rgba(179,230,198,.45), transparent), radial-gradient(50% 40% at 100% 100%, rgba(179,230,198,.45), transparent)' }} />

        <div className="w-full max-w-md relative z-10">
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
            className="bg-white border border-[#efe8dd] rounded-2xl shadow-xl shadow-black/[0.06] overflow-hidden"
          >
            <div className="p-6 sm:p-10">
              <h1 className="mx-auto mb-8 w-full max-w-[280px]"><LogoOctopusCompleto /></h1>

              {sesionExpiro && (
                <div className="mb-5 flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
                  <Clock className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-800 leading-snug">
                    <b>Tu sesión expiró.</b> Por seguridad se cierra sola tras un rato
                    sin usarla. Vuelve a entrar para seguir donde ibas.
                  </p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="identificador" className="text-xs font-bold text-slate-600 ml-1">
                    RUT
                  </Label>
                  <div className="relative group">
                    <Fingerprint className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 group-focus-within:text-[#15803f] transition-colors" />
                    <Input
                      id="identificador"
                      type="text"
                      inputMode="numeric"
                      autoComplete="username"
                      placeholder="18358147"
                      value={formData.identificador}
                      onChange={handleChange}
                      className="pl-12 !bg-white !border-[#e5ddd0] !text-slate-900 placeholder:!text-slate-400 focus:!border-[#199b4d] focus:!ring-2 focus:!ring-[#199b4d]/20 transition-all h-12 rounded-xl font-mono"
                      required
                    />
                  </div>
                  <p className="text-xs text-slate-400 font-medium ml-1">
                    Sin puntos y <span className="font-bold text-slate-500">sin el dígito verificador</span>.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="clave" className="text-xs font-bold text-slate-600 ml-1">
                    Contraseña
                  </Label>
                  <div className="relative group">
                    <Lock className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 group-focus-within:text-[#15803f] transition-colors" />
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
                      className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-700 transition-colors"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  {mayusculas && (
                    <p className="text-xs font-medium text-amber-700 ml-1" role="status" data-testid="aviso-mayusculas">
                      Tienes activadas las mayúsculas (Bloq Mayús).
                    </p>
                  )}
                </div>

                <motion.div whileTap={{ scale: 0.98 }} className="pt-4">
                  <Button 
                    type="submit" 
                    disabled={isLoading} 
                    className="w-full h-12 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-sm shadow-lg transition-all"
                  >
                    {isLoading ? (
                      <div className="flex items-center gap-3">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <span>Verificando...</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <span>Entrar</span>
                        <ArrowRight size={18} />
                      </div>
                    )}
                  </Button>
                </motion.div>
              </form>

              <div className="mt-8 space-y-4 text-center">
                <p className="text-slate-500 text-xs font-medium">
                  ¿Aún no tienes cuenta?{' '}
                  <Link to="/register" className="text-emerald-600 hover:text-emerald-700 transition-colors font-bold underline underline-offset-4">
                    Regístrate aquí
                  </Link>
                </p>
                {/* 28-10-2026: antes solo decía «pídele al administrador». Ahora
                    manda un enlace al correo que la cuenta ya tenía registrado. */}
                <button
                  type="button"
                  onClick={() => navigate('/recuperar-clave')}
                  className="block min-h-[40px] w-full text-[13px] font-medium text-slate-500 hover:text-slate-700"
                >
                  ¿Olvidaste tu clave?
                </button>
              </div>
            </div>
          </motion.div>
          
        </div>
      </div>
    </>
  );
};

export default LoginPage;