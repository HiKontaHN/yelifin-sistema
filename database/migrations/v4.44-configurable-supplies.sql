INSERT INTO system_features (feature_key, feature_name, category)
VALUES ('inventory.supplies', 'Suministros', 'INVENTORY')
ON CONFLICT (feature_key) DO NOTHING;

-- Los planes existentes conservan el acceso previo. Un ajuste guardado
-- desde Admin tiene prioridad si la migración se vuelve a ejecutar.
INSERT INTO plan_features (plan_id, feature_id, is_enabled)
SELECT p.id, f.id, (p.max_supplies IS NULL OR p.max_supplies > 0)
FROM subscription_plans p
CROSS JOIN system_features f
WHERE f.feature_key = 'inventory.supplies'
ON CONFLICT (plan_id, feature_id) DO NOTHING;
