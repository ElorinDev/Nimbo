ALTER TABLE "users" ADD COLUMN "removed_at" DATETIME;
ALTER TABLE "discord_accounts" ADD COLUMN "username" TEXT;

CREATE TABLE "client_profiles" (
    "user_id" TEXT NOT NULL PRIMARY KEY,
    "company" TEXT,
    "phone" TEXT,
    "notes" TEXT,
    CONSTRAINT "client_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "guild_profiles" (
    "guild_id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "icon_url" TEXT,
    "members" INTEGER,
    "owner_discord_id" TEXT,
    "observed_at" DATETIME NOT NULL,
    CONSTRAINT "guild_profiles_guild_id_fkey" FOREIGN KEY ("guild_id") REFERENCES "guilds" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "guild_profiles_owner_discord_id_idx" ON "guild_profiles"("owner_discord_id");
