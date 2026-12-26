const { EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } = require("discord.js");
const ea = require("../Services/eaApi");

function firstObject(value) {
    if (Array.isArray(value)) return value[0] || {};
    if (value && typeof value === "object") return value;
    return {};
}

function clubFromInfo(response, id) {
    return response?.[String(id)] || firstObject(response);
}

function clubName(club) {
    return club?.clubName || club?.name || club?.clubname || club?.club_name || "Unknown club";
}

function clubId(club) {
    return String(club?.clubId ?? club?.club_id ?? club?.clubID ?? club?.id ?? "");
}

function asArray(value) {
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") return Object.values(value);
    return [];
}

function number(value, fallback = 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function embed(title, description) {
    return new EmbedBuilder().setColor(0x28c7f7).setTitle(title).setDescription(description).setFooter({ text: "IFL League Bot · EA Pro Clubs data" });
}

async function handleSearch(interaction, name, platform) {
    if (!name?.trim()) return interaction.editReply("Enter a club name to search.");
    const results = await ea.searchClubs(name, { platform });
    if (!results.length) return interaction.editReply(`No EA clubs matched **${name.trim()}**. Try fewer or different words, or use the club ID if you have it.`);
    const lines = results.slice(0, 12).map(club => {
        const id = clubId(club);
        const wins = number(club.wins);
        const draws = number(club.ties ?? club.draws);
        const losses = number(club.losses);
        const played = number(club.gamesPlayed ?? club.games_played, wins + draws + losses);
        const division = club.currentDivision ? ` · Div ${club.currentDivision}` : "";
        const rating = club.skillRating ?? club.skillrating ?? club.points;
        return `**${clubName(club)}** · EA ID ${id}\n${played} played · ${wins}W ${draws}D ${losses}L${rating != null ? ` · SR ${rating}` : ""}${division}`;
    });
    const description = lines.join("\n\n").slice(0, 4000);
    return interaction.editReply({ embeds: [embed(`EA club search · ${name.trim()}`, description)], allowedMentions: { parse: [] } });
}

async function linkTeam(interaction, name, id, platform) {
    const db = require("../Utils/db");
    const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
    if (!canManage) return interaction.editReply("Only league managers with Manage Server permission can link clubs.");
    const normalizedId = ea.normalizeClubId(id);
    if (!name?.trim() || !normalizedId) return interaction.editReply("Enter a team name and numeric EA Club ID.");
    const response = await ea.getClubInfo(normalizedId, { platform });
    const verified = clubFromInfo(response, normalizedId);
    if (!Object.keys(verified).length) return interaction.editReply("EA returned no club for that ID. Check the ID and platform, then try again.");
    const officialName = clubName(verified);
    await db.run(
        `INSERT INTO league_teams (guild_id, team_name, ea_club_id, platform, crest_url, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (guild_id, ea_club_id) DO UPDATE SET team_name = excluded.team_name, platform = excluded.platform, crest_url = excluded.crest_url, active = 1`,
        [interaction.guildId, name.trim().slice(0, 80), normalizedId, platform, verified.crestUrl || verified.crest_url || null, Date.now()]
    );
    return interaction.editReply(`Linked **${name.trim()}** to EA club **${officialName}** (${normalizedId}, ${platform}).`);
}

async function handleOverview(interaction, id, platform) {
    const [infoResponse, statsResponse] = await Promise.all([
        ea.getClubInfo(id, { platform }),
        ea.getOverallStats(id, { platform })
    ]);
    const club = clubFromInfo(infoResponse, id);
    const stats = firstObject(statsResponse);
    const wins = number(stats.wins);
    const draws = number(stats.ties ?? stats.draws);
    const losses = number(stats.losses);
    const lines = [
        `**EA Club ID:** \`${id}\``,
        `**Record:** ${wins} wins · ${draws} draws · ${losses} losses`,
        `**Goals:** ${number(stats.goals)} for · ${number(stats.goalsAgainst)} against`,
        `**Clean sheets:** ${number(stats.cleanSheets)}`,
        `**Division:** ${stats.currentDivision ?? "Not returned"}`,
        `**Skill rating:** ${stats.skillRating ?? stats.skillrating ?? "Not returned"}`
    ];
    return interaction.editReply({ embeds: [embed(clubName(club), lines.join("\n"))] });
}

async function handleMembers(interaction, id, platform, career = false) {
    const result = career
        ? await ea.getMembersCareer(id, { platform })
        : await ea.getMembersStats(id, { platform });
    const members = asArray(result?.members ?? result);
    if (!members.length) return interaction.editReply("EA returned no player rows for that club.");
    const lines = members.slice(0, 20).map(player => {
        const name = player.playername || player.playerName || player.name || "Unknown player";
        const position = player.favoritePosition || player.position || player.pos || "position not returned";
        const rating = player.rating ?? player.ratingAve ?? player.averageRating;
        const appearances = player.gamesPlayed ?? player.appearances ?? player.apps;
        const detail = [position, appearances != null ? `${appearances} apps` : null, rating != null ? `${rating} avg rating` : null].filter(Boolean).join(" · ");
        return `• **${name}** — ${detail || "stats returned by EA"}`;
    });
    return interaction.editReply({ embeds: [embed(career ? `Player career · ${id}` : `Club squad · ${id}`, lines.join("\n"))] });
}

async function handleMatches(interaction, id, platform, type) {
    const matches = asArray(await ea.getMatches(id, type, { platform, limit: 10 }));
    if (!matches.length) return interaction.editReply("No matches of that type were returned for this club.");
    const lines = matches.map(match => {
        const clubs = match.clubs || {};
        const own = clubs[String(id)] || Object.values(clubs).find(row => String(row.clubId || row.clubid || "") === String(id));
        const opponent = Object.entries(clubs).find(([key]) => key !== String(id))?.[1] || {};
        const date = match.timestamp ? `<t:${Math.floor(number(match.timestamp) / 1000)}:d>` : "Date unavailable";
        const score = own && opponent ? `${number(own.goals)}–${number(opponent.goals)}` : "score unavailable";
        return `• ${date} · **${clubName(own || { name: "Linked club" })} ${score} ${clubName(opponent)}** · match \`${match.matchId || "ID unavailable"}\``;
    });
    return interaction.editReply({ embeds: [embed(`Recent ${type.replace("Match", "").toLowerCase()} matches · ${id}`, lines.join("\n"))] });
}

async function handleLeaderboard(interaction, kind, platform) {
    const rows = asArray(await ea.getLeaderboard(kind, { platform }));
    if (!rows.length) return interaction.editReply("EA returned no leaderboard rows.");
    const lines = rows.slice(0, 20).map((row, index) => {
        const rating = row.skillRating ?? row.skillrating ?? row.points;
        const record = `${number(row.wins)}W ${number(row.ties ?? row.draws)}D ${number(row.losses)}L`;
        return `**${index + 1}. ${clubName(row)}** · ${rating != null ? `SR ${rating} · ` : ""}${record} · ID \`${clubId(row) || "not returned"}\``;
    });
    return interaction.editReply({ embeds: [embed(`${kind === "all-time" ? "All-time" : "Current-season"} EA leaderboard`, lines.join("\n"))] });
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("league")
        .setDescription("League setup and EA Pro Clubs data")
        .addStringOption(option => option.setName("action").setDescription("Choose a league tool").setRequired(true).addChoices(
            { name: "Search EA clubs", value: "search" },
            { name: "Link a league team", value: "link" },
            { name: "List linked teams", value: "teams" },
            { name: "Club overview", value: "overview" },
            { name: "Current player stats", value: "members" },
            { name: "Player career stats", value: "career" },
            { name: "Recent matches", value: "matches" },
            { name: "Playoff achievements", value: "playoffs" },
            { name: "Current season leaderboard", value: "current" },
            { name: "All-time leaderboard", value: "alltime" }
        ))
        .addStringOption(option => option.setName("club_name").setDescription("Club name to search, or the league team name when linking").setMaxLength(80))
        .addStringOption(option => option.setName("club_id").setDescription("Numeric EA Club ID").setMaxLength(20))
        .addStringOption(option => option.setName("match_type").setDescription("EA match category").addChoices(
            { name: "League matches", value: "leagueMatch" },
            { name: "Playoff matches", value: "playoffMatch" },
            { name: "Friendly matches", value: "friendlyMatch" }
        ))
        .addStringOption(option => option.setName("platform").setDescription("EA platform family").addChoices(
            { name: "PS5 · Xbox Series · PC", value: "common-gen5" },
            { name: "Nintendo Switch family", value: "nx" }
        )),

    async execute(interaction) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const action = interaction.options.getString("action");
        const id = interaction.options.getString("club_id");
        const name = interaction.options.getString("club_name");
        const platform = interaction.options.getString("platform") || ea.PLATFORM.CURRENT_GEN;

        if (["overview", "members", "career", "matches", "playoffs"].includes(action) && !ea.normalizeClubId(id)) {
            return interaction.editReply("Enter a numeric EA Club ID for this action.");
        }
        if (action === "search") return handleSearch(interaction, name, platform);
        if (action === "link") return linkTeam(interaction, name, id, platform);
        if (action === "overview") return handleOverview(interaction, id, platform);
        if (action === "members") return handleMembers(interaction, id, platform);
        if (action === "career") return handleMembers(interaction, id, platform, true);
        if (action === "matches") return handleMatches(interaction, id, platform, interaction.options.getString("match_type") || "leagueMatch");
        if (action === "playoffs") {
            const rows = asArray(await ea.getPlayoffAchievements(id, { platform }));
            return interaction.editReply({ embeds: [embed(`Playoff achievements · ${id}`, rows.length ? JSON.stringify(rows.slice(0, 12), null, 2).slice(0, 3800) : "No playoff achievements returned.")] });
        }
        if (action === "current" || action === "alltime") return handleLeaderboard(interaction, action === "alltime" ? "all-time" : "current", platform);
        if (action === "teams") {
            const db = require("../Utils/db");
            const rows = await db.all("SELECT team_name, ea_club_id, platform FROM league_teams WHERE guild_id = ? AND active = 1 ORDER BY team_name", [interaction.guildId]);
            return interaction.editReply(rows.length
                ? { embeds: [embed("Linked league teams", rows.map(row => `• **${row.team_name}** · EA ID \`${row.ea_club_id}\` · ${row.platform}`).join("\n"))] }
                : "No league teams linked yet. Use `/league action:Link a league team`.");
        }
    }
};
