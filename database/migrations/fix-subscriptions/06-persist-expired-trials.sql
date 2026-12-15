-- Ejecutar después de 05. La vista sigue aplicando Gratis desde el
-- instante de vencimiento, aunque la tarea que guarda el cambio corra después.

CREATE OR REPLACE FUNCTION expire_trial_subscriptions()
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  free_plan_id subscription_plans.id%TYPE;
  updated_count integer;
BEGIN
  SELECT id INTO free_plan_id
  FROM subscription_plans
  WHERE slug = 'free' AND is_active = TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Falta un plan Gratis activo (slug free)';
  END IF;

  UPDATE org_subscriptions AS subscription
  SET plan_id = free_plan_id,
      status = 'ACTIVE',
      current_period_start = NULL,
      current_period_end = NULL,
      cancel_at_period_end = FALSE,
      updated_at = CURRENT_TIMESTAMP
  FROM subscription_plans AS trial
  WHERE trial.id = subscription.plan_id
    AND trial.slug = 'trial'
    AND subscription.status = 'TRIAL'
    AND COALESCE(subscription.trial_end_date, subscription.created_at + INTERVAL '30 days')
        <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');

  GET DIAGNOSTICS updated_count = ROW_COUNT;
  RETURN updated_count;
END;
$$;

-- Regulariza las pruebas vencidas existentes y conserva las fechas históricas.
SELECT expire_trial_subscriptions();
