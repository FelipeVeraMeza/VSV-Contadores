-- ⚠️ NO APLICADO · espera la decisión de Felipe (borra filas de movimientos_bancarios)
--
-- LOS 115 DUPLICADOS DE ABRIL
-- La cartola de abril entró dos veces: el 10-05 por Excel (el lector la pasaba
-- a MAYÚSCULAS) y el 11-05 por el robot (con mayúsculas y minúsculas). El
-- anti-duplicados comparaba la glosa tal cual, así que «ABONO CUENTA BCI» y
-- «Abono Cuenta BCI» con el mismo monto y el mismo saldo entraron las dos: abril
-- muestra $1.179.899 de más y no cuadra. (El anti-duplicados ya se corrigió el
-- 07-10: no vuelve a pasar.)
--
-- Mismo movimiento = misma cuenta, fecha, glosa (sin importar mayúsculas),
-- cargo, abono y SALDO (dos transferencias iguales el mismo día tienen saldos
-- distintos, así que no se confunden). Se conserva la que esté conciliada o
-- referida por un pago; si ninguna, la del robot. Las borradas quedan
-- respaldadas en movimientos_bancarios_dup_20261007 (para deshacer: ver abajo).
--
-- Aplicar:  node src/DatabaseThings/migrations/aplicar_migracion.mjs src/DatabaseThings/pendientes/2026-10-07_cartola_duplicados_abril.sql
CREATE TABLE IF NOT EXISTS movimientos_bancarios_dup_20261007 (LIKE movimientos_bancarios);

WITH grupos AS (
    SELECT m.id,
           row_number() OVER (
               PARTITION BY m.cuenta_id, m.fecha, upper(regexp_replace(trim(m.descripcion), '\s+', ' ', 'g')),
                            m.cargo, m.abono, m.saldo
               ORDER BY (EXISTS (SELECT 1 FROM conciliacion_pago c WHERE c.movimiento_id = m.id)
                         OR EXISTS (SELECT 1 FROM pago_flow p WHERE p.deposito_movimiento_id = m.id)) DESC,
                        (COALESCE(m.estado, 'PENDIENTE') <> 'PENDIENTE') DESC,
                        (m.descripcion <> upper(m.descripcion)) DESC,
                        m.created_at, m.id
           ) AS n
      FROM movimientos_bancarios m
), sobran AS (
    SELECT g.id FROM grupos g
     WHERE g.n > 1
       AND NOT EXISTS (SELECT 1 FROM conciliacion_pago c WHERE c.movimiento_id = g.id)
       AND NOT EXISTS (SELECT 1 FROM pago_flow p WHERE p.deposito_movimiento_id = g.id)
), respaldo AS (
    INSERT INTO movimientos_bancarios_dup_20261007
    SELECT m.* FROM movimientos_bancarios m JOIN sobran s ON s.id = m.id
     WHERE NOT EXISTS (SELECT 1 FROM movimientos_bancarios_dup_20261007 d WHERE d.id = m.id)
    RETURNING id
)
DELETE FROM movimientos_bancarios m USING sobran s WHERE m.id = s.id;

-- DESHACER:
-- INSERT INTO movimientos_bancarios
-- SELECT d.* FROM movimientos_bancarios_dup_20261007 d
--  WHERE NOT EXISTS (SELECT 1 FROM movimientos_bancarios m WHERE m.id = d.id);
