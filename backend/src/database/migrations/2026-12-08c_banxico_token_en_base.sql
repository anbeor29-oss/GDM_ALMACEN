-- ============================================================================
-- Token de Banxico (SIE) guardado EN LA BASE, no en una variable de entorno.
--
-- POR QUÉ
-- `BANXICO_TOKEN` es el interruptor del tipo de cambio: sin él no hay
-- actualización automática y el reloj de las 05:30 se salta solo. Vivía sólo en
-- las variables de Render, así que ponerlo exigía:
--   entrar al panel de Render → Environment → escribir la variable → esperar a
--   que el servicio reinicie,
-- es decir, alguien con acceso de administrador de infraestructura. El usuario
-- que descubre el problema —en Facturas → Tipos de cambio → Bitácora, donde el
-- renglón diario decía «OMITIDO: BANXICO_TOKEN no configurado»— no es esa
-- persona, y además el token del SIE es gratuito y lo saca cualquiera del
-- portal de Banxico en dos minutos.
--
-- Ahora se captura en la MISMA pantalla donde se descubre que falta.
--
-- CIFRADO
-- El token se guarda cifrado con la bóveda (`SAT_VAULT_KEY`), la misma que ya
-- protege la API key de SatGo y la e.firma. No se inventa un segundo esquema de
-- cifrado para una tercera credencial.
--
-- SIN PUERTA DE SALIDA
-- No hay ruta que devuelva el token. Entra, se cifra y se usa; la pantalla sólo
-- puede saber SI HAY o NO HAY, y ver sus últimos 4 caracteres para reconocerlo.
--
-- COMPATIBILIDAD
-- La variable de entorno SIGUE FUNCIONANDO. El resolvedor busca primero en esta
-- tabla y, si no hay nada, cae a `process.env.BANXICO_TOKEN`. Un despliegue que
-- ya la tenía puesta no se entera de este cambio.
-- ============================================================================

CREATE TABLE IF NOT EXISTS banxico_config (
  id          INT PRIMARY KEY DEFAULT 1,
  token       TEXT,          -- token del SIE de Banxico, CIFRADO con SAT_VAULT_KEY
  cola        VARCHAR(8),    -- últimos 4 caracteres EN CLARO, sólo para reconocerlo
  updated_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_by  UUID,          -- quién lo capturó (users.id); informativo
  CONSTRAINT banxico_config_una_fila CHECK (id = 1)
);
INSERT INTO banxico_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
