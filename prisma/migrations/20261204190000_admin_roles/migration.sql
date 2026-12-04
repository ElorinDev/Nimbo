CREATE TABLE "admin_roles" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "admin_roles_code_key" ON "admin_roles"("code");
CREATE UNIQUE INDEX "admin_roles_name_key" ON "admin_roles"("name");
CREATE TABLE "admin_permissions" ("code" TEXT NOT NULL PRIMARY KEY);
CREATE TABLE "admin_role_permissions" (
  "role_id" TEXT NOT NULL,
  "permission_code" TEXT NOT NULL,
  PRIMARY KEY ("role_id", "permission_code"),
  FOREIGN KEY ("role_id") REFERENCES "admin_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("permission_code") REFERENCES "admin_permissions"("code") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "admin_role_permissions_permission_code_idx" ON "admin_role_permissions"("permission_code");
INSERT INTO "admin_roles" ("id", "code", "name", "description") VALUES
 ('gerencia', 'GERENCIA', 'Gerência', 'Controle completo do Nimbo, da equipe e das permissões.'),
 ('suporte', 'SUPORTE', 'Suporte', 'Consulta de clientes e servidores, edição de contatos e anotações.'),
 ('financeiro', 'FINANCEIRO', 'Financeiro', 'Gestão de planos, assinaturas e cobranças.'),
 ('auditor', 'AUDITOR', 'Auditor', 'Consulta das atividades do portal.');
INSERT INTO "admin_permissions" ("code") VALUES
 ('SERVERS_VIEW'), ('CLIENTS_VIEW'), ('CLIENTS_CREATE'), ('CLIENTS_EDIT'), ('CLIENTS_ACCESS'),
 ('BILLING_VIEW'), ('PLANS_CREATE'), ('PLANS_EDIT'), ('SUBSCRIPTIONS_SYNC'), ('SUBSCRIPTIONS_CANCEL'),
 ('ACTIVITY_VIEW'), ('ACTIVITY_EXPORT'), ('UPDATES_VIEW'), ('UPDATES_APPLY'), ('TEAM_VIEW'), ('TEAM_MANAGE'), ('ROLES_MANAGE');
INSERT INTO "admin_role_permissions" SELECT 'gerencia', "code" FROM "admin_permissions";
INSERT INTO "admin_role_permissions" VALUES
 ('suporte', 'SERVERS_VIEW'), ('suporte', 'CLIENTS_VIEW'), ('suporte', 'CLIENTS_EDIT'),
 ('financeiro', 'SERVERS_VIEW'), ('financeiro', 'BILLING_VIEW'), ('financeiro', 'PLANS_CREATE'), ('financeiro', 'PLANS_EDIT'), ('financeiro', 'SUBSCRIPTIONS_SYNC'), ('financeiro', 'SUBSCRIPTIONS_CANCEL'),
 ('auditor', 'ACTIVITY_VIEW');
ALTER TABLE "users" ADD COLUMN "admin_role_id" TEXT REFERENCES "admin_roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "admin_invites" ADD COLUMN "admin_role_id" TEXT REFERENCES "admin_roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "users_admin_role_id_idx" ON "users"("admin_role_id");
CREATE INDEX "admin_invites_admin_role_id_idx" ON "admin_invites"("admin_role_id");
-- Preserve as autorizações já concedidas pela versão anterior.
UPDATE "users" SET "admin_role_id" = 'gerencia' WHERE "role" = 'ADMIN';
UPDATE "admin_invites" SET "admin_role_id" = 'gerencia';
