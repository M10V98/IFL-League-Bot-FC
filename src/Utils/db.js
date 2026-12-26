const sqlite3 = require("sqlite3").verbose();
const fs = require("node:fs");
const path = require("node:path");

const databasePath = process.env.DATABASE_PATH || path.join(__dirname, "../../data/league.sqlite");
fs.mkdirSync(path.dirname(databasePath), { recursive: true });
const db = new sqlite3.Database(databasePath);

function run(sql, params = []) {
    return new Promise((resolve, reject) => db.run(sql, params, function (error) {
        if (error) reject(error); else resolve({ changes: this.changes, lastID: this.lastID });
    }));
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => db.get(sql, params, (error, row) => error ? reject(error) : resolve(row || null)));
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows || [])));
}

async function ensureColumn(table, column, definition) {
    const columns = await all(`PRAGMA table_info(${table})`);
    if (!columns.some(row => row.name === column)) {
        await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
}

async function init() {
    await run("PRAGMA journal_mode = WAL");
    await run("PRAGMA foreign_keys = ON");
    await run(`CREATE TABLE IF NOT EXISTS league_teams (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        team_name TEXT NOT NULL,
        ea_club_id TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'common-gen5',
        crest_url TEXT,
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        UNIQUE (guild_id, ea_club_id)
    )`);
    await run(`CREATE TABLE IF NOT EXISTS league_seasons (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        name TEXT NOT NULL,
        starts_at INTEGER,
        ends_at INTEGER,
        status TEXT NOT NULL DEFAULT 'setup',
        created_at INTEGER NOT NULL
    )`);
    await run(`CREATE TABLE IF NOT EXISTS league_fixtures (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        season_id INTEGER NOT NULL REFERENCES league_seasons(id),
        round_number INTEGER,
        home_team_id INTEGER NOT NULL REFERENCES league_teams(id),
        away_team_id INTEGER NOT NULL REFERENCES league_teams(id),
        scheduled_at INTEGER,
        status TEXT NOT NULL DEFAULT 'scheduled',
        ea_match_id TEXT,
        ea_match_type TEXT,
        home_score INTEGER,
        away_score INTEGER,
        confirmed_at INTEGER,
        UNIQUE (season_id, home_team_id, away_team_id, round_number)
    )`);
    await run(`CREATE TABLE IF NOT EXISTS league_match_stats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fixture_id INTEGER NOT NULL REFERENCES league_fixtures(id),
        team_id INTEGER NOT NULL REFERENCES league_teams(id),
        ea_player_id TEXT NOT NULL,
        player_name TEXT NOT NULL,
        position TEXT,
        minutes REAL,
        stats_json TEXT NOT NULL,
        performance_index REAL,
        synced_at INTEGER NOT NULL,
        UNIQUE (fixture_id, team_id, ea_player_id)
    )`);
    await run(`CREATE TABLE IF NOT EXISTS league_player_links (
        guild_id TEXT NOT NULL,
        discord_id TEXT NOT NULL,
        team_id INTEGER NOT NULL REFERENCES league_teams(id),
        ea_player_id TEXT NOT NULL,
        player_name TEXT NOT NULL,
        linked_at INTEGER NOT NULL,
        PRIMARY KEY (guild_id, discord_id, team_id),
        UNIQUE (guild_id, team_id, ea_player_id)
    )`);
    await run(`CREATE TABLE IF NOT EXISTS league_awards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        season_id INTEGER NOT NULL REFERENCES league_seasons(id),
        week_start INTEGER NOT NULL,
        award_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'suggested',
        suggestions_json TEXT NOT NULL,
        final_json TEXT,
        edited_by TEXT,
        published_at INTEGER,
        UNIQUE (season_id, week_start, award_type)
    )`);
    await run(`CREATE TABLE IF NOT EXISTS player_contracts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        season_id INTEGER NOT NULL REFERENCES league_seasons(id),
        team_id INTEGER NOT NULL REFERENCES league_teams(id),
        ea_player_id TEXT NOT NULL,
        player_name TEXT NOT NULL,
        starts_at INTEGER NOT NULL,
        ends_at INTEGER,
        status TEXT NOT NULL DEFAULT 'active',
        released_at INTEGER,
        created_by TEXT NOT NULL
    )`);
    await run(`CREATE TABLE IF NOT EXISTS league_transfers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        season_id INTEGER NOT NULL REFERENCES league_seasons(id),
        ea_player_id TEXT NOT NULL,
        player_name TEXT NOT NULL,
        from_team_id INTEGER REFERENCES league_teams(id),
        to_team_id INTEGER REFERENCES league_teams(id),
        transfer_type TEXT NOT NULL,
        effective_at INTEGER NOT NULL,
        approved_by TEXT NOT NULL,
        notes TEXT
    )`);
    await run(`CREATE TABLE IF NOT EXISTS league_cases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guild_id TEXT NOT NULL,
        case_number INTEGER NOT NULL,
        subject_id TEXT NOT NULL,
        moderator_id TEXT NOT NULL,
        action TEXT NOT NULL,
        reason TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        active INTEGER NOT NULL DEFAULT 1,
        UNIQUE (guild_id, case_number)
    )`);
    await run(`CREATE TABLE IF NOT EXISTS league_settings (
        guild_id TEXT PRIMARY KEY,
        table_channel_id TEXT,
        table_message_id TEXT,
        announcements_channel_id TEXT,
        staff_role_id TEXT,
        updated_at INTEGER NOT NULL
    )`);
    await run("CREATE INDEX IF NOT EXISTS idx_league_fixtures_season_status ON league_fixtures (season_id, status, scheduled_at)");
    await run("CREATE INDEX IF NOT EXISTS idx_league_stats_player ON league_match_stats (team_id, ea_player_id, synced_at)");
    await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_league_fixtures_ea_match ON league_fixtures (season_id, ea_match_id) WHERE ea_match_id IS NOT NULL");
    await ensureColumn("league_fixtures", "ea_match_type", "TEXT");
    await ensureColumn("league_settings", "table_message_id", "TEXT");
}

module.exports = { db, run, get, all, init };
