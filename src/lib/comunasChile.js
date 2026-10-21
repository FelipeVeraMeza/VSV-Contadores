// LAS 346 COMUNAS DE CHILE Y SU REGIÓN · 20-10-2026
// ----------------------------------------------------------------------------
// La pide el formulario de la oficina virtual (Matías, 20-10-2026): el cliente
// escribe dirección y comuna, y la región se deduce. Antes se pedían las tres
// sueltas y el contrato modelo traía «Comuna de XXXX, Región XXXX»: una comuna
// mal escrita o una región que no calza con ella quedaba en un documento que
// se firma.
//
// División político-administrativa vigente desde 2018 (creación de la Región de
// Ñuble): 16 regiones, 346 comunas. La prueba qa/casos/ov-base.test.mjs cuenta
// las dos cifras y revisa casos conocidos.
//
// `region` es el nombre corto (el que se guarda y se filtra) y `oficial` el que
// va en el contrato: «comuna de Providencia, Región Metropolitana de Santiago».
// Archivo puro: lo usan el servidor y la pantalla.
// ============================================================================

export const REGIONES = [
  { region: 'Arica y Parinacota', oficial: 'Región de Arica y Parinacota', comunas: ['Arica', 'Camarones', 'Putre', 'General Lagos'] },
  { region: 'Tarapacá', oficial: 'Región de Tarapacá', comunas: ['Iquique', 'Alto Hospicio', 'Pozo Almonte', 'Camiña', 'Colchane', 'Huara', 'Pica'] },
  { region: 'Antofagasta', oficial: 'Región de Antofagasta', comunas: ['Antofagasta', 'Mejillones', 'Sierra Gorda', 'Taltal', 'Calama', 'Ollagüe', 'San Pedro de Atacama', 'Tocopilla', 'María Elena'] },
  { region: 'Atacama', oficial: 'Región de Atacama', comunas: ['Copiapó', 'Caldera', 'Tierra Amarilla', 'Chañaral', 'Diego de Almagro', 'Vallenar', 'Alto del Carmen', 'Freirina', 'Huasco'] },
  {
    region: 'Coquimbo', oficial: 'Región de Coquimbo', comunas: [
      'La Serena', 'Coquimbo', 'Andacollo', 'La Higuera', 'Paihuano', 'Vicuña', 'Illapel', 'Canela', 'Los Vilos',
      'Salamanca', 'Ovalle', 'Combarbalá', 'Monte Patria', 'Punitaqui', 'Río Hurtado',
    ],
  },
  {
    region: 'Valparaíso', oficial: 'Región de Valparaíso', comunas: [
      'Valparaíso', 'Casablanca', 'Concón', 'Juan Fernández', 'Puchuncaví', 'Quintero', 'Viña del Mar', 'Isla de Pascua',
      'Los Andes', 'Calle Larga', 'Rinconada', 'San Esteban', 'La Ligua', 'Cabildo', 'Papudo', 'Petorca', 'Zapallar',
      'Quillota', 'La Calera', 'Hijuelas', 'La Cruz', 'Nogales', 'San Antonio', 'Algarrobo', 'Cartagena', 'El Quisco',
      'El Tabo', 'Santo Domingo', 'San Felipe', 'Catemu', 'Llaillay', 'Panquehue', 'Putaendo', 'Santa María', 'Quilpué',
      'Limache', 'Olmué', 'Villa Alemana',
    ],
  },
  {
    region: 'Metropolitana', oficial: 'Región Metropolitana de Santiago', comunas: [
      'Santiago', 'Cerrillos', 'Cerro Navia', 'Conchalí', 'El Bosque', 'Estación Central', 'Huechuraba', 'Independencia',
      'La Cisterna', 'La Florida', 'La Granja', 'La Pintana', 'La Reina', 'Las Condes', 'Lo Barnechea', 'Lo Espejo',
      'Lo Prado', 'Macul', 'Maipú', 'Ñuñoa', 'Pedro Aguirre Cerda', 'Peñalolén', 'Providencia', 'Pudahuel', 'Quilicura',
      'Quinta Normal', 'Recoleta', 'Renca', 'San Joaquín', 'San Miguel', 'San Ramón', 'Vitacura', 'Puente Alto', 'Pirque',
      'San José de Maipo', 'Colina', 'Lampa', 'Tiltil', 'San Bernardo', 'Buin', 'Calera de Tango', 'Paine', 'Melipilla',
      'Alhué', 'Curacaví', 'María Pinto', 'San Pedro', 'Talagante', 'El Monte', 'Isla de Maipo', 'Padre Hurtado', 'Peñaflor',
    ],
  },
  {
    region: "O'Higgins", oficial: "Región del Libertador General Bernardo O'Higgins", comunas: [
      'Rancagua', 'Codegua', 'Coinco', 'Coltauco', 'Doñihue', 'Graneros', 'Las Cabras', 'Machalí', 'Malloa', 'Mostazal',
      'Olivar', 'Peumo', 'Pichidegua', 'Quinta de Tilcoco', 'Rengo', 'Requínoa', 'San Vicente', 'Pichilemu', 'La Estrella',
      'Litueche', 'Marchigüe', 'Navidad', 'Paredones', 'San Fernando', 'Chépica', 'Chimbarongo', 'Lolol', 'Nancagua',
      'Palmilla', 'Peralillo', 'Placilla', 'Pumanque', 'Santa Cruz',
    ],
  },
  {
    region: 'Maule', oficial: 'Región del Maule', comunas: [
      'Talca', 'Constitución', 'Curepto', 'Empedrado', 'Maule', 'Pelarco', 'Pencahue', 'Río Claro', 'San Clemente',
      'San Rafael', 'Cauquenes', 'Chanco', 'Pelluhue', 'Curicó', 'Hualañé', 'Licantén', 'Molina', 'Rauco', 'Romeral',
      'Sagrada Familia', 'Teno', 'Vichuquén', 'Linares', 'Colbún', 'Longaví', 'Parral', 'Retiro', 'San Javier',
      'Villa Alegre', 'Yerbas Buenas',
    ],
  },
  {
    region: 'Ñuble', oficial: 'Región de Ñuble', comunas: [
      'Chillán', 'Bulnes', 'Chillán Viejo', 'El Carmen', 'Pemuco', 'Pinto', 'Quillón', 'San Ignacio', 'Yungay', 'Quirihue',
      'Cobquecura', 'Coelemu', 'Ninhue', 'Portezuelo', 'Ránquil', 'Treguaco', 'San Carlos', 'Coihueco', 'Ñiquén',
      'San Fabián', 'San Nicolás',
    ],
  },
  {
    region: 'Biobío', oficial: 'Región del Biobío', comunas: [
      'Concepción', 'Coronel', 'Chiguayante', 'Florida', 'Hualqui', 'Lota', 'Penco', 'San Pedro de la Paz', 'Santa Juana',
      'Talcahuano', 'Tomé', 'Hualpén', 'Lebu', 'Arauco', 'Cañete', 'Contulmo', 'Curanilahue', 'Los Álamos', 'Tirúa',
      'Los Ángeles', 'Antuco', 'Cabrero', 'Laja', 'Mulchén', 'Nacimiento', 'Negrete', 'Quilaco', 'Quilleco', 'San Rosendo',
      'Santa Bárbara', 'Tucapel', 'Yumbel', 'Alto Biobío',
    ],
  },
  {
    region: 'La Araucanía', oficial: 'Región de La Araucanía', comunas: [
      'Temuco', 'Carahue', 'Cunco', 'Curarrehue', 'Freire', 'Galvarino', 'Gorbea', 'Lautaro', 'Loncoche', 'Melipeuco',
      'Nueva Imperial', 'Padre Las Casas', 'Perquenco', 'Pitrufquén', 'Pucón', 'Saavedra', 'Teodoro Schmidt', 'Toltén',
      'Vilcún', 'Villarrica', 'Cholchol', 'Angol', 'Collipulli', 'Curacautín', 'Ercilla', 'Lonquimay', 'Los Sauces',
      'Lumaco', 'Purén', 'Renaico', 'Traiguén', 'Victoria',
    ],
  },
  { region: 'Los Ríos', oficial: 'Región de Los Ríos', comunas: ['Valdivia', 'Corral', 'Lanco', 'Los Lagos', 'Máfil', 'Mariquina', 'Paillaco', 'Panguipulli', 'La Unión', 'Futrono', 'Lago Ranco', 'Río Bueno'] },
  {
    region: 'Los Lagos', oficial: 'Región de Los Lagos', comunas: [
      'Puerto Montt', 'Calbuco', 'Cochamó', 'Fresia', 'Frutillar', 'Los Muermos', 'Llanquihue', 'Maullín', 'Puerto Varas',
      'Castro', 'Ancud', 'Chonchi', 'Curaco de Vélez', 'Dalcahue', 'Puqueldón', 'Queilén', 'Quellón', 'Quemchi', 'Quinchao',
      'Osorno', 'Puerto Octay', 'Purranque', 'Puyehue', 'Río Negro', 'San Juan de la Costa', 'San Pablo', 'Chaitén',
      'Futaleufú', 'Hualaihué', 'Palena',
    ],
  },
  { region: 'Aysén', oficial: 'Región de Aysén del General Carlos Ibáñez del Campo', comunas: ['Coyhaique', 'Lago Verde', 'Aysén', 'Cisnes', 'Guaitecas', 'Cochrane', "O'Higgins", 'Tortel', 'Chile Chico', 'Río Ibáñez'] },
  { region: 'Magallanes', oficial: 'Región de Magallanes y de la Antártica Chilena', comunas: ['Punta Arenas', 'Laguna Blanca', 'Río Verde', 'San Gregorio', 'Cabo de Hornos', 'Antártica', 'Porvenir', 'Primavera', 'Timaukel', 'Natales', 'Torres del Paine'] },
];

/** Para comparar: sin tildes, sin mayúsculas, sin apóstrofos ni guiones. */
export const normalizarNombre = (t) => String(t ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/['’`´]/g, '').replace(/[-_.]/g, ' ')
  .replace(/\s+/g, ' ').trim();

// Otras formas en que la gente escribe la misma comuna (y la del SII).
const ALIAS = {
  calera: 'La Calera',
  'llay llay': 'Llaillay',
  'aisen': 'Aysén',
  'puerto aysen': 'Aysén',
  coihaique: 'Coyhaique',
  marchihue: 'Marchigüe',
  paiguano: 'Paihuano',
  'til til': 'Tiltil',
  'chol chol': 'Cholchol',
  trehuaco: 'Treguaco',
  'puerto natales': 'Natales',
  'san jose de la mariquina': 'Mariquina',
  'santiago centro': 'Santiago',
  'nunoa': 'Ñuñoa',
};

export const COMUNAS = REGIONES.flatMap((r) => r.comunas.map((comuna) => ({ comuna, region: r.region, oficial: r.oficial })));

const POR_NOMBRE = new Map(COMUNAS.map((c) => [normalizarNombre(c.comuna), c]));

/** La comuna como está en la lista (con tildes) y su región, o null si no existe. */
export function buscarComuna(texto) {
  const n = normalizarNombre(texto);
  if (!n) return null;
  const directa = POR_NOMBRE.get(n);
  if (directa) return directa;
  const alias = ALIAS[n];
  return alias ? POR_NOMBRE.get(normalizarNombre(alias)) || null : null;
}

/** Sugerencias para el autocompletado: primero las que empiezan igual. */
export function sugerirComunas(texto, max = 8) {
  const n = normalizarNombre(texto);
  if (!n) return [];
  const empiezan = COMUNAS.filter((c) => normalizarNombre(c.comuna).startsWith(n));
  const contienen = COMUNAS.filter((c) => !normalizarNombre(c.comuna).startsWith(n) && normalizarNombre(c.comuna).includes(n));
  return [...empiezan, ...contienen].slice(0, max);
}

export const regionOficial = (region) => REGIONES.find((r) => r.region === region)?.oficial || region || '';
