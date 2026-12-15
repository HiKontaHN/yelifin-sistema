-- Cambio inicial de catálogo. Los administradores pueden ajustar el acceso
-- desde Opciones del plan una vez aplicada esta migración.
UPDATE plan_features pf
SET is_enabled = FALSE
FROM subscription_plans p, system_features f
WHERE pf.plan_id = p.id
  AND pf.feature_id = f.id
  AND p.slug <> 'pro'
  AND f.feature_key = 'products.variants'
  AND pf.is_enabled = TRUE;

INSERT INTO plan_features (plan_id, feature_id, is_enabled)
SELECT p.id, f.id, TRUE
FROM subscription_plans p
CROSS JOIN system_features f
WHERE p.slug = 'pro' AND f.feature_key = 'products.variants'
ON CONFLICT (plan_id, feature_id) DO UPDATE SET is_enabled = TRUE;
