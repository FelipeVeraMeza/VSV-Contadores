-- ASIENTOS DE LOS LIBROS AUXILIARES · 03-11-2026
--
-- Hasta hoy registrar una boleta de honorarios o un retiro no contabilizaba
-- nada: el auxiliar decía una cosa y el Mayor otra, y el cuadre lo mostraba como
-- diferencia. Ahora cada registro deja su asiento y guarda de cuál se trata, para
-- deshacer los dos juntos y para llegar de la boleta a su comprobante.
--
--   honorario_recibido.comprobante_id       → el devengo (Debe 4201-02, Haber 2108-04 y 2105-04)
--   honorario_recibido.comprobante_pago_id  → el pago    (Debe 2105-04, Haber Caja/Banco)
--   retiro_socio.comprobante_id             → el retiro  (Debe 1111-0x, Haber Caja/Banco)
--
-- ON DELETE SET NULL igual que movimientos_caja: la protección para no borrar el
-- asiento por fuera está en eliminarComprobante (clase = 'auxiliar').
--
-- El activo fijo y el inventario quedan fuera a propósito: su contrapartida es
-- una decisión contable todavía sin tomar (ver docs/reporteria-libros-auxiliares.md).
--
-- Solo agrega columnas opcionales. Idempotente.
-- Rollback: ROLLBACK_2026-11-03_asientos_auxiliares.sql

ALTER TABLE honorario_recibido
    ADD COLUMN IF NOT EXISTS comprobante_id uuid REFERENCES comprobantes(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS comprobante_pago_id uuid REFERENCES comprobantes(id) ON DELETE SET NULL,
    -- El medio decide la cuenta del pago: efectivo → Caja, el resto → Banco.
    ADD COLUMN IF NOT EXISTS medio_pago varchar(20);

ALTER TABLE retiro_socio
    ADD COLUMN IF NOT EXISTS comprobante_id uuid REFERENCES comprobantes(id) ON DELETE SET NULL;
