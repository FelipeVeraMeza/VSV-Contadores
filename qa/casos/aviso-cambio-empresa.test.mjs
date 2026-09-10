// ============================================================================
// CAMBIAR DE EMPRESA TIENE QUE AVISAR
// ----------------------------------------------------------------------------
// EL REPORTE (reunión con Víctor, 10-09-2026)
//   «cuando cambie de empresa algo diga que se cambió, o que avise la
//    notificación, porque no sé si es la empresa nueva o qué»
//
// Verificado antes de tocar nada: `GlobalCompanySelector.jsx` cambiaba la
// empresa activa y NO mostraba absolutamente nada. Cero toasts.
//
// POR QUÉ NO ES UN DETALLE DE COMODIDAD
// En contabilidad se contabiliza CONTRA LA EMPRESA ACTIVA, y en facturación se
// emite contra ella. Mirar una pantalla llena de números sin estar seguro de a
// quién pertenecen es exactamente como se contabiliza en la empresa equivocada.
//
// Se junta además con UX-05: si tampoco se puede cancelar un proceso largo, un
// error de selección se convierte en datos mal cargados que hay que deshacer.
//
// LO QUE SE PRUEBA ACÁ es el código del selector: que el aviso exista, que diga
// el nombre y que se marque el cambio. El comportamiento se verificó en el
// navegador —el toast aparece y el selector queda con anillo verde—.
// ============================================================================
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (() => {
    try { return readFileSync('src/components/ui/GlobalCompanySelector.jsx', 'utf8'); }
    catch { return ''; }
})();

describe('El selector avisa al cambiar', () => {
    test('EL AVISO EXISTE', () => {
        // La comprobación que justifica el cambio: antes no había ningún toast
        // en todo el archivo.
        assert.ok(src.includes('toast'), 'el selector no avisa nada al cambiar');
        assert.ok(src.includes("from '@/components/ui/use-toast'"),
            'falta importar el aviso');
    });

    test('EL AVISO DICE EL NOMBRE DE LA EMPRESA', () => {
        // Un «empresa cambiada» genérico no sirve: el problema de Víctor era
        // justamente no saber CUÁL.
        assert.ok(/Ahora est[aá]s en \$\{opcion\.nombre\}/.test(src),
            'el aviso no nombra la empresa a la que se cambió');
    });

    test('dice también de dónde venía', () => {
        // Ver el par «antes → ahora» es lo que confirma que el cambio ocurrió,
        // y no que uno ya estaba ahí.
        assert.ok(src.includes('Antes:'), 'el aviso no dice cuál era la anterior');
    });

    test('el consolidado también avisa', () => {
        // Es el modo donde se ven datos de TODAS las empresas juntas: si algo
        // merece aviso, es ese.
        assert.ok(src.includes('Ahora ves todas las empresas'),
            'pasar al consolidado no avisa');
    });

    test('no avisa cuando se elige la misma empresa', () => {
        // Un aviso que salta sin que nada cambie enseña a ignorarlo, y el día
        // que importe tampoco se va a leer.
        assert.ok(/if \(opcion\.nombre !== anterior\)/.test(src),
            'avisa aunque se vuelva a elegir la empresa en la que ya estabas');
    });
});

describe('El selector se marca tras el cambio', () => {
    test('hay un estado para destacarlo', () => {
        // El aviso se lee y se va; el anillo lleva la vista AL SITIO donde vive
        // la respuesta, que es lo que uno mira la próxima vez que duda.
        assert.ok(src.includes('recienCambiada'), 'falta la marca visual');
        assert.ok(src.includes('ring-2'), 'el selector no se destaca');
    });

    test('la marca se apaga sola', () => {
        // Un resaltado permanente deja de significar «acaba de cambiar».
        assert.ok(/setTimeout\(\(\) => setRecienCambiada\(false\)/.test(src),
            'la marca no se apaga');
    });

    test('se reinicia al cambiar otra vez', () => {
        // Sin `selectedCompany?.id` en las dependencias, elegir otra empresa
        // mientras el destello sigue encendido no lo reiniciaba.
        assert.ok(/\[recienCambiada, selectedCompany\?\.id\]/.test(src),
            'el destello no se reinicia si se cambia dos veces seguidas');
    });
});
