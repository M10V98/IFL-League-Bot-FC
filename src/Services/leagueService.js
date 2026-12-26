const { EmbedBuilder } = require("discord.js");
const db = require("../Utils/db");
const ea = require("./eaApi");
const { isEligiblePiMatch, normalizeFriendlyScore } = require("../Utils/matchScore");

const MATCH_TYPES = ["leagueMatch", "playoffMatch", "friendlyMatch"];
const SYNC_WINDOW_MS = 48 * 60 * 60 * 1000;

function finite(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function readStat(stats, keys, fallback = 0) {
    if (!stats || typeof stats !== "object") return fallback;
    const normal = value => String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
    for (const key of keys) {
        if (stats[key] !== undefined) return finite(stats[key], fallback);
    }
    const wanted = new Set(keys.map(normal));
    for (const [key, value] of Object.entries(stats)) {
        if (wanted.has(normal(key))) return finite(value, fallback);
    }
    return fallback;
}

function positionGroup(position) {
    const value = String(position || "").toUpperCase();
    if (/GK|KEEP/.test(value)) return "GK";
    if (/CB|LB|RB|LWB|RWB|DEF/.test(value)) return "DEF";
    if (/ST|CF|LW|RW|LAM|RAM|ATT|FOR/.test(value)) return "ATT";
    return "MID";
}

function playerName(player, fallback) {
    return String(player?.playername || player?.playerName || player?.name || player?.gamertag || fallback);
}

function playerPi(stats, position, cleanSheet = false) {
    const group = positionGroup(position);
    const rating = readStat(stats, ["rating", "matchRating", "averageRating", "ratingAve"], 6);
    const goals = readStat(stats, ["goals", "goal"]);
    const assists = readStat(stats, ["assists", "assist"]);
    const tackles = readStat(stats, ["tackles", "tackle"]);
    const tackleAttempts = readStat(stats, ["tackleAttempts", "tacklesAttempted", "totalTackles"]);
    const interceptions = readStat(stats, ["interceptions", "interception"]);
    const saves = readStat(stats, ["saves", "savesMade", "goalkeeperSaves"]);
    const passes = readStat(stats, ["passesMade", "successfulPasses", "passesCompleted"]);
    const passAttempts = readStat(stats, ["passesAttempted", "passAttempts", "totalPasses"], passes);
    const passPct = passAttempts > 0 ? Math.min(1, Math.max(0, passes / passAttempts)) : 0;
    const tacklePct = tackleAttempts > 0 ? Math.min(1, Math.max(0, tackles / tackleAttempts)) : 0;
    const isCB = /CB|CENTRE.?BACK|CENTER.?BACK/.test(String(position || "").toUpperCase());
    const isFullback = /LB|RB|LWB|RWB|FULL.?BACK/.test(String(position || "").toUpperCase());
    const isHolding = /CDM|DEFENSIVE.?MID/.test(String(position || "").toUpperCase());
    const isCentral = /(^|\b)CM(\b|$)|CENTRAL.?MID/.test(String(position || "").toUpperCase());
    const isAttacking = /CAM|LAM|RAM|ATTACKING.?MID/.test(String(position || "").toUpperCase());
    const isWide = /LM|RM|LW|RW|LAM|RAM|WINGER|WIDE/.test(String(position || "").toUpperCase());
    const isForward = /ST|CF|STRIKER|FORWARD/.test(String(position || "").toUpperCase());
    const goalWeight = group === "GK" ? 0.35 : isCB ? 0.85 : isFullback ? 1.05 : isHolding ? 1.2 : isCentral ? 1.4 : isAttacking ? 1.6 : isWide ? 1.75 : isForward ? 1.9 : 1.35;
    const assistWeight = group === "GK" ? 0.7 : isCB ? 1.2 : isFullback ? 1.4 : isHolding ? 1.6 : isCentral ? 1.8 : isAttacking || isWide ? 1.95 : isForward ? 1.75 : 1.55;
    const contribution = goals * goalWeight + assists * assistWeight;
    const passingWeight = group === "GK" ? 0.9 : isCB ? 2.2 : isFullback ? 2.25 : isHolding ? 2.6 : isCentral ? 2.5 : isAttacking ? 2.7 : isWide ? 2.2 : isForward ? 1.5 : 2;
    const tacklingWeight = group === "GK" ? 0.2 : isCB ? 1.8 : isFullback ? 1.6 : isHolding ? 1.6 : isCentral ? 1.25 : isAttacking ? 0.75 : isWide ? 0.55 : isForward ? 0.3 : 1;
    const passingScore = passPct * Math.min(1, passAttempts / 10) * passingWeight;
    const tackleScore = tacklePct * Math.min(1, tackleAttempts / 3) * tacklingWeight;
    let roleScore;
    if (group === "GK") roleScore = saves * 1.3 + rating * 2 + (cleanSheet ? 4 : 0) + contribution * 0.25;
    else if (group === "DEF") roleScore = tackles * 0.45 + interceptions * 0.5 + (cleanSheet ? 3 : 0) + rating * 2 + contribution * 0.5;
    else if (isAttacking || (group === "ATT" && isWide)) roleScore = contribution * 1.45 + readStat(stats, ["dribbles", "completedDribbles"]) * 0.16 + tackles * 0.12 + interceptions * 0.12 + rating * 2.15;
    else if (group === "ATT") roleScore = contribution * 1.65 + readStat(stats, ["dribbles", "completedDribbles"]) * 0.12 + rating * 1.6;
    else roleScore = contribution * 1.2 + tackles * 0.22 + interceptions * 0.2 + readStat(stats, ["dribbles", "completedDribbles"]) * 0.08 + rating * 1.8;
    const pi = Math.max(0, Math.min(100, 55 + roleScore * 1.6 + passingScore + tackleScore));
    return { pi: Math.round(pi * 10) / 10, rating, goals, assists, tackles, tackleAttempts, interceptions, saves, passes, passAttempts, passAccuracy: Math.round(passPct * 100), tackleSuccess: Math.round(tacklePct * 100) };
}

async function activeSeason(guildId) {
    return db.get("SELECT * FROM league_seasons WHERE guild_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1", [guildId]);
}

async function createSeason(guildId, name, startsAt = null, endsAt = null) {
    await db.run("UPDATE league_seasons SET status = 'archived' WHERE guild_id = ? AND status = 'active'", [guildId]);
    const result = await db.run(
        "INSERT INTO league_seasons (guild_id, name, starts_at, ends_at, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)",
        [guildId, name.trim().slice(0, 80), startsAt, endsAt, Date.now()]
    );
    return db.get("SELECT * FROM league_seasons WHERE id = ?", [result.lastID]);
}

async function listSeasons(guildId) {
    return db.all("SELECT * FROM league_seasons WHERE guild_id = ? ORDER BY id DESC", [guildId]);
}

async function linkedTeams(guildId) {
    return db.all("SELECT * FROM league_teams WHERE guild_id = ? AND active = 1 ORDER BY team_name COLLATE NOCASE", [guildId]);
}

async function createFixture(guildId, homeId, awayId, kickoffAt, roundNumber = null) {
    if (String(homeId) === String(awayId)) throw new Error("Choose two different teams.");
    const season = await activeSeason(guildId);
    if (!season) throw new Error("Create an active season first with `/league seasons create`.");
    const teams = await linkedTeams(guildId);
    const home = teams.find(team => String(team.id) === String(homeId));
    const away = teams.find(team => String(team.id) === String(awayId));
    if (!home || !away) throw new Error("Choose two linked teams from the suggestions.");
    const result = await db.run(
        `INSERT INTO league_fixtures (season_id, round_number, home_team_id, away_team_id, scheduled_at, status)
         VALUES (?, ?, ?, ?, ?, 'scheduled')`,
        [season.id, roundNumber || null, home.id, away.id, kickoffAt]
    );
    return db.get("SELECT * FROM league_fixtures WHERE id = ?", [result.lastID]);
}

async function fixtures(guildId, status = null) {
    const season = await activeSeason(guildId);
    if (!season) return [];
    const params = [season.id];
    const statusSql = status ? "AND f.status = ?" : "";
    if (status) params.push(status);
    return db.all(
        `SELECT f.*, h.team_name AS home_name, h.ea_club_id AS home_ea_id, h.platform AS home_platform,
                a.team_name AS away_name, a.ea_club_id AS away_ea_id, a.platform AS away_platform
         FROM league_fixtures f JOIN league_teams h ON h.id = f.home_team_id
         JOIN league_teams a ON a.id = f.away_team_id
         WHERE f.season_id = ? ${statusSql} ORDER BY f.scheduled_at ASC`, params
    );
}

async function cancelFixture(guildId, fixtureId) {
    const season = await activeSeason(guildId);
    if (!season) return 0;
    return db.run("DELETE FROM league_fixtures WHERE id = ? AND season_id = ? AND status = 'scheduled'", [fixtureId, season.id]);
}

function matchClubRow(match, id) {
    const key = Object.keys(match?.clubs || {}).find(clubId => clubId === String(id) || String(match.clubs[clubId]?.clubId || match.clubs[clubId]?.clubid || "") === String(id));
    return key ? match.clubs[key] : null;
}

function matchOpponentId(match, id) {
    const ownKey = Object.keys(match?.clubs || {}).find(clubId => clubId === String(id) || String(match.clubs[clubId]?.clubId || match.clubs[clubId]?.clubid || "") === String(id));
    return Object.keys(match?.clubs || {}).find(clubId => clubId !== ownKey) || null;
}

function matchPairMatches(match, home, away) {
    return Boolean(matchClubRow(match, home) && matchClubRow(match, away));
}

async function recentMatches(team) {
    const result = await Promise.all(MATCH_TYPES.map(async type => {
        const matches = await ea.getMatches(team.ea_club_id, type, { platform: team.platform, limit: 10 });
        const rows = Array.isArray(matches) ? matches : matches && typeof matches === "object" ? Object.values(matches) : [];
        return rows.map(match => ({ ...match, matchType: type }));
    }));
    return result.flat();
}

function timestampMs(value) {
    const timestamp = finite(value);
    if (!timestamp) return 0;
    return timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
}

async function savePlayerStats(fixture, match, home, away) {
    if (!isEligiblePiMatch(match, 15)) return 0;
    let saved = 0;
    for (const team of [home, away]) {
        const clubKey = Object.keys(match.players || {}).find(id => id === String(team.ea_club_id));
        const roster = clubKey ? match.players[clubKey] : null;
        if (!roster || typeof roster !== "object") continue;
        const club = matchClubRow(match, team.ea_club_id);
        const cleanSheet = finite(club?.goals) === 0;
        for (const [eaPlayerId, raw] of Object.entries(roster)) {
            if (!raw || typeof raw !== "object") continue;
            const position = String(raw.position || raw.pos || raw.positionName || "");
            const normalized = playerPi(raw, position, cleanSheet);
            const minutes = raw.secondsPlayed != null ? finite(raw.secondsPlayed) / 60 : finite(raw.minutes);
            const canonical = { ...raw, ...normalized, position };
            await db.run(
                `INSERT INTO league_match_stats (fixture_id, team_id, ea_player_id, player_name, position, minutes, stats_json, performance_index, synced_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT (fixture_id, team_id, ea_player_id) DO UPDATE SET player_name=excluded.player_name, position=excluded.position, minutes=excluded.minutes, stats_json=excluded.stats_json, performance_index=excluded.performance_index, synced_at=excluded.synced_at`,
                [fixture.id, team.id, String(eaPlayerId), playerName(raw, eaPlayerId), position, minutes, JSON.stringify(canonical), normalized.pi, Date.now()]
            );
            saved += 1;
        }
    }
    return saved;
}

async function syncFixtures(guildId) {
    const scheduled = await fixtures(guildId, "scheduled");
    if (!scheduled.length) return { updated: 0, playerRows: 0, errors: 0, results: [] };
    const relevantIds = new Set(scheduled.flatMap(row => [row.home_team_id, row.away_team_id]));
    const allTeams = await linkedTeams(guildId);
    const teams = allTeams.filter(team => relevantIds.has(team.id));
    const matchesByTeam = new Map();
    let errors = 0;
    await Promise.all(teams.map(async team => {
        try { matchesByTeam.set(team.id, await recentMatches(team)); }
        catch (error) { errors += 1; console.warn(`EA match sync failed for ${team.team_name}: ${error.message}`); }
    }));
    let updated = 0;
    let playerRows = 0;
    const confirmed = [];
    const alreadyUsed = new Set((await db.all("SELECT ea_match_id FROM league_fixtures WHERE season_id = (SELECT id FROM league_seasons WHERE guild_id = ? AND status='active' ORDER BY id DESC LIMIT 1) AND ea_match_id IS NOT NULL", [guildId])).map(row => String(row.ea_match_id)));
    for (const fixture of scheduled) {
        const candidates = [...(matchesByTeam.get(fixture.home_team_id) || []), ...(matchesByTeam.get(fixture.away_team_id) || [])]
            .filter(match => (match.matchId || match.match_id) && !alreadyUsed.has(String(match.matchId || match.match_id)) && matchPairMatches(match, fixture.home_ea_id, fixture.away_ea_id) && Math.abs(timestampMs(match.timestamp) - finite(fixture.scheduled_at)) <= SYNC_WINDOW_MS)
            .sort((a, b) => Math.abs(timestampMs(a.timestamp) - fixture.scheduled_at) - Math.abs(timestampMs(b.timestamp) - fixture.scheduled_at));
        const raw = candidates[0];
        if (!raw) continue;
        const match = normalizeFriendlyScore(raw, fixture.home_ea_id);
        const homeClub = matchClubRow(match, fixture.home_ea_id);
        const awayClub = matchClubRow(match, fixture.away_ea_id);
        if (!homeClub || !awayClub) continue;
        const homeScore = finite(homeClub.goals);
        const awayScore = finite(awayClub.goals);
        const result = await db.run(
            `UPDATE league_fixtures SET status = 'played', ea_match_id = ?, ea_match_type = ?, home_score = ?, away_score = ?, confirmed_at = ?
             WHERE id = ? AND status = 'scheduled'`,
            [String(raw.matchId || raw.match_id), raw.matchType, homeScore, awayScore, Date.now(), fixture.id]
        );
        if (!result.changes) continue;
        updated += 1;
        const confirmedMatchId = String(raw.matchId || raw.match_id);
        alreadyUsed.add(confirmedMatchId);
        confirmed.push({ fixtureId: fixture.id, home: fixture.home_name, away: fixture.away_name, homeScore, awayScore, matchId: confirmedMatchId, matchType: raw.matchType, timestamp: timestampMs(raw.timestamp) });
        playerRows += await savePlayerStats(fixture, match, teams.find(team => team.id === fixture.home_team_id), teams.find(team => team.id === fixture.away_team_id));
    }
    return { updated, playerRows, errors, results: confirmed };
}

async function standings(guildId) {
    const season = await activeSeason(guildId);
    if (!season) return [];
    const teams = await linkedTeams(guildId);
    const table = new Map(teams.map(team => [team.id, { teamId: team.id, name: team.team_name, played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, points: 0 }]));
    const results = await db.all("SELECT home_team_id, away_team_id, home_score, away_score FROM league_fixtures WHERE season_id = ? AND status = 'played'", [season.id]);
    for (const match of results) {
        const home = table.get(match.home_team_id);
        const away = table.get(match.away_team_id);
        if (!home || !away) continue;
        const hg = finite(match.home_score), ag = finite(match.away_score);
        home.played++; away.played++; home.goalsFor += hg; home.goalsAgainst += ag; away.goalsFor += ag; away.goalsAgainst += hg;
        if (hg > ag) { home.wins++; away.losses++; home.points += 3; }
        else if (hg < ag) { away.wins++; home.losses++; away.points += 3; }
        else { home.draws++; away.draws++; home.points++; away.points++; }
    }
    return [...table.values()].sort((a, b) => b.points - a.points || (b.goalsFor - b.goalsAgainst) - (a.goalsFor - a.goalsAgainst) || b.goalsFor - a.goalsFor || a.name.localeCompare(b.name));
}

function tableEmbed(rows, seasonName) {
    const lines = rows.map((row, i) => `${String(i + 1).padStart(2, "0")}  **${row.name}**  ${row.played}  ${row.wins}  ${row.draws}  ${row.losses}  ${row.goalsFor}:${row.goalsAgainst}  **${row.points}**`);
    return new EmbedBuilder().setColor(0x25c8f4).setTitle(`IFL · ${seasonName || "League Table"}`).setDescription([
        "`POS  TEAM                      P   W   D   L   GF:GA   PTS`",
        lines.length ? lines.join("\n") : "No teams are linked yet."
    ].join("\n").slice(0, 4000)).setFooter({ text: "Results confirmed from linked EA club match data · 3 points for a win" }).setTimestamp();
}

async function publishTable(client, guildId) {
    const settings = await db.get("SELECT table_channel_id, table_message_id FROM league_settings WHERE guild_id = ?", [guildId]);
    if (!settings?.table_channel_id) return { posted: false, reason: "table channel not set" };
    const season = await activeSeason(guildId);
    const rows = await standings(guildId);
    const channel = await client.channels.fetch(settings.table_channel_id).catch(() => null);
    if (!channel?.send) return { posted: false, reason: "table channel unavailable" };
    const payload = { embeds: [tableEmbed(rows, season?.name)] };
    let message = settings.table_message_id ? await channel.messages.fetch(settings.table_message_id).catch(() => null) : null;
    if (message) await message.edit(payload);
    else {
        message = await channel.send(payload);
        await db.run("UPDATE league_settings SET table_message_id = ?, updated_at = ? WHERE guild_id = ?", [message.id, Date.now(), guildId]);
    }
    return { posted: true, rows: rows.length };
}

async function setTableChannel(guildId, channelId) {
    await db.run(
        `INSERT INTO league_settings (guild_id, table_channel_id, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (guild_id) DO UPDATE SET table_channel_id=excluded.table_channel_id, table_message_id=NULL, updated_at=excluded.updated_at`,
        [guildId, channelId, Date.now()]
    );
}

module.exports = { activeSeason, createSeason, listSeasons, linkedTeams, createFixture, fixtures, cancelFixture, syncFixtures, standings, tableEmbed, publishTable, setTableChannel, playerPi, positionGroup };
