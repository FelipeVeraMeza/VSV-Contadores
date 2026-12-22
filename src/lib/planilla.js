// La librería de Excel pesa 430 KB y se usa al importar o exportar, no al entrar.
// Se baja la primera vez que hace falta y queda a mano para lo que sigue.
let lib = null;
export const cargarXlsx = async () => { lib = lib || await import('xlsx'); return lib; };
/** Solo después de haber leído un archivo (que ya pasó por `cargarXlsx`). */
export const xlsxYa = () => lib;
