-- ============================================================================
-- USUARIOS — MÓDULOS QUITADOS (la capa que faltaba: restar)
--
-- `extra_modules` sólo SUMA. Pero un encargado de almacén puede necesitar
-- Tesorería para ver lo que debe pagarse y NO los bancos; o traer «XML del
-- SAT» por su grupo sin que a su empresa le interese que lo vea. Hasta hoy la
-- única salida era cambiarlo de grupo —y perder lo demás— o inventar un grupo
-- nuevo por cada caso.
--
-- Esta columna RESTA, y gana sobre todo lo demás: lo que esté aquí no se ve,
-- venga del grupo o de extra_modules. El orden es:
--     (grupo ∪ extra) − quitados   ∩   módulos de la empresa
-- ============================================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS denied_modules TEXT[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN users.denied_modules IS
  'Módulos que se le QUITAN a este usuario aunque su grupo o extra_modules se los den. Sustractivo: gana sobre todo.';
