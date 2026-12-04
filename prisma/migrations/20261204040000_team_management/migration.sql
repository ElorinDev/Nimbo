-- Dados de ciclo de vida do convite, separados da solicitação e da conta.
-- Convites anteriores mantêm issued_at nulo, pois sua emissão não era registrada.
ALTER TABLE "admin_invites" ADD COLUMN "issued_at" DATETIME;
ALTER TABLE "admin_invites" ADD COLUMN "used_at" DATETIME;
ALTER TABLE "admin_invites" ADD COLUMN "revoked_at" DATETIME;
