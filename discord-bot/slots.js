// Slot names are the `name:` in each YAML in Archipelago-0.6.6/Players/ (not the file name).
// '' means no custom emote yet: add one here once it's uploaded to the server.
const SLOT_EMOTES = {
    // --- HDW (All) ---
    'AllF1':            '<:f1:1578526761782616146>', 
    'AllQuest':         '<:APQuest:1510055269042753690>', 
    'AllRepo':          '<:repo:1469451338936090848>',
    'AllWalk':          '<:bigwalk:1578529342454239283>', 

    // --- Aria ---
    'AriaPortal':       '<:portal2:1508530702545588427>',

    // --- Av ---
    'AvBugsBunny':      '<:bugsbunny:1578529275043127458>',
    'AvCowtastic':      '<:cowtastic:1578530022170558564>',
    'AvGenshin':        '<:genshin:1443882704834658387>',
    'AvJak&Daxter':     '<:jakdaxter:1578529278981705808>',
    'AvToyStory':       '<:toystory2:1578529682134007868>',
    'AvTy2':            '<:ty2:1578529282433749215>',

    // --- Ethan ---
    'Ethan-AC':         '<:animalcrossing:1578529272413425674>',
    'Ethan-Bloons':     '<:bloons:1469452497251860491>',
    'Ethan-Bugsnax':    '<:bugsnax:1578529277710704780>',
    'Ethan-Crab':       '<:crabchampions:1508530689924927671>',
    'Ethan-Refunct':    '<:refunct:1487617840096874566>',
    'Ethan-WD':         '<:welldweller:1578529284358799430>',

    // --- iapg ---
    'iapg-bf':          '<:oriforest:1423880585331478608>',
    'iapg-dkc2':        '<:DKC2:1510054137147035748>',
    'iapg-wotw':        '<:oriwotw:1426636447817138397>',

    // --- Jeff ---
    'Jeff-LAND':        '<:landstalker:1510054804825833655>',
    'Jeff-SJ':          '<:strawberryjam:1559961863561805975>',
    'Jeff-SMG':         '<:supermariogalaxy:1578528045415923814>',
    'Jeff-STAR':        '<:stardew:1423880027707015199>',
    'Jeff-TETRIS':      '<:tetriseffect:1578527680628920340>',
    'Jeff-TT':          '<:toontown:1578527649372831774>',

    // --- Jeff & Yacob (shared) ---
    'JeffYacob-KTANE':  '<:ktane:1426637126233100378>',

    // --- Nate ---
    'NateBO3':          '<:blackops3:1578527332204023879>',
    'NateChess':        '<:checksmate:1487620249506545855>',
    'NateFih':          '<:genshin:1443882704834658387>', // NateGenshin.yaml
    'NateMarble':       '<:marble:1508530698733223946>',
    'NateSpire':        '<:slaythespire:1510055513193320449>',

    // --- Vlad ---
    'vlad-blue':        '<:bluefire:1578527207733858530>',
    'vlad-ultra':       '<:ultrakill:1426636375863722075>',

    // --- Yacob ---
    'Yacob-BW':         '<:pkmnblack:1426636870363643995>',
    'Yacob-DS2':        '<:ds2:1578526935485648997>',
    'Yacob-KH2':        '<:kingdomhearts2:1423886593399455784>',
    'Yacob-SPIRE':      '<:slaythespire:1510055513193320449>',
    'Yacob-UCG':        '<:ucg:1559961869782093875>',
    'Yacob-YGO':        '<:yugioh:1578526763406065664>',
};

const SLOT_NAMES = Object.keys(SLOT_EMOTES).sort();

// Slots Universal Tracker can't track properly (e.g. A Hat in Time, Library of Ruina); logic commands only show their check counts
const UNTRACKED_SLOTS = [];

const FLAG_EMOTES = {
    Progression: '<:Progression:1495879488716668988>',
    Useful:      '<:Useful:1495879485407494354>',
    Trap:        '<:Trap:1495879486346887238>',
    Junk:        '<:Junk:1495879487538204804>',
};

const ITEM_GROUPS = ['Progression', 'Useful', 'Trap', 'Junk'];

// Archipelago item flag bits: 0b001 progression, 0b010 useful, 0b100 trap
function itemGroup(flags = 0) {
    if (flags & 0b0001) return 'Progression';
    if (flags & 0b0100) return 'Trap';
    if (flags & 0b0010) return 'Useful';
    return 'Junk';
}

function flagEmote(flags = 0) {
    return FLAG_EMOTES[itemGroup(flags)];
}

// Emote for an item, with the special-cased items that have their own art
function itemEmote(itemName, flags = 0) {
    if (itemName === 'Picture Frame') return '<:pictureframe:1528503736245289081>';
    return flagEmote(flags);
}

// Slot name followed by its emote, if it has one
function mapEmoji(text) {
    const emote = SLOT_EMOTES[text];
    return emote ? `${text} ${emote}` : text;
}

module.exports = { SLOT_NAMES, SLOT_EMOTES, UNTRACKED_SLOTS, FLAG_EMOTES, ITEM_GROUPS, itemGroup, flagEmote, itemEmote, mapEmoji };
