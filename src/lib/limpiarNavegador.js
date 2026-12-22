// Al cerrar la sesión se borra todo del navegador, menos los atajos del inicio
// (claves «inicio.<usuario>»: ids de botones, sin datos de nadie). Si no, cada
// salida le borraba a la persona lo que había elegido. 21-12-2026
export const limpiarNavegador = (guardado = localStorage) => {
  const conservar = Object.keys(guardado).filter((k) => k.startsWith('inicio.')).map((k) => [k, guardado.getItem(k)]);
  guardado.clear();
  for (const [k, v] of conservar) guardado.setItem(k, v);
};
