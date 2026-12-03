-- CreateTable
CREATE TABLE "features" (
    "code" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "plans" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "plan_features" (
    "plan_id" TEXT NOT NULL,
    "feature_code" TEXT NOT NULL,

    PRIMARY KEY ("plan_id", "feature_code"),
    CONSTRAINT "plan_features_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "plan_features_feature_code_fkey" FOREIGN KEY ("feature_code") REFERENCES "features" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "plan_prices" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "plan_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "every_months" INTEGER NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "plan_prices_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "guild_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "price_id" TEXT NOT NULL,
    "provider_id" TEXT,
    "checkout_url" TEXT,
    "status" TEXT NOT NULL DEFAULT 'CREATING',
    "provider_updated_at" DATETIME,
    "last_synced_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "subscriptions_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "guilds" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "subscriptions_price_id_fkey" FOREIGN KEY ("price_id") REFERENCES "plan_prices" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "subscription_leases" (
    "guild_id" TEXT NOT NULL PRIMARY KEY,
    "subscription_id" TEXT,
    CONSTRAINT "subscription_leases_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "guilds" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "subscription_leases_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "billing_invoices" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscription_id" TEXT NOT NULL,
    "payment_id" TEXT,
    "status" TEXT NOT NULL,
    "due_at" DATETIME NOT NULL,
    "provider_updated_at" DATETIME NOT NULL,
    CONSTRAINT "billing_invoices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "subscriptions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "billing_webhooks" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "topic" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "processed_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");

-- CreateIndex
CREATE INDEX "plan_features_feature_code_idx" ON "plan_features"("feature_code");

-- CreateIndex
CREATE INDEX "plan_prices_plan_id_created_at_idx" ON "plan_prices"("plan_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_provider_id_key" ON "subscriptions"("provider_id");

-- CreateIndex
CREATE INDEX "subscriptions_guild_id_created_at_idx" ON "subscriptions"("guild_id", "created_at");

-- CreateIndex
CREATE INDEX "subscriptions_user_id_idx" ON "subscriptions"("user_id");

-- CreateIndex
CREATE INDEX "subscriptions_price_id_idx" ON "subscriptions"("price_id");

-- CreateIndex
CREATE INDEX "subscriptions_last_synced_at_idx" ON "subscriptions"("last_synced_at");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_leases_subscription_id_key" ON "subscription_leases"("subscription_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_invoices_payment_id_key" ON "billing_invoices"("payment_id");

-- CreateIndex
CREATE INDEX "billing_invoices_subscription_id_due_at_idx" ON "billing_invoices"("subscription_id", "due_at");

-- Catálogo inicial. Valores monetários inteiros em centavos, sempre BRL.
INSERT INTO features (code, name, description) VALUES
('CUSTOM_PREFIX', 'Prefixo personalizado', 'Abrir o comando ajuda com um prefixo configurável por servidor.'),
('ACTIVITY_EXPORT', 'Exportação de histórico', 'Baixar até 1.000 eventos do servidor em um arquivo JSON.');
INSERT INTO plans (id, code, name, description) VALUES
('nimbo-free', 'FREE', 'Free', 'O essencial para conectar e configurar sua comunidade.'),
('nimbo-premium', 'PREMIUM', 'Premium', 'Todos os recursos atuais e exportação do histórico por servidor.');
INSERT INTO plan_features (plan_id, feature_code) VALUES
('nimbo-free', 'CUSTOM_PREFIX'),
('nimbo-premium', 'CUSTOM_PREFIX'),
('nimbo-premium', 'ACTIVITY_EXPORT');
INSERT INTO plan_prices (id, plan_id, amount_cents, every_months) VALUES
('nimbo-premium-test-price', 'nimbo-premium', 1, 1);
