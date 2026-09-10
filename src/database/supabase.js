// =====================================================================
// ⛔ NO IMPORTAR ESTE ARCHIVO DESDE EL FRONTEND
// ---------------------------------------------------------------------
// Detectado el 10-09-2026 (SEC-003). Hoy NADIE lo importa, y esa es la
// única razón por la que no hay una fuga: Vite descarta los módulos que
// nadie usa, así que su contenido no llega al paquete del navegador.
//
// EL PROBLEMA
// Lee las claves con `import.meta.env`, que es la forma de Vite de decir
// «incrusta esto en el JavaScript que se descarga el visitante». Y
// `VITE_SUPABASE_KEY` contiene hoy una clave `sb_secret_`: el equivalente
// de service_role, que SALTA TODAS LAS POLÍTICAS RLS.
//
// Basta con que alguien escriba `import { supabase } from '@/database/supabase'`
// en cualquier componente para publicar esa clave en el sitio. Compila
// igual, las pruebas pasan igual, y nadie se entera.
//
// Además, `VITE_SUPABASE_SERVICE_ROLE_KEY` NO EXISTE en el .env, así que
// `supabaseAdmin` se construye con `undefined` y fallaría al usarse.
//
// QUÉ HACER
// El backend ya habla con Supabase por `process.env` en
// `bancos.controllers.js`, que es lo correcto. Si el frontend llegara a
// necesitar Supabase, tiene que usar una clave PUBLICABLE
// (`sb_publishable_`), nunca la secreta.
//
// Este archivo debería borrarse. Se deja con la advertencia porque
// borrarlo es decisión del equipo, no de quien lo encontró.
//
// La prueba `qa/casos/secretos-en-el-navegador.test.mjs` vigila que
// ninguna clave secreta llegue al paquete compilado.
// =====================================================================
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_KEY;

// Cargamos la clave maestra desde tu .env
// OJO: Asegúrate de que en tu .env diga VITE_SUPABASE_SERVICE_ROLE_KEY
const serviceKey = import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY;

// Acceso 1: Normal (el que ya usas)
export const supabase = createClient(supabaseUrl, supabaseKey);

// Acceso 2: Administrador (este es el que te permite ver los documentos)
export const supabaseAdmin = createClient(supabaseUrl, serviceKey);