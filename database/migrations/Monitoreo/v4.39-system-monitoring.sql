-- Telemetría operativa de HiKonta. No guarda cuerpos HTTP, parámetros SQL,
-- credenciales ni datos comerciales. Los snapshots se consolidan por minuto
-- e instancia y el backend elimina filas con más de 25 horas.

CREATE TABLE IF NOT EXISTS system_monitoring_snapshots (
  instance_id TEXT NOT NULL,
  minute TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (instance_id, minute),
  CONSTRAINT system_monitoring_snapshot_payload_object
    CHECK (jsonb_typeof(payload) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_system_monitoring_snapshots_minute
  ON system_monitoring_snapshots (minute DESC);

CREATE TABLE IF NOT EXISTS system_monitoring_presence (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  org_id BIGINT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  display_name VARCHAR(200) NOT NULL,
  screen VARCHAR(120) NOT NULL DEFAULT '',
  seen_at TIMESTAMPTZ NOT NULL,
  active_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT system_monitoring_presence_active_before_seen
    CHECK (active_at <= seen_at)
);

CREATE INDEX IF NOT EXISTS idx_system_monitoring_presence_seen
  ON system_monitoring_presence (seen_at DESC);

COMMENT ON TABLE system_monitoring_snapshots IS
  'Snapshots operativos de HTTP, recursos y SQL lento; retención aproximada de 25 horas.';
COMMENT ON TABLE system_monitoring_presence IS
  'Último pulso de presencia por usuario para el panel administrativo.';
