-- Mantém a migração anterior intacta para instalações que já a aplicaram.
INSERT INTO "admin_roles" ("id", "code", "name", "description") VALUES
 ('administrador', 'ADMINISTRADOR', 'Administrador', 'Controle completo do Nimbo, da equipe, dos cargos e das atualizações.');
INSERT INTO "admin_role_permissions" SELECT 'administrador', "code" FROM "admin_permissions";

-- A antiga Gerência tinha controle completo. Preserve o acesso dessas contas e convites.
UPDATE "users" SET "admin_role_id" = 'administrador'
 WHERE "role" = 'ADMIN' AND "admin_role_id" IN (SELECT "id" FROM "admin_roles" WHERE "code" = 'GERENCIA');
UPDATE "admin_invites" SET "admin_role_id" = 'administrador'
 WHERE "admin_role_id" IN (SELECT "id" FROM "admin_roles" WHERE "code" = 'GERENCIA');

UPDATE "admin_roles" SET "description" = 'Gestão operacional de clientes, servidores, planos e atividades; consulta da equipe e de atualizações.' WHERE "code" = 'GERENCIA';
DELETE FROM "admin_role_permissions" WHERE "role_id" IN (SELECT "id" FROM "admin_roles" WHERE "code" = 'GERENCIA');
INSERT INTO "admin_role_permissions"
 SELECT 'gerencia', "code" FROM "admin_permissions"
 WHERE "code" NOT IN ('TEAM_MANAGE', 'ROLES_MANAGE', 'UPDATES_APPLY');
-- Gestão de acessos e instalação de versões ficam reservadas ao Administrador.
DELETE FROM "admin_role_permissions"
 WHERE "role_id" <> 'administrador' AND "permission_code" IN ('TEAM_MANAGE', 'ROLES_MANAGE', 'UPDATES_APPLY');
