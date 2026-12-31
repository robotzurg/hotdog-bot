const { SlashCommandBuilder, InteractionContextType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('../db.js');
const { SLOT_NAMES, SLOT_EMOTES, UNTRACKED_SLOTS } = require('../slots.js');
const { prioritizeForUser } = require('../players.js');
const tracker = require('../tracker.js');
const archipelago = require('../archipelago.js');

const ITEMS_PER_PAGE = 10;

module.exports = {
    // Logs in to the room, so it's refused while Archipelago is disabled
    requiresArchipelago: true,
    data: new SlashCommandBuilder()
        .setName('check-logic')
        .setDescription('Check your in logic checks')
        .addStringOption(option =>
            option.setName('slot-name')
                .setDescription('The archipelago slot name to check')
                .setRequired(true)
                .setAutocomplete(true))
        .setContexts(InteractionContextType.Guild),

    async autocomplete(interaction) {
        const focusedValue = interaction.options.getFocused().toLowerCase();
        const filtered = prioritizeForUser(SLOT_NAMES, interaction.user.id).filter(name => name.toLowerCase().includes(focusedValue));
        await interaction.respond(filtered.slice(0, 25).map(name => ({ name, value: name })));
    },

    async execute(interaction) {
        await interaction.deferReply();

        const slotName = interaction.options.getString('slot-name');
        const finishedGames = db.archipelago.get('finished_games') ?? [];
        
        if (!SLOT_NAMES.includes(slotName)) {
            await interaction.editReply(`**${slotName}** is not a valid Archipelago slot name!`);
            return;
        }

        if (finishedGames.includes(slotName)) {
            const emote = SLOT_EMOTES[slotName] ?? '';
            await interaction.editReply(`## ${slotName}${emote ? ` ${emote}` : ''} has been goaled!`);
            return;
        }

        if (archipelago.isConnected() === false) {
            await interaction.editReply('Archipelago is not connected. Please use `/archipelago-reconnect` to reconnect.');
            return;
        }

        const { checked, total } = (db.archipelago.get('check_counts') ?? {})[slotName] ?? { checked: 0, total: 0 };
        const checkSuffix = total > 0 ? ` | **${checked}/${total}** Checks (${((checked / total) * 100).toFixed(1)}%)` : '';

        if (UNTRACKED_SLOTS.includes(slotName)) {
            const emote = SLOT_EMOTES[slotName] ?? '';
            const counts = total > 0 ? `**${checked}/${total}** Checks (${((checked / total) * 100).toFixed(1)}%)` : 'No check counts yet';
            await interaction.editReply([
                `## Checks For ${slotName}${emote ? ` ${emote}` : ''}`,
                'Universal Tracker can\'t track logic for this slot.',
                `-# ${counts}`,
            ].join('\n'));
            return;
        }

        if (!tracker.isAvailable()) {
            await interaction.editReply('Universal Tracker isn\'t installed on this bot (no Archipelago Python environment found).');
            return;
        }

        if (tracker.listYamls().length === 0) {
            await interaction.editReply('No player YAMLs found. Put them in the `Archipelago-0.6.6/Players` folder so the tracker can generate the multiworld.');
            return;
        }

        await interaction.editReply(`Gathering Universal Tracker data, this may take a moment...`);

        const port = db.archipelago.get('server_port');

        const { items, hintedCount, goMode, error } = await tracker.runTrackerForSlot(slotName, port, finishedGames);
        if (error) {
            await interaction.editReply(`Universal Tracker failed for **${slotName}**: ${error}`.slice(0, 2000));
            return;
        }

        const emote = SLOT_EMOTES[slotName] ?? '';
        const goModeText = tracker.goModeLabel(goMode);
        const header = `## In Logic Checks For ${slotName}${emote ? ` ${emote}` : ''}${goModeText ? `\n**${goModeText}**` : ''}`;
        const checks = items.length;
        const hintSuffix = hintedCount > 0 ? ` | **${hintedCount}** Hinted` : '';
        const totalPages = Math.max(1, Math.ceil(checks / ITEMS_PER_PAGE));
        let currentPage = 0;

        const generatePage = (page) => {
            const start = page * ITEMS_PER_PAGE;
            const pageItems = items.slice(start, start + ITEMS_PER_PAGE);
            return [
                header,
                ...pageItems,
                `\n-# Page ${page + 1}/${totalPages} | **${checks}** In Logic${hintSuffix}${checkSuffix}`
            ].join('\n');
        };

        const generateButtons = (page) => new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('first').setLabel('⏮️ First').setStyle(ButtonStyle.Primary).setDisabled(page === 0),
            new ButtonBuilder().setCustomId('prev').setLabel('◀️ Previous').setStyle(ButtonStyle.Primary).setDisabled(page === 0),
            new ButtonBuilder().setCustomId('next').setLabel('Next ▶️').setStyle(ButtonStyle.Primary).setDisabled(page === totalPages - 1),
            new ButtonBuilder().setCustomId('last').setLabel('Last ⏭️').setStyle(ButtonStyle.Primary).setDisabled(page === totalPages - 1),
        );

        if (totalPages <= 1) {
            await interaction.editReply([header, ...items, `-# (**${checks}** In Logic${hintSuffix}${checkSuffix})`].join('\n'));
            return;
        }

        const response = await interaction.editReply({
            content: generatePage(currentPage),
            components: [generateButtons(currentPage)]
        });

        const collector = response.createMessageComponentCollector({ time: 600000 });

        collector.on('collect', async i => {
            switch (i.customId) {
                case 'first': currentPage = 0; break;
                case 'prev': currentPage = Math.max(0, currentPage - 1); break;
                case 'next': currentPage = Math.min(totalPages - 1, currentPage + 1); break;
                case 'last': currentPage = totalPages - 1; break;
            }
            await i.update({ content: generatePage(currentPage), components: [generateButtons(currentPage)] });
        });

        collector.on('end', async () => {
            try { await interaction.editReply({ components: [] }); } catch (e) {}
        });
    },
};
