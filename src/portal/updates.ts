import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Express, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { PrismaClient, User } from "../generated/prisma/client.js";
import { HttpError } from "./auth.js";
import { latestRelease, newer } from "../../scripts/release-source.mjs";
import type { Release } from "../../scripts/release-source.mjs";
import {
  history,
  inside,
  jobDirectory,
  lockPath,
  readJson,
  releaseLock,
  saveJob,
} from "../../scripts/update-state.mjs";
import type { UpdateJob } from "../../scripts/update-state.mjs";

export interface UpdateStatus {
  installed: string;
  latest: Release | null;
  available: boolean;
  managed: boolean;
  busy: boolean;
  checkedAt: string | null;
  checkError: string | null;
  history: UpdateJob[];
}
export interface PortalUpdates {
  status(force?: boolean): Promise<UpdateStatus>;
  apply(releaseId: number, user: Pick<User, "id" | "name">): Promise<UpdateJob>;
}

export class UpdateService implements PortalUpdates {
  private cache: { release: Release | null; at: number } | undefined;
  private checking: Promise<void> | undefined;
  private checkError: string | null = null;
  readonly installed: string;
  readonly managed: boolean;
  constructor(
    readonly home = process.env.NIMBO_HOME ?? process.cwd(),
    private readonly source = latestRelease,
    private readonly now = Date.now,
  ) {
    this.installed =
      process.env.NIMBO_RELEASE_TAG ??
      `v${readJson(resolve("package.json")).version}`;
    this.managed = process.env.NIMBO_MANAGED === "1" && Boolean(process.send);
  }
  async status(force = false): Promise<UpdateStatus> {
    if (
      (force || !this.cache || this.now() - this.cache.at >= 2 * 60000) &&
      !existsSync(lockPath(this.home))
    ) {
      if (!this.checking)
        this.checking = this.source()
          .then((release) => {
            this.cache = { release, at: this.now() };
            this.checkError = null;
          })
          .catch(() => {
            // Também limita as tentativas em caso de indisponibilidade ou limite da API.
            this.cache = {
              release: this.cache?.release ?? null,
              at: this.now(),
            };
            this.checkError =
              "Não foi possível verificar novas versões. Tente novamente mais tarde.";
          })
          .finally(() => {
            this.checking = undefined;
          });
      await this.checking;
    }
    const latest = this.cache?.release ?? null;
    return {
      installed: this.installed,
      latest,
      available: Boolean(latest && newer(latest.tag, this.installed)),
      managed: this.managed,
      busy: existsSync(lockPath(this.home)),
      checkedAt: this.cache ? new Date(this.cache.at).toISOString() : null,
      checkError: this.checkError,
      history: history(this.home).map(
        ({
          id,
          release,
          requestedBy,
          phase,
          message,
          startedAt,
          updatedAt,
          committed,
          events,
        }) => ({
          id,
          release: { id: release.id, tag: release.tag },
          requestedBy,
          phase,
          message,
          startedAt,
          updatedAt,
          committed,
          events,
        }),
      ),
    };
  }
  async apply(
    releaseId: number,
    user: Pick<User, "id" | "name">,
  ): Promise<UpdateJob> {
    if (!this.managed || !process.send)
      throw new HttpError(
        409,
        "Inicie a versão compilada com npm.cmd start para habilitar a instalação pelo painel.",
      );
    const status = await this.status(true);
    if (status.busy)
      throw new HttpError(
        409,
        "Existe uma atualização em andamento ou aguardando recuperação pelo terminal.",
      );
    if (
      status.checkError ||
      !status.available ||
      status.latest?.id !== releaseId
    )
      throw new HttpError(
        409,
        "A versão disponível mudou ou não pôde ser confirmada. Verifique novamente.",
      );
    const id = randomUUID();
    const state = {
      id,
      release: status.latest,
      previousVersion: this.installed,
      previousId:
        readJson(inside(this.home, "work", "updates", "current.json"))?.id ??
        null,
      requestedBy: { id: user.id, name: user.name },
      phase: "QUEUED",
      message: "Atualização solicitada pela administração.",
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      committed: false,
      events: [] as UpdateJob["events"],
    };
    mkdirSync(jobDirectory(this.home, id), { recursive: true, mode: 0o700 });
    try {
      writeFileSync(lockPath(this.home), JSON.stringify({ id }), {
        flag: "wx",
        mode: 0o600,
      });
    } catch {
      throw new HttpError(409, "Já existe uma atualização em andamento.");
    }
    try {
      saveJob(this.home, state);
      await new Promise<void>((done, reject) => {
        const receive = (message: unknown) => {
          if (
            !message ||
            typeof message !== "object" ||
            !("id" in message) ||
            message.id !== id ||
            !("type" in message)
          )
            return;
          if (message.type === "NIMBO_UPDATE_ACCEPTED") {
            cleanup();
            done();
          }
          if (message.type === "NIMBO_UPDATE_REJECTED") {
            cleanup();
            reject(new Error("Serviço ocupado."));
          }
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error("Serviço sem resposta."));
        }, 10000);
        const cleanup = () => {
          clearTimeout(timer);
          process.off("message", receive);
        };
        process.on("message", receive);
        process.send?.({ type: "NIMBO_UPDATE", id }, (error) => {
          if (error) {
            cleanup();
            reject(error);
          }
        });
      });
      return state;
    } catch {
      // A ausência de confirmação não prova que o serviço deixou de executar a tarefa.
      // Mantém a trava quando já há supervisor associado ao registro.
      const latest = readJson(
        inside(this.home, jobDirectory(this.home, id), "status.json"),
      );
      if (!latest?.supervisorPid) {
        state.phase = "FAILED";
        state.message = "O serviço não aceitou a solicitação.";
        saveJob(this.home, state);
        releaseLock(this.home, id);
      }
      throw new HttpError(
        503,
        "O serviço não confirmou a solicitação. Consulte o estado da atualização antes de tentar novamente.",
      );
    }
  }
}

export function registerUpdateRoutes(
  app: Express,
  database: PrismaClient,
  service: PortalUpdates = new UpdateService(),
) {
  function admin(response: Response): User {
    const user = response.locals.user as User | undefined;
    if (!user) throw new HttpError(401, "Entre na sua conta para continuar.");
    if (user.role !== "ADMIN")
      throw new HttpError(
        403,
        "Esta ação está disponível para a administração global do Nimbo.",
      );
    return user;
  }
  app.get("/api/updates", async (_request, response) => {
    admin(response);
    response.json(await service.status());
  });
  const limit = rateLimit({
    windowMs: 60000,
    limit: 6,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Aguarde um minuto antes de verificar novamente." },
  });
  app.use(
    ["/api/updates/check", "/api/updates/apply"],
    (_request, response, next) => {
      admin(response);
      next();
    },
    limit,
  );
  app.post("/api/updates/check", async (_request, response) =>
    response.json(await service.status(true)),
  );
  app.post("/api/updates/apply", async (request, response) => {
    const user = admin(response);
    if (
      request.body?.confirm !== true ||
      !Number.isSafeInteger(request.body?.releaseId) ||
      request.body.releaseId <= 0
    )
      throw new HttpError(
        400,
        "Selecione uma versão publicada e confirme a manutenção.",
      );
    const job = await service.apply(request.body.releaseId, user);
    await database.auditEvent.create({
      data: {
        userId: user.id,
        action: "UPDATE_REQUESTED",
        detail: `Atualização ${job.release.tag} solicitada (${job.id}).`,
      },
    });
    response.status(202).json({ job });
  });
}
