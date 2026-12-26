require("dotenv").config();

const { Client, Collection, GatewayIntentBits, Events } = require("discord.js");
const db = require("./Utils/db");
const leagueCommands = require("./Commands/league").commands;
const playerCommand = require("./Commands/player");
const leagueService = require("./Services/leagueService");

const token = process.env.TOKEN || process.env.DISCORD_TOKEN;
if (!token) {
    console.error("Set TOKEN in .env or Railway Variables.");
    process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.commands = new Collection();
for (const command of [...leagueCommands, playerCommand]) client.commands.set(command.data.name, command);

client.on(Events.InteractionCreate, async interaction => {
    if (interaction.isAutocomplete()) {
        const command = client.commands.get(interaction.commandName);
        if (command?.autocomplete) await command.autocomplete(interaction).catch(error => {
            console.error(`/${interaction.commandName} autocomplete failed:`, error);
            interaction.respond([]).catch(() => null);
        });
        return;
    }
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
    console.log(`League bot ready as ${ready.user.tag}; ${client.commands.size} command categories loaded.`);
    const syncAndPublish = async () => {
        for (const guildId of client.guilds.cache.keys()) {
            try {
                const result = await leagueService.syncFixtures(guildId);
                if (result.updated > 0) {
                    const published = await leagueService.publishTable(client, guildId);
                    console.log(`League ${guildId}: confirmed ${result.updated} fixture(s); table posted=${published.posted}.`);
                }
            } catch (error) {
                console.error(`Scheduled league sync failed in ${guildId}:`, error.message);
            }
        }
    };
    setTimeout(syncAndPublish, 30_000).unref?.();
    setInterval(syncAndPublish, 5 * 60_000).unref?.();
});

client.login(token);
