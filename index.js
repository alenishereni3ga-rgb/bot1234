
// ==========================
// IMPORTS AND CLIENT SETUP
// ==========================
const { Client, GatewayIntentBits, EmbedBuilder, PermissionsBitField } = require('discord.js');
const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const port = 3000;

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

// ==========================
// EXPRESS SERVER
// ==========================
app.get('/', (req, res) => res.send('Bot is running!'));
app.listen(port, () => console.log(`Server running at http://localhost:${port}`));

// ==========================
// DATA FILE
// ==========================
const leaderboardDataPath = path.join(__dirname, 'leaderboard.json');
if (!fs.existsSync(leaderboardDataPath)) fs.writeFileSync(leaderboardDataPath, '[]');

// ==========================
// CONFIGURATION
// ==========================
const leaderboardChannelId = '1427681726242619474'; // leaderboard channel
const roleLogChannelId = '1434908862976098304'; // role log channel
const voiceLogChannelId = '1434908909721747526'; // voice log channel
const allowedRoleName = 'Gang Member'; // can send links & earn VC points

const rolesByPoints = [
    { points: 50, role: 'Bronze' },
    { points: 100, role: 'Silver' },
    { points: 200, role: 'Gold' },
    { points: 500, role: 'Platinum' },
];

// ==========================
// POINT SYSTEM
// ==========================
function addPoints(userId, guild, points) {
    const rawData = fs.readFileSync(leaderboardDataPath);
    let leaderboard = JSON.parse(rawData);

    let user = leaderboard.find(u => u.id === userId);
    if (!user) {
        user = { id: userId, points: 0 };
        leaderboard.push(user);
    }

    user.points += points;
    fs.writeFileSync(leaderboardDataPath, JSON.stringify(leaderboard, null, 2));

    const member = guild.members.cache.get(userId);
    if (!member) return;

    rolesByPoints.forEach(async r => {
        const role = guild.roles.cache.find(role => role.name === r.role);
        if (!role) return;

        if (user.points >= r.points && !member.roles.cache.has(role.id)) {
            await member.roles.add(role).catch(console.error);
        } else if (user.points < r.points && member.roles.cache.has(role.id)) {
            await member.roles.remove(role).catch(console.error);
        }
    });
}

// ==========================
// LEADERBOARD
// ==========================
async function sendLeaderboard() {
    try {
        const channel = await client.channels.fetch(leaderboardChannelId);
        if (!channel) return console.log('Leaderboard channel not found.');

        const rawData = fs.readFileSync(leaderboardDataPath);
        const leaderboard = JSON.parse(rawData);

        leaderboard.sort((a, b) => b.points - a.points);

        let description = '';
        leaderboard.slice(0, 50).forEach((user, index) => {
            description += `**${index + 1}. <@${user.id}>** - ${user.points} points\n`;
        });

        const embed = new EmbedBuilder()
            .setTitle('🏆 Gang Voice Leaderboard')
            .setDescription(description || 'No data yet.')
            .setColor('Gold')
            .setTimestamp();

        const messages = await channel.messages.fetch({ limit: 50 });
        const botMessages = messages.filter(m => m.author.id === client.user.id);

        if (botMessages.size > 0) {
            await botMessages.first().edit({ embeds: [embed] });
        } else {
            await channel.send({ embeds: [embed] });
        }
    } catch (error) {
        console.error('Error sending leaderboard:', error);
    }
}

// ==========================
// VOICE POINT SYSTEM
// ==========================
const vcTimers = new Map();

client.on('voiceStateUpdate', (oldState, newState) => {
    const userId = newState.id;
    const guild = newState.guild;
    const member = guild.members.cache.get(userId);
    if (!member) return;

    const allowedRole = member.roles.cache.find(r => r.name === allowedRoleName);
    if (!allowedRole) return;

    if (!oldState.channelId && newState.channelId) {
        vcTimers.set(userId, Date.now());
    }

    if (oldState.channelId && !newState.channelId) {
        const start = vcTimers.get(userId);
        if (start) {
            const minutesSpent = Math.floor((Date.now() - start) / 60000);
            if (minutesSpent > 0) addPoints(userId, guild, minutesSpent);
            vcTimers.delete(userId);
        }
    }

    if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
        const start = vcTimers.get(userId);
        if (start) {
            const minutesSpent = Math.floor((Date.now() - start) / 60000);
            if (minutesSpent > 0) addPoints(userId, guild, minutesSpent);
        }
        vcTimers.set(userId, Date.now());
    }
});

// ==========================
// ROLE UPDATE LOG SYSTEM
// ==========================
client.on('guildMemberUpdate', async (oldMember, newMember) => {
    try {
        const roleLogChannel = await client.channels.fetch(roleLogChannelId);
        if (!roleLogChannel) return;

        const addedRoles = newMember.roles.cache.filter(r => !oldMember.roles.cache.has(r.id));
        const removedRoles = oldMember.roles.cache.filter(r => !newMember.roles.cache.has(r.id));

        if (addedRoles.size === 0 && removedRoles.size === 0) return;

        const fetchedLogs = await newMember.guild.fetchAuditLogs({
            limit: 1,
            type: 25
        });
        const audit = fetchedLogs.entries.first();
        const executor = audit?.executor ? `<@${audit.executor.id}>` : 'Unknown';

        const embed = new EmbedBuilder()
            .setTitle('🛠️ Role Update Log')
            .setColor(addedRoles.size > 0 ? 'Green' : 'Red')
            .addFields(
                { name: '👤 Member', value: `<@${newMember.id}>`, inline: true },
                { name: '🧑‍💼 Updated By', value: executor, inline: true },
                { name: '🕒 Time', value: `<t:${Math.floor(Date.now() / 1000)}:F>` }
            )
            .setTimestamp();

        if (addedRoles.size > 0)
            embed.addFields({ name: '✅ Added Roles', value: addedRoles.map(r => r.name).join(', ') });
        if (removedRoles.size > 0)
            embed.addFields({ name: '❌ Removed Roles', value: removedRoles.map(r => r.name).join(', ') });

        await roleLogChannel.send({ embeds: [embed] });
    } catch (err) {
        console.error('Error logging role update:', err);
    }
});

// ==========================
// VOICE CHANNEL LOG SYSTEM
// ==========================
client.on('voiceStateUpdate', async (oldState, newState) => {
    try {
        const voiceLogChannel = await client.channels.fetch(voiceLogChannelId);
        if (!voiceLogChannel) return;

        const member = newState.member || oldState.member;
        if (!member) return;

        const embed = new EmbedBuilder()
            .setColor('Blue')
            .setTimestamp()
            .setFooter({ text: `User ID: ${member.id}` });

        if (!oldState.channelId && newState.channelId) {
            embed
                .setTitle('🎤 User Joined Voice Channel')
                .setDescription(`**${member.user.tag}** joined **${newState.channel.name}**`)
                .addFields({ name: '🕒 Time', value: `<t:${Math.floor(Date.now() / 1000)}:F>` });
        } else if (oldState.channelId && !newState.channelId) {
            embed
                .setTitle('🔇 User Left Voice Channel')
                .setDescription(`**${member.user.tag}** left **${oldState.channel.name}**`)
                .addFields({ name: '🕒 Time', value: `<t:${Math.floor(Date.now() / 1000)}:F>` });
        } else if (oldState.channelId !== newState.channelId) {
            embed
                .setTitle('🔁 User Moved Voice Channel')
                .setDescription(`**${member.user.tag}** moved from **${oldState.channel.name}** ➜ **${newState.channel.name}**`)
                .addFields({ name: '🕒 Time', value: `<t:${Math.floor(Date.now() / 1000)}:F>` });
        } else return;

        await voiceLogChannel.send({ embeds: [embed] });
    } catch (err) {
        console.error('Error logging voice activity:', err);
    }
});

// ==========================
// LINK PROTECTION SYSTEM
// ==========================
client.on('messageCreate', async (message) => {
    try {
        if (message.author.bot || !message.guild) return;

        const member = message.member;
        const allowedRole = member.roles.cache.find(r => r.name === allowedRoleName);

        const linkRegex = /(https?:\/\/|discord\.gg|www\.)/i;
        if (linkRegex.test(message.content) && !allowedRole) {
            await message.delete().catch(() => {});

            const timeoutMs = 10 * 60 * 1000; // 10 minutes
            await member.timeout(timeoutMs, 'Posting links without permission').catch(() => {});

            const embed = new EmbedBuilder()
                .setTitle('🚫 Link Detected')
                .setColor('Red')
                .setDescription(`**${member.user.tag}** tried to send a link and has been timed out for 10 minutes.`)
                .addFields(
                    { name: 'Message Content', value: message.content },
                    { name: 'Channel', value: `<#${message.channel.id}>` },
                    { name: '🕒 Time', value: `<t:${Math.floor(Date.now() / 1000)}:F>` }
                )
                .setTimestamp();

            console.log(`Link removed and user timed out: ${member.user.tag}`);
        }
    } catch (err) {
        console.error('Error handling link protection:', err);
    }
});

// ==========================
// READY EVENT
// ==========================
client.once('ready', () => {
    console.log(`✅ Logged in as ${client.user.tag}`);
    sendLeaderboard();
    setInterval(sendLeaderboard, 5 * 60 * 1000);
});

// ==========================
// LOGIN
// ==========================
client.login('MTQyNDcxMTc2NDQ1NjYzNjQ4MQ.GpHg0N.VTvlYGNesQK7XDvDQy4HgNDsOruGPIpNmHzVAs');
