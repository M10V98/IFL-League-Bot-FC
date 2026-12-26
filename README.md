# IFL League Bot

This is a separate Discord bot and database for running the IFL league. It uses patterns and the EA API layer from the FC Valenza bot, but keeps the league's clubs, fixtures, results, contracts, awards and moderation cases isolated.

## Commands

All command results are private by default. The live table and approved awards are posted publicly to the channels selected by a league manager.

- `/league teams search|link|list|overview|squad|career` — find EA clubs, link participating teams, and inspect club/player data.
- `/league season create|list` — create and review seasons.
- `/league fixtures add|list|sync|cancel` — schedule fixtures and reconcile results with both linked clubs' EA match feeds. The bot polls every five minutes.
- `/league table show|channel|announcements|refresh` — view the table privately, select the public table and awards channels, or manually sync and post the table.
- `/league awards leaders|suggest|edit|approve|publish` — review PI leaders, create an editable 4-2-3-1 weekly squad, adjust slots, approve it and publish it.
- `/league transfers sign|move|release|contracts` — keep a contract register and transfer history.
- `/league mod warn|timeout|kick|ban|purge|cases` — permission-checked moderation with persistent case records.

Club and fixture team fields autocomplete from the linked-team list. Award slots can be edited using an exact EA gamertag from the eligible weekly candidate list.

## Weekly award rules

Weekly candidates need at least five appearances across at least two session dates. Weekly PI uses 80% mean PI and 20% minimum-match PI to reward consistency. Matches shorter than 15 minutes are omitted from player PI. EA-reported DNF 3-0 friendly outcomes are reconstructed from available scorer stats; ordinary 3-0 results are left as reported.

## Local setup

1. Copy `.env.example` to `.env` and set the bot token, client ID and test guild ID.
2. Run `npm install` with Node.js 20 or newer.
3. Run `npm run deploy:commands` to register the grouped command menu.
4. Run `npm start`.

## Railway

Set `TOKEN` and `CLIENT_ID=1586448841857573106`. Set `GUILD_ID=1507074433922371806` while testing. Mount a persistent volume at `/data`, and set `DATABASE_PATH=/data/league.sqlite`. Deploying the GitHub `main` branch updates the running bot; use `railway run npm run deploy:commands` to refresh Discord's slash-command menu.

The bot needs View Channels and Send Messages to publish the table/awards. For moderation commands, grant the bot Moderate Members, Manage Messages, Kick Members and Ban Members. Command users also need the corresponding Discord permission; league setup and edits require Manage Server.

## EA API notes

EA Pro Clubs endpoints are community-documented and can change. The route wrappers follow the [community endpoint reference](https://github.com/alex-jordan547/proclubs-sdk/blob/main/docs/reference/ea-endpoints.mdx), with request caching, timeouts and bounded retries. Fixture confirmation only accepts an EA match containing both scheduled clubs near the fixture time; it does not accept unrelated club results.
