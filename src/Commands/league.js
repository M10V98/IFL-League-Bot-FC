const {
    EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, ChannelType
} = require("discord.js");
const ea = require("../Services/eaApi");
let service;
let db;

function loadStorageServices() {
    service ||= require("../Services/leagueService");
    db ||= require("../Utils/db");
}

const COLORS = { blue: 0x22c8f4, green: 0x20d99a, red: 0xff4f70, gold: 0xffcb4a };
const embed = (title, description, color = COLORS.blue) => new EmbedBuilder().setColor(color).setTitle(title).setDescription(description).setFooter({ text: "IFL League · private to you" });
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const arr = value => Array.isArray(value) ? value : value && typeof value === "object" ? Object.values(value) : [];
const normalized = value => ea.normalizeClubId(value);

function clubName(club) { return club?.clubName || club?.name || club?.clubname || club?.club_name || "Unknown club"; }
function clubId(club) { return String(club?.clubId ?? club?.club_id ?? club?.clubID ?? club?.id ?? ""); }
function clubFrom(response, id) { return response?.[String(id)] || arr(response)[0] || (response && typeof response === "object" ? response : {}); }
function canManage(interaction) {
    return interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
}
function requireManage(interaction) {
    if (canManage(interaction)) return true;
    interaction.editReply("Only league managers with **Manage Server** permission can do that.");
    return false;
}
function isMod(interaction) {
    return interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) || interaction.memberPermissions?.has(PermissionFlagsBits.KickMembers) || interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers) || canManage(interaction);
}
function requireMod(interaction) {
    if (isMod(interaction)) return true;
    interaction.editReply("You need a Discord moderation permission to use that action.");
    return false;
}

async function recordCase(guildId, subjectId, moderatorId, action, reason, expiresAt = null) {
    const current = await db.get("SELECT COALESCE(MAX(case_number), 0) AS n FROM league_cases WHERE guild_id = ?", [guildId]);
    const caseNumber = number(current?.n) + 1;
    await db.run("INSERT INTO league_cases (guild_id, case_number, subject_id, moderator_id, action, reason, created_at, expires_at, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)", [guildId, caseNumber, subjectId, moderatorId, action, reason || "No reason provided", Date.now(), expiresAt]);
    return caseNumber;
}

function addTeamOption(sub, name = "team", description = "Choose a linked league team") {
    return sub.addIntegerOption(option => option.setName(name).setDescription(description).setRequired(true).setAutocomplete(true));
}

const platformOption = () => option => option.setName("platform").setDescription("EA platform").addChoices({ name: "PS5 · Xbox Series · PC", value: "common-gen5" }, { name: "Nintendo Switch", value: "nx" });
const clubIdOption = () => option => option.setName("club_id").setDescription("Numeric EA Club ID").setRequired(true);
const weekOption = () => option => option.setName("week").setDescription("Week start YYYY-MM-DD; defaults to this week");

const commands = [
    {
        data: new SlashCommandBuilder().setName("staff").setDescription("Team, season, channel and contract management")
            .addSubcommandGroup(group => group.setName("teams").setDescription("Find, link and inspect EA clubs")
                .addSubcommand(sub => sub.setName("search").setDescription("Search EA for a club by name").addStringOption(o => o.setName("name").setDescription("Club name or part of a name").setRequired(true).setMaxLength(32)).addStringOption(platformOption()))
                .addSubcommand(sub => sub.setName("link").setDescription("Add or update an official league team").addStringOption(o => o.setName("name").setDescription("League display name").setRequired(true).setMaxLength(80)).addStringOption(o => o.setName("club_id").setDescription("Numeric EA Club ID").setRequired(true).setMaxLength(20)).addStringOption(platformOption()))
                .addSubcommand(sub => sub.setName("list").setDescription("Show active league teams"))
                .addSubcommand(sub => sub.setName("overview").setDescription("Show an EA club overview").addStringOption(clubIdOption()))
                .addSubcommand(sub => sub.setName("squad").setDescription("Show current EA squad stats").addStringOption(clubIdOption()))
                .addSubcommand(sub => sub.setName("career").setDescription("Show EA player career stats").addStringOption(clubIdOption()))
                .addSubcommand(sub => sub.setName("stats").setDescription("Compare club career data with league results").addIntegerOption(o => o.setName("team").setDescription("Linked team").setRequired(true).setAutocomplete(true)).addStringOption(o => o.setName("scope").setDescription("Stats to show").setRequired(true).addChoices({ name: "EA club overall", value: "club" }, { name: "League all-time", value: "league" }, { name: "Both", value: "both" }))))
            .addSubcommandGroup(group => group.setName("season").setDescription("Create or list seasons")
                .addSubcommand(sub => sub.setName("create").setDescription("Create and activate a season").addStringOption(o => o.setName("name").setDescription("Season label").setRequired(true).setMaxLength(80)))
                .addSubcommand(sub => sub.setName("list").setDescription("List current and previous seasons")))
            .addSubcommandGroup(group => group.setName("channels").setDescription("Choose public league channels")
                .addSubcommand(sub => sub.setName("table").setDescription("Choose the live table channel").addChannelOption(o => o.setName("channel").setDescription("Public league table channel").setRequired(true).addChannelTypes(ChannelType.GuildText)))
                .addSubcommand(sub => sub.setName("awards").setDescription("Choose the weekly awards channel").addChannelOption(o => o.setName("channel").setDescription("Public announcement channel").setRequired(true).addChannelTypes(ChannelType.GuildText))))
            .addSubcommandGroup(group => group.setName("transfers").setDescription("Manage signings, releases and contracts")
                .addSubcommand(sub => sub.setName("sign").setDescription("Register a player signing").addIntegerOption(o => o.setName("team").setDescription("Signing club").setRequired(true).setAutocomplete(true)).addStringOption(o => o.setName("player").setDescription("EA player ID or gamertag").setRequired(true).setMaxLength(80)).addStringOption(o => o.setName("ends").setDescription("Optional contract end date YYYY-MM-DD").setMaxLength(20)))
                .addSubcommand(sub => sub.setName("move").setDescription("Transfer an active player contract").addIntegerOption(o => o.setName("team").setDescription("Destination club").setRequired(true).setAutocomplete(true)).addStringOption(o => o.setName("player").setDescription("EA player ID or gamertag").setRequired(true).setMaxLength(80)).addStringOption(o => o.setName("ends").setDescription("Optional new end date YYYY-MM-DD").setMaxLength(20)))
                .addSubcommand(sub => sub.setName("release").setDescription("Release a player from contract").addStringOption(o => o.setName("player").setDescription("EA player ID or gamertag").setRequired(true).setMaxLength(80)).addStringOption(o => o.setName("reason").setDescription("Optional note").setMaxLength(300)))
                .addSubcommand(sub => sub.setName("contracts").setDescription("List active contracts").addIntegerOption(o => o.setName("team").setDescription("Optional team filter").setAutocomplete(true)))),
        category: "manager"
    },
    {
        data: new SlashCommandBuilder().setName("competition").setDescription("League table and weekly player awards")
            .addSubcommandGroup(group => group.setName("table").setDescription("View or refresh the live league table")
                .addSubcommand(sub => sub.setName("show").setDescription("View the active season table privately"))
                .addSubcommand(sub => sub.setName("refresh").setDescription("Sync results and update the public table")))
            .addSubcommandGroup(group => group.setName("awards").setDescription("Player Index and editable weekly awards")
                .addSubcommand(sub => sub.setName("leaders").setDescription("See weekly PI leaders").addIntegerOption(o => o.setName("minimum_games").setDescription("Minimum appearances (default 5)").setMinValue(1).setMaxValue(30)))
                .addSubcommand(sub => sub.setName("suggest").setDescription("Create an editable Team of the Week suggestion").addStringOption(weekOption()))
                .addSubcommand(sub => sub.setName("edit").setDescription("Change one player in the weekly squad").addStringOption(o => o.setName("slot").setDescription("Award slot").setRequired(true).addChoices({ name: "Player of the Week", value: "potw" }, { name: "Goalkeeper", value: "gk" }, { name: "Left Back", value: "lb" }, { name: "Centre Back 1", value: "cb1" }, { name: "Centre Back 2", value: "cb2" }, { name: "Right Back", value: "rb" }, { name: "Defensive Midfielder 1", value: "cdm1" }, { name: "Defensive Midfielder 2", value: "cdm2" }, { name: "Left Attacking Midfielder", value: "lam" }, { name: "Central Attacking Midfielder", value: "cam" }, { name: "Right Attacking Midfielder", value: "ram" }, { name: "Striker", value: "st" })).addStringOption(o => o.setName("player").setDescription("Eligible EA gamertag").setRequired(true).setAutocomplete(true)).addStringOption(weekOption()))
                .addSubcommand(sub => sub.setName("approve").setDescription("Approve the edited weekly squad").addStringOption(weekOption()))
                .addSubcommand(sub => sub.setName("publish").setDescription("Post approved awards in the public awards channel").addStringOption(weekOption()))),
        category: "league"
    },
    {
        data: new SlashCommandBuilder().setName("fixtures").setDescription("Schedule, check and manage match fixtures")
            .addSubcommand(sub => sub.setName("add").setDescription("Schedule a fixture between linked teams").addIntegerOption(o => o.setName("home").setDescription("Home team").setRequired(true).setAutocomplete(true)).addIntegerOption(o => o.setName("away").setDescription("Away team").setRequired(true).setAutocomplete(true)).addStringOption(o => o.setName("kickoff").setDescription("Date and time, e.g. 2026-12-12 20:00 UTC").setRequired(true)).addIntegerOption(o => o.setName("round").setDescription("Round number").setMinValue(1)))
            .addSubcommand(sub => sub.setName("list").setDescription("Show scheduled and completed fixtures").addStringOption(o => o.setName("status").setDescription("Filter fixtures").addChoices({ name: "All", value: "all" }, { name: "Scheduled", value: "scheduled" }, { name: "Played", value: "played" })))
            .addSubcommand(sub => sub.setName("sync").setDescription("Check EA results for scheduled pairings"))
            .addSubcommand(sub => sub.setName("cancel").setDescription("Remove an unplayed fixture").addIntegerOption(o => o.setName("fixture_id").setDescription("Fixture number from list").setRequired(true).setMinValue(1))),
        category: "fixtures"
    },
    {
        data: new SlashCommandBuilder().setName("moderation").setDescription("Moderation actions and case history")
            .addSubcommand(sub => sub.setName("warn").setDescription("Issue and record a warning").addUserOption(o => o.setName("user").setDescription("Member to warn").setRequired(true)).addStringOption(o => o.setName("reason").setDescription("Reason for the warning").setRequired(true).setMaxLength(300)))
            .addSubcommand(sub => sub.setName("timeout").setDescription("Timeout a member").addUserOption(o => o.setName("user").setDescription("Member to timeout").setRequired(true)).addIntegerOption(o => o.setName("minutes").setDescription("Length in minutes").setRequired(true).setMinValue(1).setMaxValue(40320)).addStringOption(o => o.setName("reason").setDescription("Reason").setMaxLength(300)))
            .addSubcommand(sub => sub.setName("kick").setDescription("Kick a member and record the case").addUserOption(o => o.setName("user").setDescription("Member to kick").setRequired(true)).addStringOption(o => o.setName("reason").setDescription("Reason").setMaxLength(300)))
            .addSubcommand(sub => sub.setName("ban").setDescription("Ban a member and record the case").addUserOption(o => o.setName("user").setDescription("Member to ban").setRequired(true)).addStringOption(o => o.setName("reason").setDescription("Reason").setMaxLength(300)))
            .addSubcommand(sub => sub.setName("purge").setDescription("Delete up to 100 recent messages").addIntegerOption(o => o.setName("count").setDescription("Number of messages (1–100)").setRequired(true).setMinValue(1).setMaxValue(100)))
            .addSubcommand(sub => sub.setName("cases").setDescription("View recent moderation cases").addUserOption(o => o.setName("user").setDescription("Optional member filter"))),
        category: "mod"
    }
];

function weekStart(value) {
    if (value) {
        const parsed = Date.parse(`${value}T00:00:00Z`);
        if (!Number.isFinite(parsed)) throw new Error("Week must use YYYY-MM-DD format.");
        return Math.floor(parsed / 86400000) * 86400000;
    }
    const date = new Date();
    const day = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - day);
    date.setUTCHours(0, 0, 0, 0);
    return date.getTime();
}

async function awardRows(guildId, week, minimumGames) {
    const season = await service.activeSeason(guildId);
    if (!season) throw new Error("There is no active season. Start one with `/league season create`.");
    return db.all(`SELECT s.ea_player_id, s.player_name,
                          (SELECT s2.position FROM league_match_stats s2 JOIN league_fixtures f2 ON f2.id=s2.fixture_id
                           WHERE f2.season_id=? AND f2.status='played' AND COALESCE(f2.scheduled_at, f2.confirmed_at)>=? AND COALESCE(f2.scheduled_at, f2.confirmed_at)<? AND s2.ea_player_id=s.ea_player_id
                           GROUP BY s2.position ORDER BY COUNT(*) DESC LIMIT 1) AS position,
                          COUNT(*) AS games,
                          COUNT(DISTINCT date(COALESCE(f.scheduled_at, f.confirmed_at)/1000, 'unixepoch')) AS sessions,
                          AVG(s.performance_index)*0.8 + MIN(s.performance_index)*0.2 AS avg_pi, AVG(COALESCE(json_extract(s.stats_json, '$.rating'), 0)) AS avg_rating,
                          SUM(COALESCE(json_extract(s.stats_json, '$.goals'), 0)) AS goals,
                          SUM(COALESCE(json_extract(s.stats_json, '$.assists'), 0)) AS assists,
                          AVG(COALESCE(json_extract(s.stats_json, '$.passAccuracy'), 0)) AS pass_accuracy,
                          AVG(COALESCE(json_extract(s.stats_json, '$.tackleSuccess'), 0)) AS tackle_success
                   FROM league_match_stats s JOIN league_fixtures f ON f.id=s.fixture_id
                   WHERE f.season_id=? AND f.status='played' AND COALESCE(f.scheduled_at, f.confirmed_at)>=? AND COALESCE(f.scheduled_at, f.confirmed_at)<? AND s.performance_index IS NOT NULL
                   GROUP BY s.ea_player_id, s.player_name
                   HAVING COUNT(*)>=? AND COUNT(DISTINCT date(COALESCE(f.scheduled_at, f.confirmed_at)/1000, 'unixepoch'))>=2
                   ORDER BY AVG(s.performance_index)*0.8 + MIN(s.performance_index)*0.2 DESC`, [season.id, week, week + 7 * 86400000, season.id, week, week + 7 * 86400000, minimumGames]);
}

async function createAwards(interaction, week) {
    const players = await awardRows(interaction.guildId, week, 5);
    if (!players.length) return interaction.editReply("No one has five eligible appearances in this week yet. The suggestion needs five full matches, and matches under 15 minutes are excluded from PI.");
    const byPosition = position => players.find(player => position.test(String(player.position || "")));
    const slots = { potw: players[0], gk: byPosition(/GK|KEEP/i), lb: byPosition(/LB|LWB/i), cb1: players.filter(p => /CB|CENTRE.?BACK|CENTER.?BACK/i.test(p.position || ""))[0], cb2: players.filter(p => /CB|CENTRE.?BACK|CENTER.?BACK/i.test(p.position || ""))[1], rb: byPosition(/RB|RWB/i), cdm1: players.filter(p => /CDM|DM/i.test(p.position || ""))[0], cdm2: players.filter(p => /CDM|DM/i.test(p.position || ""))[1], lam: byPosition(/LAM|LW|LM/i), cam: byPosition(/CAM|AM/i), ram: byPosition(/RAM|RW|RM/i), st: byPosition(/ST|CF/i) };
    const suggestion = { slots: Object.fromEntries(Object.entries(slots).map(([key, p]) => [key, p ? { playerId: p.ea_player_id, name: p.player_name, position: p.position, pi: Number(p.avg_pi.toFixed(1)), games: p.games } : null])), candidates: players.map(p => ({ playerId: p.ea_player_id, name: p.player_name, position: p.position, pi: Number(p.avg_pi.toFixed(1)), games: p.games, sessions: p.sessions })) };
    const season = await service.activeSeason(interaction.guildId);
    await db.run("INSERT INTO league_awards (season_id, week_start, award_type, status, suggestions_json) VALUES (?, ?, 'weekly', 'suggested', ?) ON CONFLICT (season_id, week_start, award_type) DO UPDATE SET status='suggested', suggestions_json=excluded.suggestions_json, final_json=NULL", [season.id, week, JSON.stringify(suggestion)]);
    const lines = Object.entries(suggestion.slots).map(([slot, player]) => `**${slot.toUpperCase()}** · ${player ? `${player.name} — ${player.pi} PI · ${player.games} apps` : "No eligible player at this position"}`);
    return interaction.editReply({ embeds: [embed(`Editable Team of the Week · <t:${Math.floor(week / 1000)}:d>`, `Formation: **4-2-3-1** · Minimum **5 appearances**\n\n${lines.join("\n")}\n\nEdit any slot with /league awards edit, then approve and publish.`, COLORS.gold)] });
}

async function execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    loadStorageServices();
    const root = interaction.commandName;
    const nestedGroup = interaction.options.getSubcommandGroup();
    let group = nestedGroup || ({ clubs: "teams", transfers: "transfers", moderation: "mod", fixtures: "fixtures" }[root]);
    let action = interaction.options.getSubcommand();
    if (root === "staff" && nestedGroup === "channels") {
        group = "table";
        action = action === "table" ? "channel" : "announcements";
    }
    if (root === "staff" && nestedGroup === "transfers") group = "transfers";
    const platform = interaction.options.getString("platform") || ea.PLATFORM.CURRENT_GEN;
    try {
        if (group === "teams") {
            if (action === "search") {
                const name = interaction.options.getString("name");
                const results = await ea.searchClubs(name, { platform: interaction.options.getString("platform") || platform });
                if (!results.length) return interaction.editReply(`No EA clubs matched **${name}**. Try another name or link by numeric club ID.`);
                return interaction.editReply({ embeds: [embed(`EA club search · ${name}`, results.slice(0, 12).map(club => `**${clubName(club)}** · ID ${clubId(club)} · ${number(club.gamesPlayed)} played · ${number(club.wins)}W ${number(club.ties ?? club.draws)}D ${number(club.losses)}L`).join("\n\n"))] });
            }
            if (action === "link") {
                if (!requireManage(interaction)) return;
                const name = interaction.options.getString("name").trim(); const id = normalized(interaction.options.getString("club_id"));
                if (!id) return interaction.editReply("EA Club ID must be numeric.");
                const club = clubFrom(await ea.getClubInfo(id, { platform: interaction.options.getString("platform") || platform }), id);
                if (!Object.keys(club).length) return interaction.editReply("EA returned no club for that ID. Check the ID and platform.");
                const team = await db.run("INSERT INTO league_teams (guild_id, team_name, ea_club_id, platform, crest_url, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (guild_id, ea_club_id) DO UPDATE SET team_name=excluded.team_name, platform=excluded.platform, crest_url=excluded.crest_url, active=1", [interaction.guildId, name, id, interaction.options.getString("platform") || platform, club.crestUrl || club.crest_url || null, Date.now()]);
                return interaction.editReply(`Linked **${name}** to EA club **${clubName(club)}** (${id}).`);
            }
            if (action === "stats") {
                const teamId = interaction.options.getInteger("team");
                const team = (await service.linkedTeams(interaction.guildId)).find(row => row.id === teamId);
                if (!team) return interaction.editReply("Choose a linked league team.");
                const scope = interaction.options.getString("scope");
                const blocks = [];
                if (scope === "club" || scope === "both") {
                    const response = await ea.getOverallStats(team.ea_club_id, { platform: team.platform });
                    const row = arr(response)[0] || response || {};
                    blocks.push(`**EA club overall**\n${number(row.wins)}W ${number(row.ties ?? row.draws)}D ${number(row.losses)}L · ${number(row.goals)} goals for · ${number(row.goalsAgainst)} against · ${number(row.cleanSheets)} clean sheets`);
                }
                if (scope === "league" || scope === "both") {
                    const row = await service.teamLeagueStats(interaction.guildId, team.id);
                    blocks.push(`**League all-time**\n${row.games} played · ${row.wins}W ${row.draws}D ${row.losses}L · ${row.goalsFor} for / ${row.goalsAgainst} against · **${row.points} points**`);
                }
                return interaction.editReply({ embeds: [embed(`${team.team_name} · Club and league record`, blocks.join("\n\n"), COLORS.green)] });
            }
            const id = normalized(interaction.options.getString("club_id"));
            if (action !== "list" && !id) return interaction.editReply("EA Club ID must be numeric.");
            if (action === "list") {
                const teams = await service.linkedTeams(interaction.guildId);
                return interaction.editReply(teams.length ? { embeds: [embed("League teams", teams.map(team => `• **${team.team_name}** · EA ID ${team.ea_club_id} · ${team.platform}`).join("\n"))] } : "No teams linked yet. A manager can use `/league teams link`.");
            }
            if (action === "overview") {
                const [info, stats] = await Promise.all([ea.getClubInfo(id, { platform }), ea.getOverallStats(id, { platform })]);
                const club = clubFrom(info, id); const row = arr(stats)[0] || stats || {};
                return interaction.editReply({ embeds: [embed(clubName(club), `**EA Club ID:** ${id}\n**Record:** ${number(row.wins)}W ${number(row.ties ?? row.draws)}D ${number(row.losses)}L\n**Goals:** ${number(row.goals)} for · ${number(row.goalsAgainst)} against\n**Clean sheets:** ${number(row.cleanSheets)}\n**Division:** ${row.currentDivision ?? "Not returned"} · **Skill rating:** ${row.skillRating ?? "Not returned"}`)] });
            }
            const result = action === "career" ? await ea.getMembersCareer(id, { platform }) : await ea.getMembersStats(id, { platform });
            const members = arr(result?.members ?? result);
            if (!members.length) return interaction.editReply("EA returned no player rows for that club.");
            return interaction.editReply({ embeds: [embed(action === "career" ? `Player career · ${id}` : `Current squad · ${id}`, members.slice(0, 25).map(player => `• **${player.playername || player.playerName || player.name || "Unknown"}** — ${player.favoritePosition || player.position || "Position not returned"} · ${player.gamesPlayed ?? player.appearances ?? "?"} apps · ${player.rating ?? player.ratingAve ?? "—"} avg`).join("\n"))] });
        }
        if (group === "season") {
            if (!requireManage(interaction)) return;
            if (action === "create") { const season = await service.createSeason(interaction.guildId, interaction.options.getString("name")); return interaction.editReply(`Created and activated **${season.name}** (season #${season.id}).`); }
            const seasons = await service.listSeasons(interaction.guildId);
            return interaction.editReply(seasons.length ? { embeds: [embed("League seasons", seasons.map(s => `• **${s.name}** · ${s.status} · season #${s.id}`).join("\n"))] } : "No seasons have been created yet.");
        }
        if (group === "fixtures") {
            if (action === "add") {
                if (!requireManage(interaction)) return;
                const timestamp = Date.parse(interaction.options.getString("kickoff"));
                if (!Number.isFinite(timestamp)) return interaction.editReply("Kick-off needs a readable date and time, for example `2026-12-12 20:00 UTC`.");
                const fixture = await service.createFixture(interaction.guildId, interaction.options.getInteger("home"), interaction.options.getInteger("away"), timestamp, interaction.options.getInteger("round"));
                return interaction.editReply(`Scheduled fixture **#${fixture.id}** for <t:${Math.floor(timestamp / 1000)}:F>.`);
            }
            if (action === "cancel") {
                if (!requireManage(interaction)) return;
                const result = await service.cancelFixture(interaction.guildId, interaction.options.getInteger("fixture_id"));
                return interaction.editReply(result.changes ? "Unplayed fixture removed." : "That fixture was not found, is already played, or belongs to another season.");
            }
            if (action === "sync") {
                const result = await service.syncFixtures(interaction.guildId);
                if (result.updated) await service.publishTable(interaction.client, interaction.guildId);
                if (result.results.length && interaction.channel?.send) {
                    const lines = result.results.map(match => `**${match.home} ${match.homeScore}–${match.awayScore} ${match.away}** · <t:${Math.floor(match.timestamp / 1000)}:f>`);
                    await interaction.channel.send({ embeds: [embed("EA-confirmed league results", lines.join("\n"), COLORS.green)] }).catch(error => console.warn("Could not post public fixture results:", error.message));
                }
                return interaction.editReply(`EA fixture check complete: **${result.updated}** result(s) confirmed, **${result.playerRows}** player rows saved${result.errors ? `, ${result.errors} club lookup(s) failed` : ""}.`);
            }
            const status = interaction.options.getString("status"); const rows = await service.fixtures(interaction.guildId, status && status !== "all" ? status : null);
            return interaction.editReply(rows.length ? { embeds: [embed("Season fixtures", rows.slice(0, 30).map(f => `**#${f.id} · R${f.round_number || "—"}** · ${f.home_name} ${f.status === "played" ? `${f.home_score}–${f.away_score}` : "vs"} ${f.away_name} · ${f.scheduled_at ? `<t:${Math.floor(f.scheduled_at / 1000)}:f>` : "time TBD"} · ${f.status}`).join("\n"))] } : "No fixtures found. A manager can add one with `/league fixtures add`.");
        }
        if (group === "table") {
            if (action === "channel") {
                if (!requireManage(interaction)) return;
                const channel = interaction.options.getChannel("channel"); await service.setTableChannel(interaction.guildId, channel.id);
                return interaction.editReply(`Live table channel set to ${channel}. Run /league table refresh to publish the first table.`);
            }
            if (action === "announcements") {
                if (!requireManage(interaction)) return;
                const channel = interaction.options.getChannel("channel");
                await db.run("INSERT INTO league_settings (guild_id, announcements_channel_id, updated_at) VALUES (?, ?, ?) ON CONFLICT (guild_id) DO UPDATE SET announcements_channel_id=excluded.announcements_channel_id, updated_at=excluded.updated_at", [interaction.guildId, channel.id, Date.now()]);
                return interaction.editReply(`Weekly award announcement channel set to ${channel}.`);
            }
            if (action === "refresh") {
                if (!requireManage(interaction)) return;
                const sync = await service.syncFixtures(interaction.guildId); const published = await service.publishTable(interaction.client, interaction.guildId);
                return interaction.editReply(`${published.posted ? "Public table updated" : `Table not posted: ${published.reason}`} · ${sync.updated} new result(s) confirmed.`);
            }
            const season = await service.activeSeason(interaction.guildId); const rows = await service.standings(interaction.guildId);
            return interaction.editReply({ embeds: [service.tableEmbed(rows, season?.name)] });
        }
        if (group === "awards") {
            const week = weekStart(interaction.options.getString("week"));
            if (action === "leaders") {
            const players = await awardRows(interaction.guildId, week, interaction.options.getInteger("minimum_games") || 5);
                return interaction.editReply(players.length ? { embeds: [embed("Player Index leaders", players.slice(0, 20).map((p, i) => `**${i + 1}. ${p.player_name}** · ${Number(p.avg_pi).toFixed(1)} PI · ${p.games} apps · ${p.position || "position unknown"}`).join("\n"), COLORS.gold)] } : "No players meet the appearance threshold for this week.");
            }
            const season = await service.activeSeason(interaction.guildId);
            if (!season) return interaction.editReply("Create an active season first.");
            if (action === "suggest") return createAwards(interaction, week);
            if (!requireManage(interaction)) return;
            const stored = await db.get("SELECT * FROM league_awards WHERE season_id=? AND week_start=? AND award_type='weekly'", [season.id, week]);
            if (!stored) return interaction.editReply("There is no award draft for that week. Start with `/league awards suggest`.");
            const proposal = JSON.parse(stored.final_json || stored.suggestions_json);
            if (action === "edit") {
                const slot = interaction.options.getString("slot"); const name = interaction.options.getString("player").trim();
                const player = proposal.candidates.find(p => p.name.toLowerCase() === name.toLowerCase());
                if (!player) return interaction.editReply("That exact gamertag is not in this week’s eligible five-game candidate list. Use `/league awards leaders` to see candidates.");
                proposal.slots[slot] = player;
                await db.run("UPDATE league_awards SET final_json=?, status='edited', edited_by=? WHERE id=?", [JSON.stringify(proposal), interaction.user.id, stored.id]);
                return interaction.editReply(`Set **${slot.toUpperCase()}** to **${player.name}** (${player.pi} PI).`);
            }
            if (action === "approve") {
                await db.run("UPDATE league_awards SET status='approved', final_json=COALESCE(final_json, suggestions_json), edited_by=? WHERE id=?", [interaction.user.id, stored.id]);
                return interaction.editReply("Awards approved. Use `/league awards publish` to post them in the announcement channel.");
            }
            if (stored.status !== "approved") return interaction.editReply("Approve this award draft before publishing it.");
            const settings = await db.get("SELECT announcements_channel_id FROM league_settings WHERE guild_id=?", [interaction.guildId]);
            if (!settings?.announcements_channel_id) return interaction.editReply("Set a channel first with /league table announcements.");
            const channel = await interaction.client.channels.fetch(settings.announcements_channel_id).catch(() => null);
            if (!channel?.send) return interaction.editReply("The saved announcement channel is unavailable.");
            const awards = JSON.parse(stored.final_json || stored.suggestions_json);
            const body = Object.entries(awards.slots).map(([slot, player]) => `**${slot.toUpperCase()}** · ${player ? `${player.name} — ${player.pi} PI` : "—"}`).join("\n");
            await channel.send({ embeds: [embed(`IFL Team of the Week · <t:${Math.floor(week / 1000)}:d>`, `**4-2-3-1**\n${body}`, COLORS.gold)] });
            await db.run("UPDATE league_awards SET status='published', published_at=? WHERE id=?", [Date.now(), stored.id]);
            return interaction.editReply(`Awards posted in ${channel}.`);
        }
        if (group === "transfers") {
            if (!requireManage(interaction)) return;
            const season = await service.activeSeason(interaction.guildId);
            if (!season) return interaction.editReply("Create an active season first.");
            if (action === "sign" || action === "move") {
                const teamId = interaction.options.getInteger("team"); const teams = await service.linkedTeams(interaction.guildId); const team = teams.find(t => t.id === teamId);
                if (!team) return interaction.editReply("Choose a linked team.");
                const player = interaction.options.getString("player").trim(); const endsText = interaction.options.getString("ends"); const endsAt = endsText ? Date.parse(`${endsText}T23:59:59Z`) : null;
                if (endsText && !Number.isFinite(endsAt)) return interaction.editReply("Contract end date must be YYYY-MM-DD.");
                const current = action === "move" ? await db.get("SELECT * FROM player_contracts WHERE season_id=? AND status='active' AND (LOWER(ea_player_id)=LOWER(?) OR LOWER(player_name)=LOWER(?)) ORDER BY id DESC LIMIT 1", [season.id, player, player]) : null;
                if (action === "move" && !current) return interaction.editReply("No active contract found for that player. Use sign for a new signing.");
                if (current && current.team_id === team.id) return interaction.editReply("That player already has an active contract with this club.");
                const previousTeamName = current ? teams.find(t => t.id === current.team_id)?.team_name : null;
                if (current) await db.run("UPDATE player_contracts SET status='transferred', released_at=? WHERE id=?", [Date.now(), current.id]);
                await db.run("INSERT INTO player_contracts (season_id, team_id, ea_player_id, player_name, starts_at, ends_at, status, created_by) VALUES (?, ?, ?, ?, ?, ?, 'active', ?)", [season.id, team.id, player, player, Date.now(), endsAt, interaction.user.id]);
                await db.run("INSERT INTO league_transfers (season_id, ea_player_id, player_name, from_team_id, to_team_id, transfer_type, effective_at, approved_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", [season.id, player, player, current?.team_id || null, team.id, action === "move" ? "transfer" : "signing", Date.now(), interaction.user.id]);
                const transferVerb = action === "move" ? "transferred to" : "signed by";
                if (interaction.channel?.send) await interaction.channel.send({ embeds: [embed(action === "move" ? "League transfer registered" : "League signing registered", `**${player}** ${transferVerb} **${team.team_name}**${previousTeamName ? ` from **${previousTeamName}**` : ""}${endsAt ? ` · contract until <t:${Math.floor(endsAt / 1000)}:d>` : ""}.`, COLORS.green)] }).catch(error => console.warn("Could not post public transfer notice:", error.message));
                return interaction.editReply(`${action === "move" ? "Transferred" : "Registered"} **${player}** ${action === "move" ? "to" : "with"} **${team.team_name}**${endsAt ? ` until <t:${Math.floor(endsAt / 1000)}:d>` : " (no end date set)"}.`);
            }
            if (action === "release") {
                const player = interaction.options.getString("player").trim(); const contract = await db.get("SELECT * FROM player_contracts WHERE season_id=? AND status='active' AND (LOWER(ea_player_id)=LOWER(?) OR LOWER(player_name)=LOWER(?)) ORDER BY id DESC LIMIT 1", [season.id, player, player]);
                if (!contract) return interaction.editReply("No active contract found for that player.");
                await db.run("UPDATE player_contracts SET status='released', released_at=? WHERE id=?", [Date.now(), contract.id]);
                await db.run("INSERT INTO league_transfers (season_id, ea_player_id, player_name, from_team_id, transfer_type, effective_at, approved_by, notes) VALUES (?, ?, ?, ?, 'release', ?, ?, ?)", [season.id, contract.ea_player_id, contract.player_name, contract.team_id, Date.now(), interaction.user.id, interaction.options.getString("reason")]);
                const formerTeam = (await service.linkedTeams(interaction.guildId)).find(team => team.id === contract.team_id);
                if (interaction.channel?.send) await interaction.channel.send({ embeds: [embed("League release registered", `**${contract.player_name}** has been released${formerTeam ? ` from **${formerTeam.team_name}**` : ""}.`, COLORS.red)] }).catch(error => console.warn("Could not post public release notice:", error.message));
                return interaction.editReply(`Released **${contract.player_name}** from their active contract.`);
            }
            const teamId = interaction.options.getInteger("team");
            const rows = await db.all(`SELECT c.player_name,c.ea_player_id,c.starts_at,c.ends_at,t.team_name FROM player_contracts c JOIN league_teams t ON t.id=c.team_id WHERE c.season_id=? AND c.status='active' ${teamId ? "AND c.team_id=?" : ""} ORDER BY t.team_name,c.player_name`, teamId ? [season.id, teamId] : [season.id]);
            return interaction.editReply(rows.length ? { embeds: [embed("Active contracts", rows.map(c => `• **${c.player_name}** · ${c.team_name} · since <t:${Math.floor(c.starts_at / 1000)}:d>${c.ends_at ? ` · until <t:${Math.floor(c.ends_at / 1000)}:d>` : ""}`).join("\n"))] } : "No active contracts found.");
        }
        if (group === "mod") {
            if (!requireMod(interaction)) return;
            if (action === "cases") {
                const target = interaction.options.getUser("user");
                const rows = await db.all(`SELECT * FROM league_cases WHERE guild_id=? ${target ? "AND subject_id=?" : ""} ORDER BY case_number DESC LIMIT 20`, target ? [interaction.guildId, target.id] : [interaction.guildId]);
                return interaction.editReply(rows.length ? { embeds: [embed("Recent moderation cases", rows.map(c => `**#${c.case_number} · ${c.action}** · <@${c.subject_id}> · <t:${Math.floor(c.created_at / 1000)}:R>\n${c.reason}`).join("\n\n"))], allowedMentions: { parse: [] } } : "No moderation cases recorded.");
            }
            if (action === "purge") {
                if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) && !canManage(interaction)) return interaction.editReply("You need **Manage Messages** permission to purge messages.");
                const count = interaction.options.getInteger("count"); const messages = await interaction.channel.bulkDelete(count, true);
                return interaction.editReply(`Deleted **${messages.size}** recent messages. (Messages older than 14 days cannot be bulk deleted.)`);
            }
            const user = interaction.options.getUser("user", true); const reason = interaction.options.getString("reason") || "No reason provided"; const member = await interaction.guild.members.fetch(user.id).catch(() => null);
            if (!member) return interaction.editReply("That member is not in this server.");
            if (member.id === interaction.user.id || member.id === interaction.guild.ownerId) return interaction.editReply("That member cannot be moderated with this action.");
            if (action === "warn") {
                const caseNumber = await recordCase(interaction.guildId, user.id, interaction.user.id, "warn", reason);
                await user.send(`You have received a warning in **${interaction.guild.name}** (case #${caseNumber}).\nReason: ${reason}`).catch(() => null);
                return interaction.editReply(`Warning recorded as **case #${caseNumber}** for ${user}.`);
            }
            if (action === "timeout") {
                if (!interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) && !canManage(interaction)) return interaction.editReply("You need **Timeout Members** permission to use this action.");
                const minutes = interaction.options.getInteger("minutes"); await member.timeout(minutes * 60_000, reason); const caseNumber = await recordCase(interaction.guildId, user.id, interaction.user.id, "timeout", reason, Date.now() + minutes * 60_000);
                return interaction.editReply(`Timed out ${user} for **${minutes} minutes** · case **#${caseNumber}**.`);
            }
            if (action === "kick") {
                if (!interaction.memberPermissions?.has(PermissionFlagsBits.KickMembers) && !canManage(interaction)) return interaction.editReply("You need **Kick Members** permission.");
                const caseNumber = await recordCase(interaction.guildId, user.id, interaction.user.id, "kick", reason); await member.kick(`${reason} (IFL case #${caseNumber})`);
                return interaction.editReply(`Kicked ${user} · case **#${caseNumber}**.`);
            }
            if (action === "ban") {
                if (!interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers) && !canManage(interaction)) return interaction.editReply("You need **Ban Members** permission.");
                const caseNumber = await recordCase(interaction.guildId, user.id, interaction.user.id, "ban", reason); await member.ban({ reason: `${reason} (IFL case #${caseNumber})` });
                return interaction.editReply(`Banned ${user} · case **#${caseNumber}**.`);
            }
        }
    } catch (error) {
        console.error(`League ${group}/${action} failed:`, error);
        return interaction.editReply(`Could not complete that action: ${String(error.message || error).slice(0, 500)}`);
    }
}

async function autocomplete(interaction) {
    loadStorageServices();
    const focused = interaction.options.getFocused(true);
    if (focused.name === "player" && interaction.options.getSubcommandGroup() === "awards") {
        try {
            const week = weekStart(interaction.options.getString("week"));
            const players = await awardRows(interaction.guildId, week, 5);
            const query = focused.value.toLowerCase();
            return interaction.respond(players.filter(player => player.player_name.toLowerCase().includes(query)).slice(0, 25).map(player => ({ name: `${player.player_name} · ${Number(player.avg_pi).toFixed(1)} PI · ${player.games} apps`.slice(0, 100), value: player.player_name.slice(0, 100) })));
        } catch {
            return interaction.respond([]);
        }
    }
    if (!["team", "home", "away"].includes(focused.name)) return interaction.respond([]);
    const teams = await service.linkedTeams(interaction.guildId).catch(() => []);
    const query = focused.value.toLowerCase();
    return interaction.respond(teams.filter(team => team.team_name.toLowerCase().includes(query)).slice(0, 25).map(team => ({ name: team.team_name.slice(0, 100), value: team.id })));
}

module.exports = {
    commands: commands.map(command => ({ data: command.data, execute, autocomplete }))
};
