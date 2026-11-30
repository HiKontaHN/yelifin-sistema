-- Las cuentas existentes y las creadas fuera del registro pueden quedar sin fecha.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS date_of_birth DATE;
