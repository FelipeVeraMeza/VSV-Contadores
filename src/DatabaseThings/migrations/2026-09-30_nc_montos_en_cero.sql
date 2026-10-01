-- NC DEL ROBOT CON IVA Y TOTAL EN CERO · 30-09-2026
--
-- El robot de notas de crédito (nota_credito_debito.mjs) solo guardaba el neto:
-- las NC 127 a 132 quedaron con monto_iva = 0 y monto_total = 0. El robot ya se
-- corrigió; esto arregla las que quedaron grabadas.
--
-- Las seis anulan la factura completa (cod_ref 1) y su neto es igual al de la
-- factura referenciada, así que el IVA y el total son los de esa factura.
--
-- OJO: la 127 y la 128 anulan LAS DOS la factura 1472. Esta migración no decide
-- nada sobre eso; solo completa los montos de lo que se emitió en el SII.
UPDATE documentos_emitidos nc
   SET monto_iva   = f.monto_iva,
       monto_total = f.monto_total
  FROM documentos_emitidos f
 WHERE nc.tipo_dte = 61
   AND nc.ref_origen = 'robot'
   AND nc.cod_ref = 1
   AND COALESCE(nc.monto_total, 0) = 0
   AND f.empresa_id = nc.empresa_id
   AND f.tipo_dte = nc.tipo_dte_ref
   AND f.folio = nc.folio_ref
   AND f.monto_neto = nc.monto_neto
   AND nc.folio BETWEEN 127 AND 132;
