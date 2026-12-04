CREATE TABLE "support_categories" ("code" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL);
CREATE TABLE "support_statuses" ("code" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL);
INSERT INTO "support_categories" VALUES ('TECHNICAL', 'Problema técnico'), ('BILLING', 'Pagamento e assinatura'), ('QUESTION', 'Dúvida'), ('OTHER', 'Outro assunto');
INSERT INTO "support_statuses" VALUES ('OPEN', 'Aberto'), ('IN_PROGRESS', 'Em atendimento'), ('WAITING_CUSTOMER', 'Aguardando cliente'), ('RESOLVED', 'Resolvido');
CREATE TABLE "support_tickets" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "client_id" TEXT NOT NULL,
  "guild_id" TEXT,
  "assignee_id" TEXT,
  "category_code" TEXT NOT NULL,
  "status_code" TEXT NOT NULL DEFAULT 'OPEN',
  "subject" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolved_at" DATETIME,
  FOREIGN KEY ("client_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("guild_id") REFERENCES "guilds"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("category_code") REFERENCES "support_categories"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("status_code") REFERENCES "support_statuses"("code") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE TABLE "support_messages" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "ticket_id" INTEGER NOT NULL,
  "author_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'PUBLIC',
  "body" TEXT NOT NULL,
  "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "support_tickets_client_id_updated_at_idx" ON "support_tickets"("client_id", "updated_at");
CREATE INDEX "support_tickets_assignee_id_status_code_idx" ON "support_tickets"("assignee_id", "status_code");
CREATE INDEX "support_tickets_guild_id_idx" ON "support_tickets"("guild_id");
CREATE INDEX "support_tickets_category_code_idx" ON "support_tickets"("category_code");
CREATE INDEX "support_tickets_status_code_updated_at_idx" ON "support_tickets"("status_code", "updated_at");
CREATE INDEX "support_messages_ticket_id_id_idx" ON "support_messages"("ticket_id", "id");
CREATE INDEX "support_messages_author_id_idx" ON "support_messages"("author_id");
INSERT INTO "admin_permissions" VALUES ('SUPPORT_VIEW'), ('SUPPORT_REPLY'), ('SUPPORT_ASSIGN');
INSERT INTO "admin_role_permissions"
 SELECT "id", 'SUPPORT_VIEW' FROM "admin_roles" WHERE "code" IN ('ADMINISTRADOR', 'GERENCIA', 'SUPORTE');
INSERT INTO "admin_role_permissions"
 SELECT "id", 'SUPPORT_REPLY' FROM "admin_roles" WHERE "code" IN ('ADMINISTRADOR', 'GERENCIA', 'SUPORTE');
INSERT INTO "admin_role_permissions"
 SELECT "id", 'SUPPORT_ASSIGN' FROM "admin_roles" WHERE "code" IN ('ADMINISTRADOR', 'GERENCIA');
