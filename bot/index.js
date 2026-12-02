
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

// Bot ready
client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Bot online: ${readyClient.user.tag}`);

  try {
    await registerCommands();
  } catch (error) {
    console.error("Command registration failed:", error);
  }

  // Start GitHub monitoring
  startProjectMonitor(async (task) => {
    const channel = await readyClient.channels.fetch(
      process.env.DISCORD_CHANNEL_ID
    );

    if (!channel?.isTextBased() || !channel.isSendable()) {
      throw new Error("Discord channel is not sendable");
    }

    const userIds = [
      ...new Set(
        (task.contributors ?? [])
          .map((login) =>
            discordIds.get(login.toLowerCase())
          )
          .filter((id) => /^\d{17,20}$/.test(id ?? ""))
      ),
    ];

    const mentions = userIds
      .map((id) => `<@${id}>`)
      .join(" ");

    const embed = new EmbedBuilder()
      .setColor(0x57F287)
      .setTitle("Task completed!")
      .setDescription(`**${task.title}**`)
      .addFields(
        {
          name: "Description",
          value: task.description?.trim()
            ? task.description.slice(0, 1024)
            : "No description provided",
        },
        {
          name: "Contributors",
          value: mentions || "No linked contributors",
        },
        {
          name: "Project",
          value: task.projectTitle,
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

    // Note: mentions inside embeds do not trigger notifications.
    // If notifications are desired, include mentions in message content.
    console.log(`Posted completed task: ${task.title}`);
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