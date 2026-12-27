-- ═══════════════════════════════════════════════════════════════════════════
-- PRODUCCION, MODULO APARTE
--
-- Hasta aqui el menu Produccion salia a quien tenia Inventario Y Productos, y
-- lo que cada quien podia hacer dentro lo decidian `producto:manage` e
-- `inventory:adjust`. El usuario lo pidio aparte: no todos los clientes
-- fabrican, y dentro de la planta no todos hacen lo mismo. Desde aqui:
--
--   · 'produccion' es un modulo contratable, con su casilla en Super Admin.
--   · Cada accion pide una habilidad fina 'produccion:*' (codigo:
--     modules/auth/capabilities.ts). Las capacidades no tienen CHECK en la base.
--   · Hay un grupo de trabajo nuevo, PRODUCCION, para la gente de planta.
--
-- NADIE PIERDE LO QUE YA USA. Una empresa con la lista de modulos abierta
-- (NULL o vacia) lo ve todo, como antes. Una con lista cerrada recibe el
-- modulo SOLO si ya tiene datos de produccion; las demas nacen sin el, que es
-- justo lo pedido. Un usuario que alcanzaba Produccion por modulos extra
-- (Inventario y Productos) recibe 'produccion' como extra.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE users DROP CONSTRAINT IF EXISTS chk_users_work_group;
ALTER TABLE users ADD CONSTRAINT chk_users_work_group
  CHECK (work_group IS NULL OR work_group = ANY (ARRAY[
    'ADMIN_ALL','VENTAS','ALMACEN','COMPRAS','TESORERIA','PUNTO_VENTA',
    'RECURSOS_HUMANOS','CONTABILIDAD','CHECADOR','ECOMMERCE','PRODUCCION'
  ]));

ALTER TABLE user_companies DROP CONSTRAINT IF EXISTS chk_user_companies_work_group;
ALTER TABLE user_companies ADD CONSTRAINT chk_user_companies_work_group
  CHECK (work_group IS NULL OR work_group = ANY (ARRAY[
    'ADMIN_ALL','VENTAS','ALMACEN','COMPRAS','TESORERIA','PUNTO_VENTA',
    'RECURSOS_HUMANOS','CONTABILIDAD','CHECADOR','ECOMMERCE','PRODUCCION'
  ]));

-- Empresas con lista cerrada que ya trabajan con produccion.
UPDATE companies c
   SET modulos_habilitados = array_append(c.modulos_habilitados, 'produccion'),
       updated_at = NOW()
 WHERE c.modulos_habilitados IS NOT NULL
   AND cardinality(c.modulos_habilitados) > 0
   AND NOT ('produccion' = ANY (c.modulos_habilitados))
   AND (   EXISTS (SELECT 1 FROM recetas r WHERE r.company_id = c.id AND r.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM ordenes_produccion o WHERE o.company_id = c.id AND o.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM centros_costo cc WHERE cc.company_id = c.id AND cc.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM recursos rc WHERE rc.company_id = c.id AND rc.deleted_at IS NULL));

-- Quien llegaba a Produccion por modulos extra.
UPDATE users
   SET extra_modules = array_append(extra_modules, 'produccion')
 WHERE extra_modules IS NOT NULL
   AND 'inventory' = ANY (extra_modules)
   AND 'products'  = ANY (extra_modules)
   AND NOT ('produccion' = ANY (extra_modules));

-- Quien sacaba material por tener `inventory:adjust` otorgado a titulo
-- individual sigue pudiendo: ahora eso es `produccion:consumir`.
INSERT INTO user_capabilities (user_id, capability)
SELECT uc.user_id, 'produccion:consumir'
  FROM user_capabilities uc
 WHERE uc.capability = 'inventory:adjust'
   AND NOT EXISTS (SELECT 1 FROM user_capabilities x
                    WHERE x.user_id = uc.user_id AND x.capability = 'produccion:consumir');
