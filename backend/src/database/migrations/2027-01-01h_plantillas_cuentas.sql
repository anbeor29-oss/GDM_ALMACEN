-- 2027-01-01h — Plantillas de cuentas (29/12/2026)
--
-- PARA QUÉ. El usuario configura las cuentas de un módulo (hoy: las 11 de
-- Producción) en una empresa de DEMOSTRACIÓN, la prueba, y al borrar la demo
-- quiere que esa configuración «se quede para todos». No se puede copiar un
-- número de cuenta de una empresa a otra —cada una tiene su máscara y su
-- catálogo—, así que la plantilla guarda lo que sí viaja:
--   · el papel (PROD_MP…), el NOMBRE de la cuenta, tipo y naturaleza;
--   · de qué cuenta cuelga, por NOMBRE y por agrupador SAT;
--   · el agrupador SAT que el usuario le confirmó.
-- Al aplicarla en otra empresa, NEXO propone renglón por renglón (usar una cuenta
-- que ya existe con ese nombre, o crear la subcuenta bajo el padre equivalente con
-- la máscara de ESA empresa) y el usuario confirma. Nada se crea sin su clic.
--
-- No trae cifras ni números de cuenta: sólo lo que el usuario dejó configurado.

CREATE TABLE IF NOT EXISTS plantillas_cuentas (
  id            BIGSERIAL PRIMARY KEY,
  clave         VARCHAR(30) NOT NULL UNIQUE,          -- 'PRODUCCION'
  nombre        VARCHAR(120) NOT NULL,
  origen_rfc    VARCHAR(13),                          -- de qué empresa se tomó (sólo referencia)
  guardada_por  UUID REFERENCES users(id) ON DELETE SET NULL,
  guardada_at   TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS plantillas_cuentas_renglones (
  id               BIGSERIAL PRIMARY KEY,
  plantilla_id     BIGINT NOT NULL REFERENCES plantillas_cuentas(id) ON DELETE CASCADE,
  rol              VARCHAR(40) NOT NULL,
  orden            INT NOT NULL DEFAULT 0,
  nombre_cuenta    VARCHAR(200) NOT NULL,
  tipo             VARCHAR(20) NOT NULL,
  naturaleza       VARCHAR(10) NOT NULL,
  agrupador        VARCHAR(20),                       -- el que tenía la cuenta (sugerencia)
  padre_nombre     VARCHAR(200),
  padre_agrupador  VARCHAR(20),
  era_subcuenta_nueva BOOLEAN NOT NULL DEFAULT false, -- la demo la creó (true) o ya venía en el catálogo
  UNIQUE (plantilla_id, rol)
);

COMMENT ON TABLE plantillas_cuentas IS
  'Configuración de cuentas que viaja entre empresas por NOMBRE y agrupador, nunca por número. Se aplica con confirmación del usuario.';

-- REVERSIÓN:
--   DROP TABLE IF EXISTS plantillas_cuentas_renglones;
--   DROP TABLE IF EXISTS plantillas_cuentas;
