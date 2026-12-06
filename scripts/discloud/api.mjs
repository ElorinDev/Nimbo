import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { retimeZip } from "./zip.mjs";

const base = "https://api.discloud.app/v2";
export class DeployRejected extends Error {}
export class DeployUncertain extends Error {}

export class DiscloudApi {
  constructor(appId, token, fetcher = fetch) {
    if (
      !/^[a-zA-Z0-9_-]{1,100}$/.test(appId ?? "") ||
      appId.toLowerCase() === "all"
    )
      throw new Error(
        "Configure DISCLOUD_APP_ID com o ID de uma única aplicação.",
      );
    if (!token?.trim())
      throw new Error("Configure DISCLOUD_API_TOKEN no painel da Discloud.");
    this.id = appId;
    this.token = token.trim();
    this.fetcher = fetcher;
  }
  assertInstallAllowed() {
    if (
      existsSync(
        resolve(
          process.env.NIMBO_DATA_DIR || "/home/discloud/nimbo",
          "work/updates/discloud-install-suspended.json",
        ),
      )
    )
      throw new DeployRejected(
        "A instalação está suspensa até a validação da preservação dos dados.",
      );
  }
  async deploy(bytes, fileName = "nimbo-discloud.zip") {
    this.assertInstallAllowed();
    const body = new FormData();
    body.append(
      "file",
      new Blob([retimeZip(bytes)], { type: "application/zip" }),
      fileName,
    );
    // Commit atualiza os arquivos do contêiner. Não solicita reconstrução da imagem.
    let response;
    try {
      response = await this.fetcher(
        `${base}/app/${encodeURIComponent(this.id)}/commit`,
        {
          method: "PUT",
          headers: { "api-token": this.token },
          body,
          redirect: "error",
          signal: AbortSignal.timeout(15 * 60000),
        },
      );
    } catch {
      throw new DeployUncertain(
        "A Discloud não confirmou o envio. Não repita sem conferir o estado da aplicação.",
      );
    }
    if ([401, 403, 404, 413, 429].includes(response.status))
      throw new DeployRejected(
        `A Discloud recusou o envio (HTTP ${response.status}). Confira ID, token, permissões e plano.`,
      );
    await this.confirm(
      response,
      "A cópia dos arquivos não foi confirmada. O backup foi preservado.",
    );
    // A confirmação da cópia não prova que o novo processo já iniciou.
    // O reinício preserva o volume e ativa o supervisor da versão copiada.
    try {
      const restarted = await this.fetcher(
        `${base}/app/${encodeURIComponent(this.id)}/restart`,
        {
          method: "PUT",
          headers: { "api-token": this.token },
          redirect: "error",
          signal: AbortSignal.timeout(120000),
        },
      );
      await this.confirm(
        restarted,
        "Os arquivos foram enviados, mas o reinício não foi confirmado.",
      );
    } catch (error) {
      if (error instanceof DeployUncertain) throw error;
      throw new DeployUncertain(
        "Os arquivos foram enviados. Aguarde a reconexão e confira o estado antes de repetir.",
      );
    }
    return true;
  }
  async confirm(response, message) {
    let result;
    try {
      result = await response.json();
    } catch {
      throw new DeployUncertain(message);
    }
    if (!response.ok || result.status !== "ok")
      throw new DeployUncertain(message);
  }
}
