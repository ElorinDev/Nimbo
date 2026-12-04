import { InteractionContextType, SlashCommandBuilder } from "discord.js";

export const helpCommand = new SlashCommandBuilder()
  .setName("ajuda")
  .setDescription("Conheça as funções, o plano e a ajuda deste servidor.")
  .setContexts(InteractionContextType.Guild);
