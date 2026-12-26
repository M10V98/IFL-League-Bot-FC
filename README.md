# IFL League Bot

This is a separate Discord bot and database for running the IFL league. It uses patterns and the EA API layer from the FC Valenza bot, but keeps the league's clubs, fixtures, results, contracts, awards and moderation cases isolated.

## Commands

Commands are split into purpose-based top-level menus. Player stats, manager setup, and moderation replies are private embeds. Confirmed results and transfer notices are posted in the action channel. The live table and approved awards are posted to their configured public channels.

- `/staff teams search|link|list|overview|squad|career|stats` — find and link EA clubs, view player/club data, or compare EA club overall with league results.
- `/staff season create|list`, `/staff channels table|awards`, `/staff transfers sign|move|release|contracts` — manage the competition and rosters.
- `/players link|unlink|stats|leaders` — link your own Discord account to an EA gamertag, view club career totals and league-only stats, and browse league PI leaders.
- `/competition table show|refresh` and `/competition awards leaders|suggest|edit|approve|publish` — view standings and manage the editable weekly 4-2-3-1 awards.
- `/fixtures add|list|sync|cancel` — schedule fixtures and reconcile results with both linked clubs' EA match feeds. The bot polls every five minutes.
- `/moderation warn|timeout|kick|ban|purge|cases` — permission-checked moderation with private replies and persistent case records.

Team fields, player gamertags and award candidates autocomplete from the league team/EA roster data.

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
