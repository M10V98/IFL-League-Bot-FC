const { EmbedBuilder, MessageFlags, SlashCommandBuilder } = require("discord.js");
const { PLATFORM } = require("../Services/eaApi");
let playerStats;
let leagueService;

function loadServices() {
    playerStats ||= require("../Services/playerStats");
    leagueService ||= require("../Services/leagueService");
}

const color = 0x27c7f4;
const makeEmbed = (title, description) => new EmbedBuilder().setColor(color).setTitle(title).setDescription(description).setFooter({ text: "IFL Player Hub · private stats" });

const data = new SlashCommandBuilder()
    .setName("players")
    .setDescription("Link your gamertag and view your club or league stats")
    .addSubcommand(sub => sub.setName("link").setDescription("Link your Discord account to your club gamertag").addIntegerOption(o => o.setName("team").setDescription("Your current league club").setRequired(true).setAutocomplete(true)).addStringOption(o => o.setName("gamertag").setDescription("EA gamertag in the selected club").setRequired(true).setAutocomplete(true)))
    .addSubcommand(sub => sub.setName("unlink").setDescription("Remove your Discord-to-gamertag link for a club").addIntegerOption(o => o.setName("team").setDescription("Linked club").setRequired(true).setAutocomplete(true)))
    .addSubcommand(sub => sub.setName("stats").setDescription("View your club career and league match stats").addIntegerOption(o => o.setName("team").setDescription("Choose a linked club; optional if you have one link").setAutocomplete(true)).addStringOption(o => o.setName("scope").setDescription("Choose which record to show").addChoices({ name: "Club career + league all-time", value: "both" }, { name: "EA club career only", value: "club" }, { name: "League all-time only", value: "league" }, { name: "Active league season only", value: "season" })))
    .addSubcommand(sub => sub.setName("leaders").setDescription("See league PI leaders from played league fixtures").addIntegerOption(o => o.setName("team").setDescription("Optional club filter").setAutocomplete(true)).addIntegerOption(o => o.setName("minimum_games").setDescription("Minimum league appearances (default 5)").setMinValue(1).setMaxValue(100)));

function num(value) { return Number.isFinite(Number(value)) ? Number(value) : 0; }

async function execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    loadServices();
    try {
        const action = interaction.options.getSubcommand();
        const teams = await leagueService.linkedTeams(interaction.guildId);
        if (action === "link") {
            const team = teams.find(row => row.id === interaction.options.getInteger("team"));
            if (!team) return interaction.editReply("Choose a linked league team.");
            const linked = await playerStats.linkPlayer(interaction.guildId, interaction.user.id, team, interaction.options.getString("gamertag"));
            return interaction.editReply({ embeds: [makeEmbed("Gamertag linked", `Your Discord account is now linked to **${linked.name}** at **${linked.teamName}**.\n\nUse **/players stats** to see your EA club career and league match record.`)] });
        }
        if (action === "unlink") {
            const result = await playerStats.unlinkPlayer(interaction.guildId, interaction.user.id, interaction.options.getInteger("team"));
            return interaction.editReply(result.changes ? "Your player link for that club has been removed." : "You do not have a player link for that club.");
        }
        if (action === "leaders") {
            const teamId = interaction.options.getInteger("team");
            const minimum = interaction.options.getInteger("minimum_games") || 5;
            const whereTeam = teamId ? "AND s.team_id=?" : "";
            const params = teamId ? [interaction.guildId, teamId, minimum] : [interaction.guildId, minimum];
            const rows = await require("../Utils/db").all(`SELECT s.player_name,t.team_name,COUNT(*) AS games,
                    AVG(s.performance_index)*0.8+MIN(s.performance_index)*0.2 AS pi
                FROM league_match_stats s JOIN league_fixtures f ON f.id=s.fixture_id
                JOIN league_seasons season ON season.id=f.season_id JOIN league_teams t ON t.id=s.team_id
                WHERE season.guild_id=? AND f.status='played' ${whereTeam} AND s.performance_index IS NOT NULL
                GROUP BY s.ea_player_id,s.team_id,s.player_name,t.team_name HAVING COUNT(*)>=?
                ORDER BY pi DESC LIMIT 15`, params);
            return interaction.editReply(rows.length ? { embeds: [makeEmbed("League Player Index leaders", rows.map((row, index) => `**${index + 1}. ${row.player_name}** · ${Number(row.pi).toFixed(1)} PI · ${row.games} matches · ${row.team_name}`).join("\n"))] } : "No players meet that league appearance minimum yet.");
        }

        const requestedTeam = interaction.options.getInteger("team");
        const ownedLinks = (await playerStats.linkedTeams(interaction.guildId)).filter(row => row.discord_id === interaction.user.id);
        if (!requestedTeam && ownedLinks.length > 1) return interaction.editReply("You have gamertags linked to several clubs. Choose a team with **/players stats** to select which record to view.");
        const link = requestedTeam ? await playerStats.getLink(interaction.guildId, interaction.user.id, requestedTeam) : ownedLinks[0] || null;
        if (!link) {
            if (!ownedLinks.length) return interaction.editReply("Your gamertag is not linked yet. Use **/players link** and select your club and gamertag.");
            return interaction.editReply("You do not have a gamertag linked to that club. Use **/players link** first.");
        }

        const scope = interaction.options.getString("scope") || "both";
        const sections = [];
        if (scope === "both" || scope === "club") {
            const career = await playerStats.clubCareer(link);
            sections.push(career
                ? `**EA club career · ${link.team_name}**\n${career.appearances} appearances · ${career.rating ? career.rating.toFixed(2) : "—"} avg rating · ${career.goals} goals · ${career.assists} assists`
                : `**EA club career · ${link.team_name}**\nEA did not return a career row for this player.`);
        }
        if (scope === "both" || scope === "league") {
            const row = await playerStats.leagueCareer(interaction.guildId, link, false);
            sections.push(`**League matches · all-time**\n${row.games} appearances · ${row.pi == null ? "—" : row.pi.toFixed(1)} avg PI · ${row.rating == null ? "—" : row.rating.toFixed(2)} avg in-game rating · ${row.goals} goals · ${row.assists} assists\n${row.passAccuracy == null ? "Pass accuracy —" : `Pass accuracy ${row.passAccuracy}%`} · ${row.tackleSuccess == null ? "Tackle success —" : `Tackle success ${row.tackleSuccess}%`} · ${row.saves} saves · ${row.interceptions} interceptions`);
        }
        if (scope === "season") {
            const row = await playerStats.leagueCareer(interaction.guildId, link, true);
            sections.push(`**League matches · ${row.seasonName || "active season"}**\n${row.games} appearances · ${row.pi == null ? "—" : row.pi.toFixed(1)} avg PI · ${row.goals} goals · ${row.assists} assists · ${row.saves} saves`);
        }
        return interaction.editReply({ embeds: [makeEmbed(`${link.player_name} · Player stats`, `**Club:** ${link.team_name}\n**Gamertag:** ${link.player_name}\n\n${sections.join("\n\n")}`)] });
    } catch (error) {
        console.error("/players command failed:", error);
        return interaction.editReply(`Could not load those stats: ${String(error.message || error).slice(0, 400)}`);
    }
}

async function autocomplete(interaction) {
    loadServices();
    const focused = interaction.options.getFocused(true);
    const teams = await leagueService.linkedTeams(interaction.guildId).catch(() => []);
    const query = String(focused.value || "").toLowerCase();
    if (focused.name === "team") {
        let options = teams;
        if (interaction.options.getSubcommand() === "unlink" || interaction.options.getSubcommand() === "stats") {
            const links = await playerStats.linkedTeams(interaction.guildId).catch(() => []);
            options = teams.filter(team => links.some(link => link.team_id === team.id && link.discord_id === interaction.user.id));
        }
        return interaction.respond(options.filter(team => team.team_name.toLowerCase().includes(query)).slice(0, 25).map(team => ({ name: team.team_name.slice(0, 100), value: team.id })));
    }
    if (focused.name === "gamertag") {
        const teamId = interaction.options.getInteger("team");
        const team = teams.find(row => row.id === teamId);
        if (!team) return interaction.respond([]);
        const ea = require("../Services/eaApi");
        const members = await ea.getMembersStats(team.ea_club_id, { platform: team.platform }).catch(() => null);
        const players = playerStats.memberRows(members);
        return interaction.respond(players.filter(player => player.name.toLowerCase().includes(query)).slice(0, 25).map(player => ({ name: player.name.slice(0, 100), value: player.name.slice(0, 100) })));
    }
    return interaction.respond([]);
}

module.exports = { data, execute, autocomplete };
