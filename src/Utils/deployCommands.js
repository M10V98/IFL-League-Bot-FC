require("dotenv").config();
const { REST, Routes } = require("discord.js");
const commands = require("../Commands/league").commands;
const playerCommand = require("../Commands/player");

async function main() {
    const token = process.env.TOKEN || process.env.DISCORD_TOKEN;
    const clientId = process.env.CLIENT_ID;
    if (!token || !clientId) throw new Error("Set TOKEN and CLIENT_ID before deploying slash commands.");
    const rest = new REST({ version: "10" }).setToken(token);
    const body = [...commands, playerCommand].map(command => command.data.toJSON());
    if (process.env.GUILD_ID) {
        const result = await rest.put(Routes.applicationGuildCommands(clientId, process.env.GUILD_ID), { body });
        console.log(`Deployed ${result.length} test-guild command(s).`);
    } else {
        const result = await rest.put(Routes.applicationCommands(clientId), { body });
        console.log(`Deployed ${result.length} global command(s). Global changes may take time to appear.`);
    }
}

main().catch(error => {
    console.error("Could not deploy slash commands:", error.message);
    process.exitCode = 1;
});
