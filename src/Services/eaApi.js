// EA's public Pro Clubs endpoints are undocumented and can change without notice.
const BASE_URL = "https://proclubs.ea.com/api/fc";
const PLATFORM = Object.freeze({ CURRENT_GEN: process.env.EA_PLATFORM === "nx" ? "nx" : "common-gen5", SWITCH: "nx" });
const MATCH_TYPES = Object.freeze(["leagueMatch", "playoffMatch", "friendlyMatch"]);
const cache = new Map();

const HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: "https://www.ea.com/",
    Origin: "https://www.ea.com"
};

async function request(endpoint, params, { ttlMs = 60_000, forceRefresh = false } = {}) {
    const url = new URL(`${BASE_URL}/${endpoint}`);
    for (const [key, value] of Object.entries(params || {})) {
        if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
    const key = url.toString();
    const cached = cache.get(key);
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.data;

    let lastError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15_000);
        try {
            const response = await fetch(key, { headers: HEADERS, signal: controller.signal });
            const body = await response.text();
            if (!response.ok) {
                throw new Error(`EA returned HTTP ${response.status}${body ? `: ${body.replace(/\s+/g, " ").slice(0, 160)}` : ""}`);
            }
            let data;
            try { data = JSON.parse(body); }
            catch { throw new Error("EA returned a response that was not JSON."); }
            cache.set(key, { data, expiresAt: Date.now() + ttlMs });
            return data;
        } catch (error) {
            lastError = error;
            if (attempt === 0 && (error.name === "AbortError" || /HTTP 5\d\d/.test(error.message))) continue;
            break;
        } finally {
            clearTimeout(timeout);
        }
    }
    throw lastError || new Error("EA request failed.");
}

function asArray(value) {
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") return Object.values(value);
    return [];
}

function normalizeClubId(value) {
    const id = String(value || "").trim();
    return /^\d{1,20}$/.test(id) ? id : null;
}

function searchClubs(name, { platform = PLATFORM.CURRENT_GEN, forceRefresh = false } = {}) {
    const clubName = String(name || "").trim().slice(0, 32);
    if (!clubName) throw new Error("Enter at least one character of the club name.");
    const options = { ttlMs: 5 * 60_000, forceRefresh };
    return Promise.all([
        request("currentSeasonLeaderboard/search", { platform, clubName }, options).catch(error => ({ _error: error.message })),
        request("allTimeLeaderboard/search", { platform, clubName }, options).catch(error => ({ _error: error.message }))
    ]).then(results => {
        const found = new Map();
        const errors = [];
        for (const result of results) {
            if (result?._error) { errors.push(result._error); continue; }
            for (const row of asArray(result)) {
                const id = normalizeClubId(row.clubId ?? row.club_id ?? row.clubID ?? row.id);
                if (id) found.set(id, { ...found.get(id), ...row, clubId: id });
            }
        }
        if (!found.size && errors.length === results.length) throw new Error(errors[0]);
        return [...found.values()].sort((a, b) => Number(b.points || b.skillRating || 0) - Number(a.points || a.skillRating || 0));
    });
}

function getClubInfo(clubId, options = {}) {
    const id = normalizeClubId(clubId);
    if (!id) throw new Error("Club ID must be numeric.");
    return request("clubs/info", { platform: options.platform || PLATFORM.CURRENT_GEN, clubIds: id }, { ttlMs: 60 * 60_000, ...options });
}

function getOverallStats(clubId, options = {}) {
    const id = normalizeClubId(clubId);
    if (!id) throw new Error("Club ID must be numeric.");
    return request("clubs/overallStats", { platform: options.platform || PLATFORM.CURRENT_GEN, clubIds: id }, { ttlMs: 5 * 60_000, ...options });
}

function getPlayoffAchievements(clubId, options = {}) {
    const id = normalizeClubId(clubId);
    if (!id) throw new Error("Club ID must be numeric.");
    return request("club/playoffAchievements", { platform: options.platform || PLATFORM.CURRENT_GEN, clubId: id }, { ttlMs: 10 * 60_000, ...options });
}

function getMembersStats(clubId, options = {}) {
    const id = normalizeClubId(clubId);
    if (!id) throw new Error("Club ID must be numeric.");
    return request("members/stats", { platform: options.platform || PLATFORM.CURRENT_GEN, clubId: id }, { ttlMs: 2 * 60_000, ...options });
}

function getMembersCareer(clubId, options = {}) {
    const id = normalizeClubId(clubId);
    if (!id) throw new Error("Club ID must be numeric.");
    return request("members/career/stats", { platform: options.platform || PLATFORM.CURRENT_GEN, clubId: id }, { ttlMs: 10 * 60_000, ...options });
}

function getMatches(clubId, matchType, { platform = PLATFORM.CURRENT_GEN, limit = 10, ...options } = {}) {
    const id = normalizeClubId(clubId);
    if (!id) throw new Error("Club ID must be numeric.");
    if (!MATCH_TYPES.includes(matchType)) throw new Error("Unknown EA match type.");
    const maxResultCount = Math.max(1, Math.min(10, Number(limit) || 10));
    return request("clubs/matches", { platform, clubIds: id, matchType, maxResultCount }, { ttlMs: 60_000, ...options });
}

function getLeaderboard(kind = "current", { platform = PLATFORM.CURRENT_GEN, ...options } = {}) {
    const endpoint = kind === "all-time" ? "allTimeLeaderboard" : "currentSeasonLeaderboard";
    return request(endpoint, { platform }, { ttlMs: 5 * 60_000, ...options });
}

module.exports = {
    BASE_URL,
    PLATFORM,
    MATCH_TYPES,
    normalizeClubId,
    searchClubs,
    getClubInfo,
    getOverallStats,
    getPlayoffAchievements,
    getMembersStats,
    getMembersCareer,
    getMatches,
    getLeaderboard
};
