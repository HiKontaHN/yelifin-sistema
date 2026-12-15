INSERT INTO system_features (feature_key, feature_name, category)
VALUES
  ('inventory.incoming', 'En camino', 'INVENTORY'),
  ('sales.partial_payments', 'Pagos parciales en ventas', 'SALES'),
  ('finances.receivables_payables', 'Cobros y pagos', 'FINANCES')
ON CONFLICT (feature_key) DO UPDATE SET feature_name = EXCLUDED.feature_name;

-- Inicializa las opciones nuevas sin sobrescribir lo que se guarde desde Admin.
INSERT INTO plan_features (plan_id, feature_id, is_enabled)
SELECT p.id, f.id, TRUE
FROM subscription_plans p
JOIN system_features f ON f.feature_key IN ('inventory.incoming', 'sales.partial_payments')
WHERE p.slug IN ('pro', 'admin', 'original')
   OR (
     f.feature_key = 'sales.partial_payments'
     AND EXISTS (
       SELECT 1
       FROM plan_features pf
       JOIN system_features previous ON previous.id = pf.feature_id
       WHERE pf.plan_id = p.id AND pf.is_enabled
         AND previous.feature_key = 'finances.receivables_payables'
     )
   )
ON CONFLICT (plan_id, feature_id) DO NOTHING;
