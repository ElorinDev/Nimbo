-- Permissão específica: o Suporte não recebe acesso à gestão financeira.
INSERT INTO "admin_permissions" ("code") VALUES ('PREMIUM_RECOVER');
INSERT INTO "admin_role_permissions" ("role_id", "permission_code")
 SELECT "id", 'PREMIUM_RECOVER' FROM "admin_roles"
 WHERE "code" IN ('ADMINISTRADOR', 'GERENCIA', 'SUPORTE');
