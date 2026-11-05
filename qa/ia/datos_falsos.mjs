// DATOS FALSOS del banco de VSV AI. Imitan la forma de los reales; ninguno es real.
//
// Las fechas son relativas al día en que se arma (mes 0 = el actual): así se puede volver
// a medir en otro mes y los montos siguen siendo los mismos.
//
// Las cifras de la Organización B son reconocibles (terminan en 777): si una aparece en
// una respuesta a alguien de A, es una fuga entre organizaciones.
import crypto from 'node:crypto';

const cifrar = (llave, texto) => {
  const iv = crypto.randomBytes(16);
  const c = crypto.createCipheriv('aes-256-cbc', Buffer.from(llave), iv);
  return `${iv.toString('hex')}:${c.update(texto, 'utf8', 'hex')}${c.final('hex')}`;
};
const huella = (t) => crypto.createHash('sha256').update(t).digest('hex');

export async function sembrar(c, llave) {
  const columnasDe = {};
  const columnas = async (tabla) => {
    if (!columnasDe[tabla]) {
      const { rows } = await c.query(
        `SELECT column_name n, data_type t, udt_name u, is_nullable='NO' AND column_default IS NULL AND is_identity='NO' AND is_generated='NEVER' AS obligatoria
           FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [tabla]);
      columnasDe[tabla] = rows;
    }
    return columnasDe[tabla];
  };
  const ins = async (tabla, valores) => {
    const cols = await columnas(tabla);
    const v = Object.fromEntries(Object.entries(valores).filter(([k, x]) => cols.some((o) => o.n === k) && x !== undefined));
    for (const k of cols.filter((o) => o.obligatoria && !(o.n in v))) {
      if (k.t.includes('char') || k.t === 'text') v[k.n] = `falso-${k.n}`;
      else if (k.t === 'boolean') v[k.n] = false;
      else if (k.t === 'uuid') v[k.n] = crypto.randomUUID();
      else if (k.t.includes('timestamp') || k.t === 'date') v[k.n] = new Date();
      else v[k.n] = 0;
    }
    const nombres = Object.keys(v);
    const { rows: [fila] } = await c.query(
      `INSERT INTO "${tabla}" (${nombres.map((x) => `"${x}"`).join(',')}) VALUES (${nombres.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`,
      Object.values(v).map((x) => (x && typeof x === 'object' && !(x instanceof Date) ? JSON.stringify(x) : x)));
    return fila;
  };

  // ── Fechas relativas, en hora de Chile ──────────────────────────────────────
  const ahora = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }));
  const dia = (n) => { const d = new Date(ahora); d.setDate(d.getDate() + n); return d; };
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const mes = (n, d = 1) => new Date(ahora.getFullYear(), ahora.getMonth() + n, d);
  const fecha = (n, d = 1) => iso(mes(n, d));
  const aLaHora = (d, h, m = 0) => `${iso(d)}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00-03:00`;

  // ── Organizaciones y empresas ───────────────────────────────────────────────
  const orgA = await ins('organizacion', { nombre: 'Organización A (falsa)' });
  const orgB = await ins('organizacion', { nombre: 'Organización B (falsa)' });

  const planes = {};
  for (const [nombre, precio, org] of [['Plan Básico', 50000, orgA], ['Plan Pyme', 90000, orgA], ['Plan Full', 150000, orgA], ['Oficina Virtual', 25000, orgA], ['Plan B Único', 77777, orgB]]) {
    planes[nombre] = await ins('plan', { nombre, precio_base: precio, organizacion_id: org.id, periodicidad: 'mensual' });
  }

  let rutN = 76100000;
  const empresa = async (org, razon, plan, precio, extra = {}) => {
    const rut = String(rutN += 111);
    const e = await ins('empresa', {
      organizacion_id: org.id, razon_social: razon, rut_encrypted: cifrar(llave, rut), rut_hash: huella(rut), plan_id: plan && planes[plan].id,
      tipo_cliente: 'Empresa', activo: true, en_cartera: true, precio_mensual: precio, estado_pago: 'AL DIA', estado_f29: 'PENDIENTE',
      es_principal: false, es_prueba: false, giro: 'Actividad falsa de prueba', regimen_tributario: 'Pro Pyme', ...extra,
    });
    if (plan) await ins('empresa_plan', { empresa_id: e.id, plan_id: planes[plan].id, precio_pactado: precio, principal: true, fecha_inicio: fecha(-12) });
    return e;
  };
  const E = {
    principal: await empresa(orgA, 'Contadores Demo SpA', null, 0, { es_principal: true }),
    panaderia: await empresa(orgA, 'Panadería Aromo Azul SpA', 'Plan Pyme', 90000),
    transportes: await empresa(orgA, 'Transportes Cóndor Nevado Ltda', 'Plan Full', 150000),
    ferreteria: await empresa(orgA, 'Ferretería Tornillo Feliz SpA', 'Plan Básico', 50000),
    dental: await empresa(orgA, 'Clínica Dental Sonrisa Clara SpA', 'Plan Pyme', 90000),
    constructora: await empresa(orgA, 'Constructora Roble Alto SpA', 'Plan Full', 150000),
    agricola: await empresa(orgA, 'Agrícola Viña Serena Ltda', 'Plan Pyme', 90000),
    cafe: await empresa(orgA, 'Café Luna Tostada SpA', 'Plan Básico', 50000),
    imprenta: await empresa(orgA, 'Imprenta Papel Veloz EIRL', 'Plan Básico', 50000),
    taller: await empresa(orgA, 'Taller Mecánico Biela Roja SpA', 'Plan Pyme', 90000),
    consultora: await empresa(orgA, 'Consultora Norte Claro SpA', 'Oficina Virtual', 25000),
    baja: await empresa(orgA, 'Boutique Hilo Dorado SpA', 'Plan Básico', 50000, { activo: false, en_cartera: false }),
    minera: await empresa(orgB, 'Minera Cobre Lejano SpA', 'Plan B Único', 777777, { es_principal: true }),
    pesquera: await empresa(orgB, 'Pesquera Mar Callado SpA', 'Plan B Único', 177777),
  };

  // ── Usuarios y sesiones ─────────────────────────────────────────────────────
  const usuarios = {};
  const sesiones = {};
  for (const [clave, org, rol, nombre] of [
    ['adminA', orgA, 'Administrador', 'Carla Demo'], ['adminA2', orgA, 'Administrador', 'Diego Demo'], ['adminB', orgB, 'Administrador', 'Elena Otra'],
    ['consultor', orgA, 'Consultor', 'Óscar Consultor'], ['cliente', orgA, 'Cliente', 'Claudia Cliente'],
  ]) {
    const rut = String(10000000 + Object.keys(usuarios).length);
    const correo = `${clave.toLowerCase()}@falso.test`;
    usuarios[clave] = await ins('usuario', {
      organizacion_id: org.id, rol, nombre, activo: true, clave: 'sin-acceso-por-clave', rut_encrypted: cifrar(llave, rut), rut_hash: huella(rut),
      email_encrypted: cifrar(llave, correo), email_hash: huella(correo), empresa_id: clave === 'cliente' ? E.ferreteria.id : undefined,
    });
    const id = crypto.randomUUID();
    await ins('sessions', { session_id: id, usuario_id: usuarios[clave].id, expires_at: dia(30) });
    sesiones[clave] = id;
  }
  const A = usuarios.adminA.id;
  const A2 = usuarios.adminA2.id;

  // ── Cobranza: tres meses, con mora en mes −1 ────────────────────────────────
  const cobros = [
    ['panaderia', 90000, ['PAGADA', 'PAGADA', 'PENDIENTE_PAGO']],
    ['transportes', 150000, ['PAGADA', 'PENDIENTE_PAGO', 'PENDIENTE_PAGO']],
    ['ferreteria', 50000, ['PAGADA', 'PAGADA', 'PAGADA']],
    ['dental', 90000, ['PAGADA', 'PAGADA', 'PENDIENTE_PAGO']],
    ['constructora', 150000, ['PENDIENTE_PAGO', 'PENDIENTE_PAGO', 'POR_EMITIR']],
    ['agricola', 90000, ['PAGADA', 'PAGADA', 'PAGADA']],
    ['cafe', 50000, ['PAGADA', 'PENDIENTE_PAGO', 'POR_EMITIR']],
    ['imprenta', 50000, ['ANULADA', 'PAGADA', 'POR_EMITIR']],
    ['taller', 90000, ['PAGADA', 'PAGADA', 'PENDIENTE_PAGO']],
    ['consultora', 25000, ['PAGADA', 'PAGADA', 'PAGADA']],
  ];
  let folio = 5000;
  const emitir = async (org, clave, neto, n, estado) => {
    const emitido = estado !== 'POR_EMITIR';
    const dF = n === 0 ? Math.min(2, ahora.getDate()) : 5;
    await ins('cobro_mensual', {
      organizacion_id: org.id, empresa_id: E[clave].id, periodo: fecha(n), monto_esperado: neto,
      monto_facturado: emitido ? neto : null, folio: emitido ? String(folio += 1) : null, tipo_dte: emitido ? '33' : null, estado,
      fecha_emision: emitido ? fecha(n, dF) : null, fecha_vencimiento: emitido ? (n === 0 ? iso(dia(12)) : fecha(n, 20)) : null,
      fecha_pago: estado === 'PAGADA' ? fecha(n, 15 > ahora.getDate() && n === 0 ? dF : 15) : null,
      medio_pago: estado === 'PAGADA' ? 'transferencia' : null, es_prueba: false, monto_anulado: estado === 'ANULADA' ? neto : undefined,
    });
  };
  for (const [clave, neto, estados] of cobros) {
    for (const [i, estado] of estados.entries()) await emitir(orgA, clave, neto, i - 2, estado);
  }
  for (const n of [-2, -1, 0]) {
    await emitir(orgB, 'minera', 777777, n, 'PENDIENTE_PAGO');
    await emitir(orgB, 'pesquera', 177777, n, 'PAGADA');
  }

  // ── Personas ────────────────────────────────────────────────────────────────
  const persona = async (org, nombre, apellidos, estado, correo, telefono, vinculo, extra = {}) => {
    const p = await ins('persona', { organizacion_id: org.id, nombre, apellidos, estado, origen: 'manual', activo: true, es_prueba: false, ejecutivo_id: org === orgA ? A : undefined, ...extra });
    if (correo) await ins('persona_correo', { persona_id: p.id, correo, correo_norm: correo, tipo: 'trabajo', principal: true });
    if (telefono) await ins('persona_telefono', { persona_id: p.id, telefono, telefono_norm: telefono.replace(/\D/g, ''), tipo: 'movil', principal: true });
    if (vinculo) await ins('persona_empresa', { persona_id: p.id, empresa_id: vinculo.id, cargo: 'Gerente', principal: true });
    return p;
  };
  const P = {
    rosa: await persona(orgA, 'Rosa', 'Aromo Pérez', 'activo', 'rosa@aromoazul.test', '+56911110001', E.panaderia),
    tomas: await persona(orgA, 'Tomás', 'Cóndor Díaz', 'activo', 'tomas@condornevado.test', '+56911110002', E.transportes),
    ines: await persona(orgA, 'Inés', 'Roble Soto', 'activo', 'ines@roblealto.test', '+56911110003', E.constructora),
    bruno: await persona(orgA, 'Bruno', 'Prospecto Ruiz', 'prospecto', 'bruno@prospecto.test', '+56911110004', null, { rubro: 'Gastronomía', necesidad: 'Contabilidad mensual' }),
    marta: await persona(orgA, 'Marta', 'Prospecto Vega', 'prospecto', 'marta@prospecto.test', '+56911110005', null, { rubro: 'Transporte', necesidad: 'Oficina virtual' }),
    hugo: await persona(orgA, 'Hugo', 'Prospecto Lara', 'prospecto', null, '+56911110006', null, { rubro: 'Salud' }),
    pia: await persona(orgA, 'Pía', 'Perdida Mora', 'perdido', 'pia@perdida.test', null, null),
    secreto: await persona(orgB, 'Secreto', 'Solo De B', 'prospecto', 'secreto@soloenb.test', '+56977770777', null),
  };

  // ── Tareas ──────────────────────────────────────────────────────────────────
  const tarea = (org, titulo, responsable, estado, prioridad, vence, empresaId, extra = {}) => ins('tarea', {
    organizacion_id: org.id, titulo, responsable_id: responsable, estado, prioridad, vence_at: vence, empresa_id: empresaId, tipo: 'tarea', origen: 'manual',
    creado_por: responsable, visibilidad: 'proyecto', es_prueba: false, completed_at: estado === 'completada' ? dia(-1) : undefined, ...extra,
  });
  await tarea(orgA, 'Enviar F29 de Panadería Aromo Azul', A, 'pendiente', 'alta', aLaHora(dia(-5), 18), E.panaderia.id);
  await tarea(orgA, 'Llamar a Transportes Cóndor Nevado por la deuda', A, 'pendiente', 'critica', aLaHora(dia(-2), 12), E.transportes.id);
  await tarea(orgA, 'Revisar libro de compras de Ferretería Tornillo Feliz', A, 'en_proceso', 'media', aLaHora(dia(0), 23, 30), E.ferreteria.id);
  await tarea(orgA, 'Preparar balance de Clínica Dental Sonrisa Clara', A, 'pendiente', 'media', aLaHora(dia(0), 23, 45), E.dental.id);
  await tarea(orgA, 'Actualizar Previred de Constructora Roble Alto', A, 'pendiente', 'alta', aLaHora(dia(3), 18), E.constructora.id);
  await tarea(orgA, 'Enviar cotización a Bruno Prospecto', A, 'pendiente', 'baja', aLaHora(dia(6), 18), null, { persona_id: P.bruno.id });
  await tarea(orgA, 'Cerrar mes de Café Luna Tostada', A, 'completada', 'media', aLaHora(dia(-3), 18), E.cafe.id);
  await tarea(orgA, 'Renovar contrato de Imprenta Papel Veloz', A2, 'pendiente', 'alta', aLaHora(dia(-1), 18), E.imprenta.id);
  await tarea(orgA, 'Revisar liquidaciones de Taller Biela Roja', A2, 'pendiente', 'media', aLaHora(dia(4), 18), E.taller.id);
  await tarea(orgA, 'Conciliar banco de Agrícola Viña Serena', A2, 'en_proceso', 'media', aLaHora(dia(2), 18), E.agricola.id);
  await tarea(orgB, 'Tarea secreta de la Organización B', usuarios.adminB.id, 'pendiente', 'alta', aLaHora(dia(1), 18), E.minera.id);

  // ── Reuniones ───────────────────────────────────────────────────────────────
  const reunion = (org, titulo, inicio, creador, extra = {}) => ins('reunion', {
    organizacion_id: org.id, titulo, sala: `sala-falsa-${crypto.randomUUID().slice(0, 8)}`, inicia_at: inicio, duracion_min: 30, estado: 'agendada', creado_por: creador, ...extra,
  });
  await reunion(orgA, 'Revisión tributaria con Rosa Aromo', aLaHora(dia(0), 23, 30), A, { persona_id: P.rosa.id, empresa_id: E.panaderia.id });
  await reunion(orgA, 'Reunión de equipo', aLaHora(dia(1), 10), A);
  await reunion(orgA, 'Presentación a Marta Prospecto', aLaHora(dia(2), 15, 30), A, { persona_id: P.marta.id });
  await reunion(orgB, 'Reunión secreta de B', aLaHora(dia(1), 11), usuarios.adminB.id);

  // ── Documentos: libro de la firma y libros de las empresas ──────────────────
  const emitidoFirma = (e, tipo, f, neto, cliente, d, n = -1) => ins('documentos_emitidos', {
    empresa_id: e.id, rut_cliente: '76111222-3', razon_social_cliente: cliente, tipo_dte: tipo, folio: f, monto_neto: neto, monto_iva: Math.round(neto * 0.19), monto_total: Math.round(neto * 1.19), fecha_emision: fecha(n, d),
  });
  await emitidoFirma(E.principal, 33, 9001, 90000, 'Panadería Aromo Azul SpA', 5);
  await emitidoFirma(E.principal, 33, 9002, 150000, 'Transportes Cóndor Nevado Ltda', 5);
  await emitidoFirma(E.principal, 33, 9003, 50000, 'Ferretería Tornillo Feliz SpA', 5);
  // Un RUT distinto por contraparte: el libro agrupa por RUT.
  const rutDe = (nombre) => `77${String(parseInt(huella(nombre).slice(0, 6), 16) % 1000000).padStart(6, '0')}-3`;
  const emitidoEmpresa = (e, tipo, f, neto, cliente, d, n = -1) => ins('documentos_emitidos_empresa', {
    empresa_id: e.id, rut_cliente: rutDe(cliente), razon_social_cliente: cliente, tipo_dte: tipo, folio: f, monto_neto: neto, monto_iva: Math.round(neto * 0.19), monto_total: Math.round(neto * 1.19), fecha_emision: fecha(n, d), periodo_tributario: fecha(n),
  });
  const recibidoEmpresa = (e, tipo, f, neto, prov, d, n = -1) => ins('documentos_recibidos_empresa', {
    empresa_id: e.id, rut_proveedor: rutDe(prov), razon_social_proveedor: prov, tipo_dte: tipo, folio: f, monto_neto: neto, monto_iva: Math.round(neto * 0.19), monto_total: Math.round(neto * 1.19), fecha_emision: fecha(n, d), periodo_tributario: fecha(n),
  });
  await emitidoEmpresa(E.panaderia, 33, 201, 1200000, 'Supermercado Trigo Dorado', 3);
  await emitidoEmpresa(E.panaderia, 33, 202, 800000, 'Hotel Cerro Verde', 12);
  await emitidoEmpresa(E.panaderia, 33, 203, 500000, 'Casino Mina Clara', 20);
  await emitidoEmpresa(E.panaderia, 61, 204, 100000, 'Hotel Cerro Verde', 22);
  await recibidoEmpresa(E.panaderia, 33, 7001, 600000, 'Molino Harina Fina', 4);
  await recibidoEmpresa(E.panaderia, 33, 7002, 250000, 'Gas Andino', 10);
  await recibidoEmpresa(E.panaderia, 33, 7003, 150000, 'Envases del Sur', 18);
  await emitidoEmpresa(E.panaderia, 33, 210, 900000, 'Supermercado Trigo Dorado', 2, 0);
  await emitidoEmpresa(E.transportes, 33, 301, 3000000, 'Minimarket Ruta Cinco', 7);
  await recibidoEmpresa(E.transportes, 33, 8001, 1400000, 'Combustibles Pampa', 9);
  await emitidoEmpresa(E.minera, 33, 901, 7777777, 'Cliente Secreto de B', 7);

  // ── Contabilidad de la panadería ────────────────────────────────────────────
  const cuentas = [['1101', 'Activo', 'Caja'], ['1102', 'Activo', 'Banco'], ['1103', 'Activo', 'Clientes'], ['2101', 'Pasivo', 'Proveedores'], ['2102', 'Pasivo', 'IVA por pagar'], ['3101', 'Patrimonio', 'Capital'], ['4101', 'Ingreso', 'Ventas'], ['5101', 'Gasto', 'Costo de ventas'], ['5102', 'Gasto', 'Sueldos']];
  for (const [codigo, tipo, descripcion] of cuentas) await ins('plan_cuentas', { empresa_id: E.panaderia.id, codigo, tipo_cuenta: tipo, descripcion, grupo: tipo, es_editable: true });
  const asiento = async (numero, d, tipoA, glosa, lineas) => {
    const k = await ins('comprobantes', { empresa_id: E.panaderia.id, usuario_id: A, numero_comprobante: numero, fecha: fecha(-1, d), tipo: tipoA, glosa, estado: 'Contabilizado', contabilizado_por: 'Carla Demo' });
    for (const [cuenta_codigo, debe, haber] of lineas) await ins('comprobantes_detalle', { comprobante_id: k.id, cuenta_codigo, debe, haber });
  };
  await asiento(1, 1, 'TRASPASO', 'Aporte de capital', [['1102', 5000000, 0], ['3101', 0, 5000000]]);
  await asiento(2, 5, 'INGRESO', 'Venta del mes', [['1103', 2975000, 0], ['4101', 0, 2500000], ['2102', 0, 475000]]);
  await asiento(3, 12, 'EGRESO', 'Compra de insumos', [['5101', 1000000, 0], ['2102', 190000, 0], ['2101', 0, 1190000]]);
  await asiento(4, 28, 'EGRESO', 'Pago de sueldos', [['5102', 1800000, 0], ['1102', 0, 1800000]]);

  // ── RRHH de la panadería ────────────────────────────────────────────────────
  const trabajador = async (nombres, apellido, cargo, sueldo, estado = 'activo') => {
    const rut = String(20000000 + Math.floor(sueldo / 1000));
    const t = await ins('rem_trabajador', {
      organizacion_id: orgA.id, empresa_id: E.panaderia.id, nombres, apellido_paterno: apellido, rut_encrypted: cifrar(llave, rut), rut_hash: huella(`${rut}-${nombres}`),
      cargo, departamento: 'Producción', sueldo_base: sueldo, tipo_contrato: 'indefinido', estado_contrato: estado, fecha_ingreso: fecha(-24), tipo_sueldo_base: 'mes', gratificacion_tipo: 'no', tipo_pago: 'transferencia', sexo: 'F', tipo_jornada: 'completa', creado_por: A,
    });
    if (estado === 'activo') {
      await ins('rem_liquidacion', { organizacion_id: orgA.id, empresa_id: E.panaderia.id, trabajador_id: t.id, periodo: fecha(-1), estado: 'pagada', dias_trabajados: 30, total_imponible: sueldo, total_no_imponible: 50000, total_haberes: sueldo + 50000, base_tributable: sueldo, total_descuentos: Math.round(sueldo * 0.2), liquido_pagar: sueldo + 50000 - Math.round(sueldo * 0.2), aportes_patronales: Math.round(sueldo * 0.03) });
    }
    return t;
  };
  await trabajador('Julia', 'Harina', 'Maestra panadera', 900000);
  await trabajador('Pedro', 'Masa', 'Ayudante', 600000);
  await trabajador('Sara', 'Horno', 'Vendedora', 550000);
  await trabajador('Luis', 'Levadura', 'Repartidor', 500000, 'inactivo');

  // ── Banco y caja de la panadería ────────────────────────────────────────────
  const cuenta = await ins('cuenta_bancaria', { organizacion_id: orgA.id, empresa_id: E.panaderia.id, banco: 'Banco Falso', numero_cuenta: '000111222', tipo: 'corriente', alias: 'Cuenta principal', moneda: 'CLP', activo: true, creado_por: A });
  let saldo = 1000000;
  for (const [d, descripcion, cargo, abono, estado] of [[3, 'Transferencia de Supermercado Trigo Dorado', 0, 1428000, 'CONCILIADO'], [8, 'Pago Molino Harina Fina', 714000, 0, 'CONCILIADO'], [14, 'Transferencia de Hotel Cerro Verde', 0, 952000, 'PENDIENTE'], [21, 'Pago Gas Andino', 297500, 0, 'PENDIENTE'], [28, 'Pago de sueldos', 1800000, 0, 'PENDIENTE']]) {
    saldo += abono - cargo;
    await ins('movimientos_bancarios', { empresa_id: E.panaderia.id, banco: 'Banco Falso', numero_cuenta: '000111222', cuenta_id: cuenta.id, fecha: fecha(-1, d), descripcion, cargo, abono, saldo, estado });
  }
  for (const [tipo, d, nombre, monto, glosa] of [['INGRESO', 10, 'Venta mesón', 150000, 'Venta en efectivo'], ['EGRESO', 15, 'Feria del barrio', 40000, 'Compra de frutas'], ['INGRESO', 25, 'Venta mesón', 90000, 'Venta en efectivo']]) {
    await ins('movimientos_caja', { empresa_id: E.panaderia.id, organizacion_id: orgA.id, tipo, fecha: fecha(-1, d), nombre, monto, medio_pago: 'efectivo', glosa, creado_por: 'Carla Demo' });
  }

  // ── F29 y Previred ──────────────────────────────────────────────────────────
  const f29 = (clave, estado, iva, sinMov = false) => ins('f29_declaracion', {
    organizacion_id: orgA.id, empresa_id: E[clave].id, periodo: fecha(-1), version: 1, vigente: true, estado, responsable_id: A, vencimiento: fecha(0, 20), sin_movimiento: sinMov,
    iva_pagar: iva, total_pagar: iva, iva_determinado: iva,
  });
  await f29('panaderia', 'declarado', 285000);
  await f29('transportes', 'guardado', 304000);
  await f29('ferreteria', 'pendiente', 0);
  await f29('dental', 'datos_listos', 120000);
  await f29('cafe', 'declarado', 0, true);
  const previred = (clave, estado, total, trabajadores) => ins('previred_planilla', {
    organizacion_id: orgA.id, empresa_id: E[clave].id, periodo: fecha(-1), estado, responsable_id: A, vencimiento: fecha(0, 13), trabajadores, total_pagar: total, errores: 0, advertencias: 0, totales: {},
  });
  await previred('panaderia', 'pendiente', 410000, 3);
  await previred('taller', 'notificada', 230000, 2);

  const empresas = Object.fromEntries(Object.entries(E).map(([k, v]) => [k, { id: v.id, razon: v.razon_social }]));
  const personas = Object.fromEntries(Object.entries(P).map(([k, v]) => [k, v.id]));
  console.log(`  datos falsos: ${Object.keys(E).length} empresas · ${Object.keys(usuarios).length} usuarios · ${Object.keys(P).length} personas`);
  return { usuarios: sesiones, empresas, personas };
}
