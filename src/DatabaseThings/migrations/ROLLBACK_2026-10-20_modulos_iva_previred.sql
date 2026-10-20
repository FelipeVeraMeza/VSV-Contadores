-- ROLLBACK · MÓDULOS IVA (F29) Y PREVIRED · 20-10-2026
--
-- Deshace 2026-10-20_modulos_iva_previred.sql.
--
-- ⚠️ BORRA las declaraciones, planillas, historiales y fichas tributarias
-- cargadas desde entonces, y las claves de Previred de los clientes. Respaldar
-- antes si ya hay datos reales.
--
-- NO deshace el relleno de periodo_tributario de las filas de total del mes
-- (39, 41, 48): ese dato es correcto por construcción —el folio ES el periodo—
-- y volver a dejarlo vacío solo escondería esas ventas del libro.
--
-- Antes de volver el CHECK de estado_f29 a sus tres valores, los estados
-- nuevos se pasan a PENDIENTE (o DECLARADO): si no, el ALTER falla.

BEGIN;

DROP TABLE IF EXISTS previred_evento;
DROP TABLE IF EXISTS previred_linea;
DROP TABLE IF EXISTS previred_planilla;
DROP TABLE IF EXISTS f29_evento;
DROP TABLE IF EXISTS f29_declaracion;
DROP TABLE IF EXISTS empresa_ficha_tributaria;
DROP TABLE IF EXISTS parametro_tributario_anual;
DROP TABLE IF EXISTS feriado;

ALTER TABLE empresa_credenciales DROP COLUMN IF EXISTS previred_rut_encrypted;
ALTER TABLE empresa_credenciales DROP COLUMN IF EXISTS previred_password_encrypted;

ALTER TABLE rem_trabajador DROP CONSTRAINT IF EXISTS rem_trabajador_sexo_check;
ALTER TABLE rem_trabajador DROP CONSTRAINT IF EXISTS rem_trabajador_jornada_check;
ALTER TABLE rem_trabajador DROP COLUMN IF EXISTS sexo;
ALTER TABLE rem_trabajador DROP COLUMN IF EXISTS nacionalidad;
ALTER TABLE rem_trabajador DROP COLUMN IF EXISTS tipo_jornada;

UPDATE empresa SET estado_f29 = 'PENDIENTE' WHERE estado_f29 IN ('GUARDADO', 'NOTIFICADO', 'VENCIDO');
ALTER TABLE empresa DROP CONSTRAINT IF EXISTS empresa_estado_f29_check;
ALTER TABLE empresa ADD CONSTRAINT empresa_estado_f29_check
    CHECK (estado_f29 IN ('DECLARADO', 'PENDIENTE', 'NO DECLARAR'));

CREATE OR REPLACE FUNCTION public.calcular_score_empresa()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE nuevo_score INT := 100;
BEGIN
    IF NEW.estado_pago = 'SERVICIO SUSPENDIDO' THEN nuevo_score := nuevo_score - 70;
    ELSIF NEW.estado_pago = 'NO PAGADO' THEN nuevo_score := nuevo_score - 40; END IF;
    IF NEW.estado_f29 = 'PENDIENTE' THEN nuevo_score := nuevo_score - 20; END IF;
    IF nuevo_score < 0 THEN nuevo_score := 0; END IF;
    IF nuevo_score > 100 THEN nuevo_score := 100; END IF;
    NEW.score := nuevo_score;
    RETURN NEW;
END;
$function$;

COMMIT;
