// ============================================================================
// ADMINISTRACIÓN: USUARIOS Y EMPRESAS · rediseño 19-10-2026
// ----------------------------------------------------------------------------
// Felipe: «se ve asqueroso, arreglemos todo». Además de la cara nueva (tabla +
// panel lateral), se arregló lo que la sección no hacía o hacía mal:
//   · permisos por módulo y «solo ve sus empresas»: existían en la base y solo
//     se cambiaban por consola;
//   · un administrador editándose a sí mismo iba por /users/me, que ignora las
//     empresas asignadas (Víctor: 0);
//   · el login no cargaba los módulos de un Consultor o Cliente;
//   · la clave del SII viajaba descifrada al navegador;
//   · solo razón social y RUT obligatorios (140 empresas sin giro);
//   · 220 empresas sin casa matriz y 57 sin fila de credenciales: lo editado
//     se perdía sin aviso;
//   · varias empresas tienen dos correos en un campo y no se podían guardar;
//   · una prueba de QA dejaba «Prueba de edición parcial» como giro real.
// Todo sin base ni servidor: lógica pura, esquemas y el código fuente.
// N = casos de esta mejora. P = a favor · C = en contra.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    MODULOS, modulosCompletos, resumenModulos, textoAcceso, textoEmpresas, validarUsuario,
    validarEmpresa, faltantesEmpresa, cuerpoEmpresa, separarTelefono, correosValidos,
} from '../../src/lib/administracion.js';
import { createCompanySchema, updateCompanySchema } from '../../src/schemas/company.schema.js';
import { createUserSchema, updateUserSchema } from '../../src/schemas/user.schema.js';

const leer = (r) => readFileSync(new URL(`../../${r}`, import.meta.url), 'utf8');
const HOY = '2026-10-19';
const usuarioOk = { nombre: 'Juan Pérez', rut: '11.030.124-3', email: 'juan@vsv.cl', clave: '', rol: 'Consultor' };
const empresaOk = { razonSocial: 'A&L SOLUCIONES Y SERVICIOS SPA', rut: '77.984.639-3' };
const parse = (s, body) => s.safeParse({ body });

describe('N · módulos', () => {
    test('N01 P · sin fila en admin_modulos (null) = ve todo', () => assert.ok(Object.values(modulosCompletos(null)).every(Boolean)));
    test('N02 P · seis módulos, Administración incluida', () => {
        assert.equal(MODULOS.length, 6);
        assert.ok(MODULOS.some((m) => m.id === 'admin'));
    });
    test('N03 P · resumen «Todos», «Ninguno» y «4 de 6»', () => {
        assert.equal(resumenModulos(null), 'Todos');
        assert.equal(resumenModulos(Object.fromEntries(MODULOS.map((m) => [m.id, false]))), 'Ninguno');
        assert.equal(resumenModulos({ rrhh: false, operacionRenta: false }), '4 de 6');
    });
    test('N04 C · un módulo que no viene se cuenta como visible (igual que el servidor)', () => assert.equal(modulosCompletos({ crm: false }).facturacion, true));
});

describe('N · último acceso y empresas en la tabla', () => {
    test('N05 P · hoy, con hora de Chile', () => assert.equal(textoAcceso('2026-10-19T18:19:00Z', HOY), 'hoy 15:19'));
    test('N06 P · ayer', () => assert.equal(textoAcceso('2026-10-18T12:00:00Z', HOY), 'ayer 09:00'));
    test('N07 P · antes, con la fecha', () => assert.equal(textoAcceso('2026-10-01T12:00:00Z', HOY), '01-10-2026'));
    test('N08 C · nunca entró (null o fecha ilegible)', () => { assert.equal(textoAcceso(null, HOY), 'Nunca'); assert.equal(textoAcceso('x', HOY), 'Nunca'); });
    test('N09 C · 01:30 UTC del 19 es el 18 en Chile', () => assert.equal(textoAcceso('2026-10-19T01:30:00Z', HOY), 'ayer 22:30'));
    test('N10 P · sin «solo las suyas» → «Todas» con el conteo de asignadas', () => assert.deepEqual(textoEmpresas({ assignedCompanies: ['a', 'b'] }), { texto: 'Todas', detalle: '2 asignadas' }));
    test('N11 P · con «solo las suyas» → cuántas', () => assert.equal(textoEmpresas({ veSoloEmpresasAsignadas: true, assignedCompanies: ['a'] }).texto, '1 empresa'));
    test('N12 C · «solo las suyas» y ninguna asignada → alerta (no vería nada)', () => assert.equal(textoEmpresas({ veSoloEmpresasAsignadas: true, assignedCompanies: [] }).alerta, true));
});

describe('N · formulario de usuario', () => {
    test('N13 P · usuario válido editado sin clave', () => assert.deepEqual(validarUsuario(usuarioOk, false), {}));
    test('N14 C · nuevo sin clave', () => assert.ok(validarUsuario(usuarioOk, true).clave));
    // 01-12-2026: la regla única de src/lib/politicaClave.js. «12345678» ya no pasa.
    test('N15 P · nuevo con una clave de letras y números', () => assert.deepEqual(validarUsuario({ ...usuarioOk, clave: 'Hoja9Verde' }, true), {}));
    test('N15b C · nuevo con 12345678 (clave conocida, sin letras)', () => assert.ok(validarUsuario({ ...usuarioOk, clave: '12345678' }, true).clave));
    test('N15c P · nuevo por invitación no lleva clave', () => assert.deepEqual(validarUsuario({ ...usuarioOk, invitar: true }, true), {}));
    test('N16 C · clave nueva corta al editar', () => assert.ok(validarUsuario({ ...usuarioOk, clave: '123' }, false).clave));
    test('N17 C · RUT con dígito verificador malo', () => assert.ok(validarUsuario({ ...usuarioOk, rut: '11.030.124-4' }, false).rut));
    test('N18 C · correo sin dominio', () => assert.ok(validarUsuario({ ...usuarioOk, email: 'juan@' }, false).email));
    test('N19 C · nombre de 2 letras', () => assert.ok(validarUsuario({ ...usuarioOk, nombre: 'Jo' }, false).nombre));
    test('N20 C · rol inventado', () => assert.ok(validarUsuario({ ...usuarioOk, rol: 'Dios' }, false).rol));
});

describe('N · formulario de empresa (solo razón social y RUT obligatorios)', () => {
    test('N21 P · solo razón social y RUT alcanzan', () => assert.deepEqual(validarEmpresa(empresaOk, true), {}));
    test('N22 C · sin RUT', () => assert.ok(validarEmpresa({ razonSocial: 'X SPA' }, true).rut));
    test('N23 C · razón social corta', () => assert.ok(validarEmpresa({ ...empresaOk, razonSocial: 'AB' }, true).razonSocial));
    test('N24 P · dos correos separados por «;» (caso A&L)', () => assert.deepEqual(validarEmpresa({ ...empresaOk, emailCorporativo: 'ayl.transportesyservicios@gmail.com; salcedo840@gmail.com' }), {}));
    test('N25 C · un correo malo entre dos', () => assert.ok(validarEmpresa({ ...empresaOk, emailCorporativo: 'a@b.cl; malo' }).emailCorporativo));
    test('N26 C · RUT del representante inválido', () => assert.ok(validarEmpresa({ ...empresaOk, rutRep: '25.212.812-4' }).rutRep));
    test('N27 C · teléfono de 5 dígitos', () => assert.ok(validarEmpresa({ ...empresaOk, telefono: '12345' }).telefono));
    test('N28 C · clave nueva de 3 caracteres (empresa y representante)', () => {
        const e = validarEmpresa({ ...empresaOk, webPassword: 'abc', siiPassword: 'xy' });
        assert.ok(e.webPassword && e.siiPassword);
    });
    test('N29 P · correosValidos: uno, varios, con coma o espacios', () => {
        for (const t of ['a@b.cl', 'a@b.cl;c@d.cl', 'a@b.cl, c@d.cl', 'a@b.cl c@d.cl']) assert.ok(correosValidos(t), t);
    });
    test('N30 C · correosValidos: vacío o solo separadores', () => { assert.equal(correosValidos(''), false); assert.equal(correosValidos(' ; '), false); });
});

describe('N · lo que se manda y lo que falta', () => {
    test('N31 P · las claves solo viajan si se escribieron', () => {
        const c = cuerpoEmpresa({ ...empresaOk, siiPassword: '', webPassword: '  ' });
        assert.ok(!('siiPassword' in c) && !('webPassword' in c));
        assert.equal(cuerpoEmpresa({ ...empresaOk, webPassword: 'nueva1' }).webPassword, 'nueva1');
    });
    test('N32 P · RUT y teléfono normalizados', () => {
        const c = cuerpoEmpresa({ ...empresaOk, prefijo: '+56', telefono: '9 1234 5678' });
        assert.equal(c.rut, '77984639-3');
        assert.equal(c.telefonoCorporativo, '+56 912345678');
    });
    test('N33 C · sin teléfono no inventa el prefijo solo', () => assert.equal(cuerpoEmpresa(empresaOk).telefonoCorporativo, ''));
    test('N34 P · separarTelefono con y sin prefijo, y el «56 9 …» sin «+» de la base', () => {
        assert.deepEqual(separarTelefono('+56 912345678'), { prefijo: '+56', telefono: '912345678' });
        assert.deepEqual(separarTelefono('933700533'), { prefijo: '+56', telefono: '933700533' });
        assert.deepEqual(separarTelefono('56 9 7373 5745'), { prefijo: '+56', telefono: '973735745' });
        assert.deepEqual(separarTelefono('SIN CONTACTO'), { prefijo: '+56', telefono: '' });
    });
    test('N35 P · faltantes: giro, correo, dirección y clave de la empresa', () => {
        assert.deepEqual(faltantesEmpresa({ giro: '', emailCorporativo: '', direccion: '', webClaveGuardada: false }), ['giro', 'correo', 'dirección', 'clave SII de la empresa']);
    });
    test('N36 C · empresa completa → nada falta', () => assert.deepEqual(faltantesEmpresa({ giro: 'X', emailCorporativo: 'a@b.cl', direccion: 'Calle 1', webClaveGuardada: true }), []));
});

describe('N · esquemas del servidor', () => {
    test('N37 P · alta con solo razón social y RUT', () => assert.ok(parse(createCompanySchema, { razonSocial: 'EMPRESA PRUEBA', rut: '77.984.639-3' }).success));
    test('N38 P · edición con todo vacío salvo lo obligatorio (antes: giro y dirección obligatorios)', () => {
        assert.ok(parse(updateCompanySchema, { razonSocial: 'A&L', rut: '77984639-3', giro: '', regimenTributario: '', direccion: '', comuna: '', ciudad: '', siiRut: '', siiEmail: '', emailCorporativo: '' }).success);
    });
    test('N39 P · dos correos en un campo', () => assert.ok(parse(updateCompanySchema, { emailCorporativo: 'a@b.cl; c@d.cl', siiEmail: 'x@y.cl,z@w.cl' }).success));
    test('N40 C · correo malo, RUT SII malo o clave corta se rechazan', () => {
        assert.equal(parse(updateCompanySchema, { emailCorporativo: 'malo@' }).success, false);
        assert.equal(parse(updateCompanySchema, { siiRut: '77984639-1' }).success, false);
        assert.equal(parse(updateCompanySchema, { webPassword: 'abc' }).success, false);
    });
    test('N41 P · el esquema de usuario deja pasar módulos y «solo sus empresas» (antes zod los quitaba)', () => {
        const r = parse(updateUserSchema, { veSoloEmpresasAsignadas: true, modulos: { crm: false, admin: true } });
        assert.ok(r.success);
        assert.deepEqual(r.data.body.modulos, { crm: false, admin: true });
        assert.equal(r.data.body.veSoloEmpresasAsignadas, true);
    });
    test('N42 C · un módulo que no es booleano se rechaza', () => assert.equal(parse(createUserSchema, { ...usuarioOk, rut: '11030124-3', clave: '12345678', modulos: { crm: 'si' } }).success, false));
});

describe('N · servidor y pantallas (código fuente)', () => {
    const users = leer('src/controllers/users.controllers.js');
    const comp = leer('src/controllers/companies.controllers.js');
    test('N43 C · la clave del SII ya no sale descifrada: solo si hay una guardada', () => {
        assert.doesNotMatch(comp, /siiPassword: co\.sii_password_encrypted \? decrypt/);
        assert.match(comp, /siiClaveGuardada:/);
        assert.match(comp, /webClaveGuardada:/);
    });
    test('N44 C · nadie se quita a sí mismo el acceso a Administración, ni al último que lo tiene', () => {
        assert.match(users, /No puedes quitarte el acceso a Administración/);
        assert.match(users, /único administrador con acceso a Administración/);
    });
    test('N45 C · el registro público no elige módulos ni ve todas las empresas', () => assert.match(users, /veSoloEmpresasAsignadas: true, modulos: undefined/));
    test('N46 P · el login carga los módulos para cualquier rol', () => assert.doesNotMatch(leer('src/controllers/auth.controllers.js'), /if \(user\.rol === 'Administrador'\) \{\s*const modulosResult/));
    test('N47 P · editar una empresa crea la casa matriz y las credenciales si faltan', () => {
        assert.match(comp, /if \(upd\.rowCount === 0\)/);
        assert.match(comp, /ON CONFLICT \(empresa_id\) DO UPDATE SET[\s\S]*web_password_encrypted = COALESCE\(\$4/);
    });
    test('N48 C · editar una empresa escribe solo lo que viene (un campo ausente no queda NULL)', () => assert.match(comp, /if \(viene\('giro'\)\) poner\('giro'/));
    test('N49 P · el panel de usuario guarda por la ruta de administración, también para uno mismo', () => {
        assert.match(leer('src/components/admin/modals/UserFormModal.jsx'), /saveUserApi\(cuerpo, sesion\?\.sessionId, false\)/);
    });
    test('N50 C · la prueba de responsable ya no deja un giro falso en una empresa real', () => {
        assert.match(leer('qa/casos/responsable-de-empresa.test.mjs'), /SET responsable_id = \$1, giro = \$2/);
    });
});
