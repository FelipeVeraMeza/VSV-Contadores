// ============================================================================
// LOGIN · CLAVES Y CREACIÓN DE USUARIOS · 01-12-2026
// ----------------------------------------------------------------------------
// Pedido de Felipe: «mejora el inicio de sesión con el tema de contraseñas y
// creación de usuarios». Lo que había:
//   1. Mi perfil pedía la clave actual en la pantalla, pero el servidor nunca la
//      miraba: con una sesión abierta se cambiaba la clave (o el correo, y luego
//      «¿Olvidaste tu clave?» a la casilla nueva) y la cuenta cambiaba de dueño.
//   2. Una clave nueva de menos de 8 caracteres se IGNORABA en silencio.
//   3. La única regla era el largo: «12345678» o el propio RUT pasaban.
//   4. Para crear un usuario había que inventarle una clave y dictársela.
//   5. El campo RUT del login borraba las letras: el correo de la cuenta master
//      no se podía escribir, solo pegar.
// P = a favor · C = en contra.
// Las pruebas HTTP NUNCA cambian una clave: todas esperan un rechazo, y la clave
// que mandan tampoco pasaría la regla.
// ============================================================================
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { problemasDeClave, claveAceptable, fuerzaDeClave } from '../../src/lib/politicaClave.js';

const leer = (r) => readFileSync(new URL(`../../src/${r}`, import.meta.url), 'utf8');

describe('La regla única de la clave', () => {
    test('P · letras y números, 8 o más', () => assert.ok(claveAceptable('Hoja9Verde')));
    test('C · corta', () => assert.match(problemasDeClave('Ab1').join(' '), /Mínimo 8/));
    test('C · solo números (12345678)', () => assert.ok(!claveAceptable('12345678')));
    test('C · solo letras', () => assert.match(problemasDeClave('soloLetrasAqui').join(' '), /letras y números/));
    test('C · clave conocida del negocio', () => assert.match(problemasDeClave('simplepyme1').join(' '), /conocida/));
    test('C · contiene el RUT con que se entra', () => {
        assert.match(problemasDeClave('Rut18358147', { rut: '18.358.147-3' }).join(' '), /RUT/);
    });
    test('C · contiene el correo', () => {
        assert.match(problemasDeClave('juanperez99', { email: 'juanperez@x.cl' }).join(' '), /correo/);
    });
    test('C · contiene el nombre y es corta', () => {
        assert.match(problemasDeClave('Ramirez2026', { nombre: 'Ana Ramírez' }).join(' '), /nombre/);
    });
    test('P · el nombre dentro de una frase larga sí pasa', () => {
        assert.ok(claveAceptable('la casa de ramirez tiene 3 perros', { nombre: 'Ana Ramírez' }));
    });
    test('P · el medidor sube con el largo', () => {
        assert.ok(fuerzaDeClave('Hoja9Verde').nivel < fuerzaDeClave('Hoja9Verde-del-patio-2026').nivel);
        assert.equal(fuerzaDeClave('12345678').nivel, 0);
    });
});

describe('El servidor aplica la regla en todos lados', () => {
    const usuarios = leer('controllers/users.controllers.js');
    const auth = leer('controllers/auth.controllers.js');
    test('P · crear, editar, Mi perfil y restablecer usan problemasDeClave', () => {
        assert.ok((usuarios.match(/problemasDeClave\(/g) || []).length >= 3, 'users.controllers');
        assert.ok((auth.match(/problemasDeClave\(/g) || []).length >= 2, 'auth.controllers');
    });
    test('C · ya no se ignora una clave corta en silencio', () => {
        assert.doesNotMatch(usuarios, /clave\.trim\(\)\.length >= 8/);
    });
    test('P · Mi perfil verifica la clave actual con bcrypt', () => {
        assert.match(usuarios, /bcrypt\.compare\(claveActual, actual\.clave\)/);
        assert.match(usuarios, /cambiaClave \|\| cambiaCorreo \|\| cambiaRut/);
    });
    test('P · invitación: cuenta con clave aleatoria y correo con enlace de 72 horas', () => {
        assert.match(usuarios, /porInvitacion \? crypto\.randomBytes\(32\)/);
        assert.match(auth, /const HORAS_INVITACION = 72/);
        assert.match(auth, /bienvenida=1/);
    });
    test('C · el registro público no puede pedir invitación (mandaría correos sin sesión)', () => {
        assert.match(usuarios, /modulos: undefined, invitar: false \}/);
    });
    test('C · el enlace va al correo REGISTRADO, nunca a uno de la petición', () => {
        assert.doesNotMatch(auth, /to: req\.body/);
    });
    test('C · sin jerga en los mensajes', () => {
        assert.doesNotMatch(usuarios + auth, /búnker|purgado|Expediente de usuario/i);
    });
});

describe('Las pantallas', () => {
    const login = leer('components/autenticacion/LoginPage.jsx');
    const panel = leer('components/admin/modals/UserFormModal.jsx');
    const perfil = leer('components/ProfileEditor.jsx');
    const restablecer = leer('components/autenticacion/RecuperarClave.jsx');
    test('P · el login deja escribir el correo de la cuenta master', () => {
        assert.match(login, /const esCorreo = \/\[@_\]\|\[a-jl-zA-JL-Z\]\/\.test\(value\)/);
    });
    test('P · el login avisa Bloq Mayús', () => {
        assert.match(login, /getModifierState\?\.\('CapsLock'\)/);
        assert.match(login, /data-testid="aviso-mayusculas"/);
    });
    test('P · nuevo usuario: invitación por correo es lo recomendado y viene marcada', () => {
        assert.match(panel, /clave: '', invitar: true,/);
        assert.match(panel, /data-testid="modo-clave"/);
        assert.match(panel, /data-testid="enviar-enlace-clave"/);
    });
    test('P · Mi perfil manda la clave actual y usa el medidor común', () => {
        assert.match(perfil, /claveActual: formData\.claveActual \|\| undefined/);
        assert.match(perfil, /<MedidorClave /);
        assert.doesNotMatch(perfil, /getStrength/);
    });
    test('P · «Elige tu clave» usa la regla y distingue la bienvenida', () => {
        assert.match(restablecer, /claveAceptable\(clave\)/);
        assert.match(restablecer, /params\.get\('bienvenida'\) === '1'/);
    });
});

describe('Contra el servidor (localhost:4000)', () => {
    let arnes;
    after(async () => { await arnes?.cerrar?.(); });
    const vivo = async () => {
        arnes = arnes || await import('../arnes.mjs');
        const r = await arnes.pedir('/users/00000000-0000-4000-8000-000000000000/enlace-clave', { metodo: 'POST', cuerpo: {} }).catch(() => null);
        return r && r.estado !== 404 ? r : (r?.estado === 404 ? r : null);
    };

    test('C · Mi perfil: cambiar la clave SIN la actual → 403', async () => {
        if (!await vivo()) return;
        const s = await arnes.sesionDe('Administrador');
        if (!s) return;
        const r = await arnes.pedir(`/users/me/${s.usuario_id}`, {
            metodo: 'PUT', sesion: s, cuerpo: { nombre: s.nombre, email: 'qa-no-cambia@ejemplo.cl', clave: '12345678' },
        });
        assert.equal(r.estado, 403, JSON.stringify(r.datos));
        assert.match(r.datos.message, /clave actual/);
    });
    test('C · Mi perfil: con una clave actual equivocada → 403', async () => {
        if (!await vivo()) return;
        const s = await arnes.sesionDe('Administrador');
        if (!s) return;
        const r = await arnes.pedir(`/users/me/${s.usuario_id}`, {
            metodo: 'PUT', sesion: s, cuerpo: { nombre: s.nombre, email: 'qa-no-cambia@ejemplo.cl', clave: '12345678', claveActual: 'no-es-la-clave-QA' },
        });
        assert.equal(r.estado, 403);
        assert.match(r.datos.message, /no es correcta/);
    });
    test('C · Administración: una clave corta se rechaza con el motivo (no se ignora)', async () => {
        if (!await vivo()) return;
        const s = await arnes.sesionDe('Administrador');
        if (!s) return;
        const r = await arnes.pedir(`/users/${s.usuario_id}`, { metodo: 'PUT', sesion: s, cuerpo: { clave: 'abc' } });
        assert.ok([400, 403].includes(r.estado), `esperaba 400 (o 403 por editarse a sí mismo), vino ${r.estado}`);
        if (r.estado === 400) assert.match(r.datos.message, /Mínimo 8/);
    });
    test('C · enlace de clave a una cuenta que no existe → 404 (no manda nada)', async () => {
        const r = await vivo();
        if (!r) return;
        assert.equal(r.estado, 404);
    });
});
