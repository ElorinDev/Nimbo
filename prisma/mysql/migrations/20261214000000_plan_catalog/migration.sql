-- Preserva todos os IDs e campos anteriores, inclusive nas assinaturas em curso.
ALTER TABLE plan_features ADD COLUMN max_quantity INTEGER NULL CHECK (max_quantity BETWEEN 1 AND 5000);
ALTER TABLE plan_prices ADD COLUMN is_current BOOLEAN NULL;
CREATE UNIQUE INDEX plan_prices_plan_id_every_months_is_current_key
ON plan_prices (plan_id, every_months, is_current);

START TRANSACTION;
UPDATE plan_features SET max_quantity = 1000 WHERE feature_code = 'ACTIVITY_EXPORT';
-- A antiga oferta Premium sai da vitrine. Nos planos personalizados, manter
-- somente a última versão que já era vendida, sem reabrir períodos antigos.
UPDATE plan_prices p
LEFT JOIN plan_prices newer ON newer.plan_id = p.plan_id AND
 (newer.created_at > p.created_at OR (newer.created_at = p.created_at AND newer.id > p.id))
SET p.is_current = true
WHERE newer.id IS NULL AND p.plan_id NOT IN ('nimbo-free', 'nimbo-premium');

INSERT INTO features (code, name, description) VALUES
('ACTIVITY_CSV', 'Exportação em CSV', 'Baixar eventos do servidor em uma planilha CSV.');

INSERT INTO plans (id, code, name, description) VALUES
('nimbo-plus', 'PLUS', 'Plus', 'Exporte o histórico da comunidade em JSON.'),
('nimbo-pro', 'PRO', 'Pro', 'Analise mais eventos do servidor em JSON ou em planilhas CSV.');

INSERT INTO plan_features (plan_id, feature_code, max_quantity) VALUES
('nimbo-plus', 'CUSTOM_PREFIX', NULL),
('nimbo-plus', 'ACTIVITY_EXPORT', 1000),
('nimbo-pro', 'CUSTOM_PREFIX', NULL),
('nimbo-pro', 'ACTIVITY_EXPORT', 5000),
('nimbo-pro', 'ACTIVITY_CSV', 5000);

INSERT INTO plan_prices (id, plan_id, amount_cents, every_months, is_current) VALUES
('nimbo-plus-1', 'nimbo-plus', 990, 1, true),
('nimbo-plus-3', 'nimbo-plus', 2790, 3, true),
('nimbo-plus-6', 'nimbo-plus', 5290, 6, true),
('nimbo-plus-12', 'nimbo-plus', 9900, 12, true),
('nimbo-pro-1', 'nimbo-pro', 1990, 1, true),
('nimbo-pro-3', 'nimbo-pro', 5590, 3, true),
('nimbo-pro-6', 'nimbo-pro', 10590, 6, true),
('nimbo-pro-12', 'nimbo-pro', 19900, 12, true);

COMMIT;
