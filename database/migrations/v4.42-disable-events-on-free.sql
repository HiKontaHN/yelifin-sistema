-- Corrige el plan Gratis sin modificar el acceso de otros planes.
UPDATE plan_features pf
SET is_enabled = FALSE
FROM subscription_plans p, system_features f
WHERE pf.plan_id = p.id
  AND pf.feature_id = f.id
  AND p.slug = 'free'
  AND f.feature_key IN ('events.manage', 'events.inventory', 'reports.events')
  AND pf.is_enabled = TRUE;
