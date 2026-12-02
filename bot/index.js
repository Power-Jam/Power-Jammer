
const path = require("node:path");

require("dotenv").config({
  path: path.resolve(__dirname, "../.env.local"),
});

const {
  Client,
  Events,
  GatewayIntentBits,
  EmbedBuilder,
  REST,
  Routes,
} = require("discord.js");

const {
  commands,
  execute,
} = require("./commands");

const {
  startProjectMonitor,
} = require("./github-projects");

// GitHub username -> Discord ID
const discordIds = new Map(
  Object.entries(
    JSON.parse(process.env.GITHUB_DISCORD_MAP || "{}")
  ).map(([username, id]) => [
    username.toLowerCase(),
    String(id),
  ])
);

// Discord client
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
  ],
});

// Register slash commands
async function registerCommands() {
  const rest = new REST({ version: "10" })
    .setToken(process.env.DISCORD_TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(
      process.env.DISCORD_CLIENT_ID,
      process.env.DISCORD_GUILD_ID
    ),
    {
      body: commands.map((command) =>
        command.toJSON()
      ),
    }
  );

  console.log("Slash commands registered successfully.");
}

// Send a milestone notification when a task changes status.
async function sendMilestoneNotification(task) {
  const channelId =
    process.env.DISCORD_MILESTONE_CHANNEL_ID;

  if (!channelId) {
    throw new Error(
      "DISCORD_MILESTONE_CHANNEL_ID is missing from .env.local"
    );
  }

  const channel = await client.channels.fetch(channelId);

  if (!channel?.isTextBased() || !channel.isSendable()) {
    throw new Error(
      "Milestone channel not found or is not sendable."
    );
  }

  // Convert GitHub contributors into Discord mentions
  // where a mapping exists.
  const contributors = (task.contributors ?? []).map(
    (login) => {
      const discordId = discordIds.get(login.toLowerCase());

      return discordId
        ? `<@${discordId}>`
        : `@${login}`;
    }
  );

  const description = task.description?.trim()
    ? task.description.slice(0, 4000)
    : "No description provided.";

  const embed = new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle("Task status updated")
    .setDescription(
      `**${task.title}**\n\n${description}`
    )
    .addFields(
      {
        name: "Previous status",
        value: task.previousStatus || "Unknown",
        inline: true,
      },
      {
        name: "New status",
        value: task.newStatus || "Unknown",
        inline: true,
      },
      {
        name: "Contributors",
        value: contributors.length
          ? contributors.join(", ").slice(0, 1024)
          : "None assigned",
        inline: false,
      },
      {
        name: "Project",
        value: task.projectTitle || "Unknown project",
        inline: false,
      }
    )
    .setTimestamp();

  if (task.url) {
    embed.setURL(task.url);
  }

  await channel.send({
    embeds: [embed],
    allowedMentions: {
      parse: [],
      users: [],
    },
  });

  console.log(
    `Milestone notification sent: ${task.title} (${task.previousStatus} -> ${task.newStatus})`
  );
}

// Bot ready
client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Bot online: ${readyClient.user.tag}`);

  try {
    await registerCommands();
  } catch (error) {
    console.error("Command registration failed:", error);
  }

  // Start GitHub monitoring.
  // Every status change is sent to #milestone.
  startProjectMonitor(async (task) => {
    await sendMilestoneNotification(task);
  });
});

// Handle slash commands
client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  try {
    await execute(interaction);
  } catch (error) {
    console.error("Command execution failed:", error);

    const reply = {
      content: "Something went wrong executing this command.",
      ephemeral: true,
    };

    if (interaction.replied || interaction.deferred) {
      await interaction.followUp(reply);
    } else {
      await interaction.reply(reply);
    }
  }
});

// Login
client.login(process.env.DISCORD_TOKEN);