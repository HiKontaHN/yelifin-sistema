-- Asegura que el reporte también aparezca en Opciones del plan en instalaciones
-- donde aún no se había cargado el catálogo completo de reportes.
INSERT INTO system_features (feature_key, feature_name, category)
VALUES ('reports.events', 'Reporte de eventos', 'REPORTS')
ON CONFLICT (feature_key) DO NOTHING;
