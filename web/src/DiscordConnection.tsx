import { ArrowRight, MessageCircle, Plus, Server } from "lucide-react";
import type { Overview } from "../../src/portal/contracts";
import { apiBase } from "./api";

export function DiscordConnection({
  data,
  account = false,
}: {
  data: Overview;
  account?: boolean;
}) {
  if (data.user.role !== "CLIENT") return null;
  return (
    <section className="panel discord-connection">
      <div className="section-heading">
        <div>
          <h2>
            {data.discordLinked ? "Sua conexão Discord" : "Conecte seu Discord"}
          </h2>
          <p>
            {data.discordLinked
              ? "O painel acompanha os servidores que você pode gerenciar no Discord."
              : "Vincule sua conta para encontrar seus servidores e adicionar o Nimbo automaticamente ao painel."}
          </p>
        </div>
        <MessageCircle size={24} />
      </div>
      {!data.discordLinked ? (
        <>
          <a
            className={`button discord-button ${data.discordReady ? "" : "disabled"}`}
            aria-disabled={!data.discordReady}
            href={
              data.discordReady
                ? `${apiBase}/auth/discord/start?intent=link`
                : undefined
            }
          >
            Vincular Discord
            <ArrowRight size={17} />
          </a>
          {!data.discordReady && (
            <p className="billing-note">
              O acesso pelo Discord está sendo preparado pela administração.
            </p>
          )}
        </>
      ) : account ? (
        <p>
          Conta vinculada. As permissões são conferidas no Discord antes de
          alterar um servidor. Você pode gerenciar suas autorizações nas
          configurações do Discord.
        </p>
      ) : data.availableGuilds.length ? (
        <>
          <h3>Adicionar Nimbo a um servidor</h3>
          <div className="available-guilds">
            {data.availableGuilds.map((guild) => (
              <article key={guild.id}>
                {guild.iconUrl ? (
                  <img className="guild-avatar" src={guild.iconUrl} alt="" />
                ) : (
                  <span className="guild-avatar fallback">
                    <Server size={20} />
                  </span>
                )}
                <strong>{guild.name}</strong>
                <a
                  className="button small primary"
                  href={`${apiBase}/auth/discord/start?intent=install&guildId=${guild.id}`}
                >
                  <Plus size={15} />
                  Adicionar Nimbo
                </a>
              </article>
            ))}
          </div>
          <p className="billing-note">
            Após autorizar a instalação no Discord, o servidor aparecerá aqui
            com o plano Free. A confirmação pode levar alguns instantes.
          </p>
        </>
      ) : (
        <p className="billing-note">
          Seus servidores com o Nimbo aparecem na lista abaixo. Para adicionar
          outra comunidade, sua conta precisa ter a permissão Gerenciar servidor
          no Discord.
        </p>
      )}
    </section>
  );
}
