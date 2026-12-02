import { InteractionContextType, SlashCommandBuilder } from "discord.js";

export const helpCommand = new SlashCommandBuilder()
  .setName("ajuda")
  .setDescription("Abre os menus de clientes e administração do Nimbo.")
  .setContexts(InteractionContextType.Guild);
