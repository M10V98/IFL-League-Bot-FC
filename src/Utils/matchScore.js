function playerGoals(players) {
    return Object.values(players || {}).reduce((sum, player) => sum + Math.max(0, Number(player?.goals) || 0), 0);
}

function matchDurationSeconds(match) {
    const seconds = Object.values(match?.players || {}).flatMap(roster =>
        Object.values(roster || {}).map(player => Number(player?.secondsPlayed))
    ).filter(value => Number.isFinite(value) && value > 0);
    return seconds.length ? Math.max(...seconds) : null;
}

function isEligiblePiMatch(match, minimumMinutes = 15) {
    const duration = matchDurationSeconds(match);
    return duration === null || duration >= minimumMinutes * 60;
}

function normalizeFriendlyScore(match, clubId) {
    if (!/friendly/i.test(String(match?.matchType || ""))) return match;
    const ownId = String(clubId);
    const opponentId = Object.keys(match?.clubs || {}).find(id => id !== ownId);
    if (!opponentId) return match;
    const own = match.clubs[ownId];
    const opp = match.clubs[opponentId];
    const isDnf = value => value?.winnerByDnf === true || value?.winnerbydnf === true || value?.winnerByDnf === 1 || value?.winnerbydnf === 1;
    const isThreeNil = (Number(own?.goals) === 3 && Number(opp?.goals) === 0) || (Number(own?.goals) === 0 && Number(opp?.goals) === 3);
    if (!isThreeNil || (!isDnf(own) && !isDnf(opp))) return match;
    const ownGoals = playerGoals(match.players?.[ownId]);
    const opponentGoals = playerGoals(match.players?.[opponentId]);
    return {
        ...match,
        clubs: {
            ...match.clubs,
            [ownId]: { ...own, goals: ownGoals },
            [opponentId]: { ...opp, goals: opponentGoals }
        },
        scoreCorrection: { original: [Number(own.goals), Number(opp.goals)], reconstructed: [ownGoals, opponentGoals] }
    };
}

module.exports = { matchDurationSeconds, isEligiblePiMatch, normalizeFriendlyScore };
