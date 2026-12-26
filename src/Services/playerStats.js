const db = require("../Utils/db");
const ea = require("./eaApi");

function array(value) {
    if (Array.isArray(value)) return value.map((row, index) => [String(index), row]);
    if (value && typeof value === "object") return Object.entries(value);
    return [];
}

function memberRows(response) {
    const root = response?.members || response?.players || response;
    return array(root).map(([id, row]) => ({
        id: String(row?.playerId ?? row?.playerID ?? row?.player_id ?? row?.playerid ?? row?.personaId ?? row?.id ?? id),
        name: String(row?.playername ?? row?.playerName ?? row?.gamertag ?? row?.name ?? id),
        row: row || {}
    }));
}

function findMember(response, gamertag) {
    const query = String(gamertag || "").trim().toLowerCase();
    return memberRows(response).find(member => member.name.trim().toLowerCase() === query) || null;
}

async function linkedTeams(guildId) {
    return db.all(`SELECT l.*, t.team_name, t.ea_club_id, t.platform
                   FROM league_player_links l JOIN league_teams t ON t.id=l.team_id
                   WHERE l.guild_id=? AND t.active=1 ORDER BY t.team_name COLLATE NOCASE`, [guildId]);
}

async function getLink(guildId, discordId, teamId = null) {
    if (teamId) return db.get(`SELECT l.*,t.team_name,t.ea_club_id,t.platform FROM league_player_links l JOIN league_teams t ON t.id=l.team_id WHERE l.guild_id=? AND l.discord_id=? AND l.team_id=? AND t.active=1`, [guildId, discordId, teamId]);
    return db.get(`SELECT l.*,t.team_name,t.ea_club_id,t.platform FROM league_player_links l JOIN league_teams t ON t.id=l.team_id WHERE l.guild_id=? AND l.discord_id=? AND t.active=1 ORDER BY l.linked_at DESC LIMIT 1`, [guildId, discordId]);
}

async function linkPlayer(guildId, discordId, team, gamertag) {
    const options = { platform: team.platform };
    const current = await ea.getMembersStats(team.ea_club_id, options).catch(() => null);
    const member = findMember(current, gamertag) || findMember(await ea.getMembersCareer(team.ea_club_id, options), gamertag);
    if (!member) throw new Error(`Could not find **${gamertag}** in ${team.team_name}'s current EA squad. Check the gamertag and selected team.`);
    await db.run(`INSERT INTO league_player_links (guild_id, discord_id, team_id, ea_player_id, player_name, linked_at)
                  VALUES (?, ?, ?, ?, ?, ?)
                  ON CONFLICT (guild_id, discord_id, team_id) DO UPDATE SET ea_player_id=excluded.ea_player_id, player_name=excluded.player_name, linked_at=excluded.linked_at`,
        [guildId, discordId, team.id, member.id, member.name, Date.now()]);
    return { ...member, teamName: team.team_name };
}

async function unlinkPlayer(guildId, discordId, teamId) {
    return db.run("DELETE FROM league_player_links WHERE guild_id=? AND discord_id=? AND team_id=?", [guildId, discordId, teamId]);
}

function num(row, keys) {
    for (const key of keys) {
        if (row?.[key] !== undefined && Number.isFinite(Number(row[key]))) return Number(row[key]);
    }
    const wanted = new Set(keys.map(key => key.toLowerCase().replace(/[^a-z0-9]/g, "")));
    for (const [key, value] of Object.entries(row || {})) {
        if (wanted.has(key.toLowerCase().replace(/[^a-z0-9]/g, "")) && Number.isFinite(Number(value))) return Number(value);
    }
    return 0;
}

function clubCareerRow(response, link) {
    const exactId = memberRows(response).find(member => member.id === String(link.ea_player_id));
    if (exactId) return exactId.row;
    const exactName = findMember(response, link.player_name);
    return exactName?.row || null;
}

async function clubCareer(link) {
    const response = await ea.getMembersCareer(link.ea_club_id, { platform: link.platform });
    const row = clubCareerRow(response, link);
    if (!row) return null;
    const appearances = num(row, ["gamesPlayed", "appearances", "apps", "matches", "games"]);
    const goals = num(row, ["goals", "goalsScored"]);
    const assists = num(row, ["assists"]);
    const rating = num(row, ["ratingAve", "averageRating", "averageMatchRating", "rating"]);
    return { appearances, goals, assists, rating, raw: row };
}

async function leagueCareer(guildId, link, seasonOnly = false) {
    const active = seasonOnly ? await db.get("SELECT id,name FROM league_seasons WHERE guild_id=? AND status='active' ORDER BY id DESC LIMIT 1", [guildId]) : null;
    if (seasonOnly && !active) return { seasonName: null, games: 0 };
    const params = [link.team_id, link.ea_player_id];
    const seasonClause = seasonOnly ? "AND f.season_id=?" : "";
    if (seasonOnly) params.push(active.id);
    const row = await db.get(`SELECT COUNT(*) AS games, SUM(COALESCE(json_extract(s.stats_json,'$.goals'),0)) AS goals,
                                    SUM(COALESCE(json_extract(s.stats_json,'$.assists'),0)) AS assists,
                                    SUM(COALESCE(json_extract(s.stats_json,'$.saves'),0)) AS saves,
                                    SUM(COALESCE(json_extract(s.stats_json,'$.passes'),0)) AS passes,
                                    SUM(COALESCE(json_extract(s.stats_json,'$.passAttempts'),0)) AS pass_attempts,
                                    SUM(COALESCE(json_extract(s.stats_json,'$.tackles'),0)) AS tackles,
                                    SUM(COALESCE(json_extract(s.stats_json,'$.tackleAttempts'),0)) AS tackle_attempts,
                                    SUM(COALESCE(json_extract(s.stats_json,'$.interceptions'),0)) AS interceptions,
                                    SUM(COALESCE(json_extract(s.stats_json,'$.minutes'),s.minutes,0)) AS minutes,
                                    AVG(s.performance_index) AS avg_pi,
                                    AVG(NULLIF(json_extract(s.stats_json,'$.rating'),0)) AS avg_rating
                             FROM league_match_stats s JOIN league_fixtures f ON f.id=s.fixture_id
                             JOIN league_seasons season ON season.id=f.season_id
                             WHERE season.guild_id=? AND s.team_id=? AND s.ea_player_id=? AND f.status='played' ${seasonClause}`,
        [guildId, ...params]);
    const passAttempts = Number(row?.pass_attempts || 0);
    const tackleAttempts = Number(row?.tackle_attempts || 0);
    return {
        seasonName: active?.name || null,
        games: Number(row?.games || 0), goals: Number(row?.goals || 0), assists: Number(row?.assists || 0),
        saves: Number(row?.saves || 0), passes: Number(row?.passes || 0), passAttempts,
        passAccuracy: passAttempts ? Math.round(Number(row.passes || 0) / passAttempts * 100) : null,
        tackles: Number(row?.tackles || 0), tackleAttempts,
        tackleSuccess: tackleAttempts ? Math.round(Number(row.tackles || 0) / tackleAttempts * 100) : null,
        interceptions: Number(row?.interceptions || 0), minutes: Math.round(Number(row?.minutes || 0)),
        pi: row?.avg_pi == null ? null : Number(row.avg_pi), rating: row?.avg_rating == null ? null : Number(row.avg_rating)
    };
}

async function teamLeagueStats(guildId, teamId, seasonOnly = false) {
    const active = seasonOnly ? await db.get("SELECT id,name FROM league_seasons WHERE guild_id=? AND status='active' ORDER BY id DESC LIMIT 1", [guildId]) : null;
    if (seasonOnly && !active) return { games: 0 };
    const seasonClause = seasonOnly ? "AND f.season_id=?" : "";
    const params = seasonOnly ? [guildId, teamId, active.id, teamId, active.id] : [guildId, teamId, teamId];
    const rows = await db.all(`SELECT f.home_team_id,f.away_team_id,f.home_score,f.away_score
                               FROM league_fixtures f JOIN league_seasons s ON s.id=f.season_id
                               WHERE s.guild_id=? AND f.status='played' AND (f.home_team_id=? OR f.away_team_id=?) ${seasonClause}`,
        seasonOnly ? [guildId, teamId, teamId, active.id] : params);
    let wins = 0, draws = 0, losses = 0, goalsFor = 0, goalsAgainst = 0;
    for (const row of rows) {
        const home = row.home_team_id === teamId;
        const own = Number(home ? row.home_score : row.away_score) || 0;
        const against = Number(home ? row.away_score : row.home_score) || 0;
        goalsFor += own; goalsAgainst += against;
        if (own > against) wins += 1; else if (own < against) losses += 1; else draws += 1;
    }
    return { games: rows.length, wins, draws, losses, goalsFor, goalsAgainst, points: wins * 3 + draws, seasonName: active?.name || null };
}

module.exports = { linkedTeams, getLink, linkPlayer, unlinkPlayer, clubCareer, leagueCareer, teamLeagueStats, memberRows };
