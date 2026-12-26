require("dotenv").config();

const { Client, Collection, GatewayIntentBits, Events } = require("discord.js");
const db = require("./Utils/db");
const leagueCommand = require("./Commands/league");

const token = process.env.TOKEN || process.env.DISCORD_TOKEN;
if (!token) {
    console.error("Set TOKEN in .env or Railway Variables.");
    process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.commands = new Collection();
client.commands.set(leagueCommand.data.name, leagueCommand);

client.on(Events.InteractionCreate, async interaction => {
    if (!interaction.isChatInputCommand()) return;
    const command = client.commands.get(interaction.commandName);
    if (!command) return;
    try {
        await command.execute(interaction);
    } catch (error) {
        console.error(`/${interaction.commandName} failed:`, error);
        const payload = { content: "That league action failed. Try again shortly.", ephemeral: true };
        if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => null);
        else await interaction.reply(payload).catch(() => null);
    }
});

client.once(Events.ClientReady, async ready => {
    await db.init();
    console.log(`League bot ready as ${ready.user.tag}; ${client.commands.size} command loaded.`);
});

client.login(token);
