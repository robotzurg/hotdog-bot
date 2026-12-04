// Archipelago player configuration.
// PLAYER_SLOTS is the authoritative list used by commands - update it when slots change.
// PLAYERS drives prefix-based helpers (getPlayerForSlot, getSlotsForPlayer).

const PLAYER_SLOTS = {
    'Aria':   ['AriaPortal'],
    'Av':     ['AvBugsBunny', 'AvCowtastic', 'AvGenshin', 'AvJak&Daxter', 'AvToyStory', 'AvTy2'],
    'Ethan':  ['Ethan-AC', 'Ethan-Bloons', 'Ethan-Bugsnax', 'Ethan-Crab', 'Ethan-Refunct', 'Ethan-WD'],
    'HDW':    ['AllF1', 'AllQuest', 'AllRepo', 'AllWalk'],
    'iapg':   ['iapg-bf', 'iapg-dkc2', 'iapg-wotw'],
    'Jeff':   ['Jeff-LAND', 'Jeff-SJ', 'Jeff-SMG', 'Jeff-STAR', 'Jeff-TETRIS', 'Jeff-TT', 'JeffYacob-KTANE'],
    'Nate':   ['NateBO3', 'NateChess', 'NateFih', 'NateMarble', 'NateSpire'],
    'Vlad':   ['vlad-blue', 'vlad-ultra'],
    'Yacob':  ['Yacob-BW', 'Yacob-DS2', 'Yacob-KH2', 'Yacob-SPIRE', 'Yacob-UCG', 'Yacob-YGO', 'JeffYacob-KTANE'],
};

// Order matters: getPlayerForSlot returns the first prefix match, so the shared
// JeffYacob-KTANE slot resolves to Jeff.
const PLAYERS = [
    { name: 'Aria',   prefix: 'Aria',   discordId: '269546196723302409' },
    { name: 'Av',     prefix: 'Av',     discordId: '156110247004471296' },
    { name: 'Ethan',  prefix: 'Ethan',  discordId: '331821722594443274' },
    { name: 'HDW',    prefix: 'All'    },
    { name: 'iapg',   prefix: 'iapg',   discordId: '449314134387982347' },
    { name: 'Jeff',   prefix: 'Jeff',   discordId: '122568101995872256' },
    { name: 'Nate',   prefix: 'Nate',   discordId: '734123244868862052' },
    { name: 'Vlad',   prefix: 'vlad',   discordId: '129721859783524352' },
    { name: 'Yacob',  prefix: 'Yacob',  discordId: '143091697096720384' },
];

const PLAYER_NAMES = PLAYERS.map(p => p.name);

function getPlayerForSlot(slotName) {
    return PLAYERS.find(p => slotName.toLowerCase().startsWith(p.prefix.toLowerCase())) ?? null;
}

function getSlotsForPlayer(playerName, slotNames) {
    const player = PLAYERS.find(p => p.name.toLowerCase() === playerName.toLowerCase());
    if (!player) return [];
    return slotNames.filter(s => s.toLowerCase().startsWith(player.prefix.toLowerCase()));
}

function getPlayerForUser(userId) {
    return PLAYERS.find(p => p.discordId && p.discordId === userId) ?? null;
}

// Reorders an autocomplete list so entries belonging to the invoking user come first:
// their own slots (per PLAYER_SLOTS) and their own player name. Everything else keeps
// its original relative order. HDW ("All") has no discordId, so it is never prioritized.
function prioritizeForUser(list, userId) {
    const player = getPlayerForUser(userId);
    if (!player) return list;
    const own = new Set([player.name, ...(PLAYER_SLOTS[player.name] ?? [])]);
    return [...list.filter(x => own.has(x)), ...list.filter(x => !own.has(x))];
}

module.exports = { PLAYER_SLOTS, PLAYERS, PLAYER_NAMES, getPlayerForSlot, getSlotsForPlayer, getPlayerForUser, prioritizeForUser };
