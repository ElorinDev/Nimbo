import { createHash } from "node:crypto";
import { findCommand, type CommandPlan } from "../command-catalog.js";
import { HttpError } from "../portal/auth.js";
import type { PrismaClient } from "../generated/prisma/client.js";

const select = {
  id: true,
  name: true,
  code: true,
  features: { select: { featureCode: true }, orderBy: { featureCode: "asc" } },
  blockedCommands: { select: { command: true }, orderBy: { command: "asc" } },
} as const;
function view(row: {
  id: string;
  name: string;
  code: string;
  features: { featureCode: string }[];
  blockedCommands: { command: string }[];
}): CommandPlan {
  const { id, name, code } = row;
  const features = row.features.map((f) => f.featureCode);
  const blocked = row.blockedCommands.map((b) => b.command);
  const revision = createHash("sha256")
    .update(JSON.stringify([id, name, features, blocked]))
    .digest("hex");
  return { id, name, code, features, blocked, revision };
}
export async function listCommandPlans(db: PrismaClient) {
  const order = ["FREE", "PLUS", "PRO"];
  const rank = (code: string) =>
    order.includes(code) ? order.indexOf(code) : order.length;
  return (await db.plan.findMany({ select, orderBy: { name: "asc" } }))
    .map(view)
    .sort((a, b) => rank(a.code) - rank(b.code));
}
export async function saveCommands(
  db: PrismaClient,
  userId: string,
  planId: string,
  body: unknown,
) {
  if (
    !body ||
    typeof body !== "object" ||
    !("blocked" in body) ||
    !("revision" in body)
  )
    throw new HttpError(400, "Informe os comandos e a revisão do plano.");
  const { blocked, revision } = body;
  if (
    !Array.isArray(blocked) ||
    blocked.some((k) => typeof k !== "string" || !findCommand(k)) ||
    new Set(blocked).size !== blocked.length
  )
    throw new HttpError(400, "Lista de comandos inválida.");
  return db.$transaction(
    async (tx) => {
      const row = await tx.plan.findUnique({ where: { id: planId }, select });
      if (!row) throw new HttpError(404, "Plano não encontrado.");
      const current = view(row);
      if (current.revision !== revision)
        throw new HttpError(
          409,
          "O plano mudou. Reabra Comandos antes de salvar.",
        );
      const remove = current.blocked.filter((k) => !blocked.includes(k));
      const add = blocked.filter((k) => !current.blocked.includes(k));
      if (remove.length)
        await tx.planCommandBlock.deleteMany({
          where: { planId, command: { in: remove } },
        });
      if (add.length)
        await tx.planCommandBlock.createMany({
          data: add.map((command) => ({ planId, command })),
        });
      if (add.length || remove.length)
        await tx.auditEvent.create({
          data: {
            userId,
            action: "PLAN_COMMANDS_UPDATED",
            detail: [
              current.name,
              remove.length ? "Liberados " + remove.join(", ") : "",
              add.length ? "Bloqueados " + add.join(", ") : "",
            ]
              .filter(Boolean)
              .join(" • "),
          },
        });
      return view(
        await tx.plan.findUniqueOrThrow({ where: { id: planId }, select }),
      );
    },
    { isolationLevel: "Serializable" },
  );
}
