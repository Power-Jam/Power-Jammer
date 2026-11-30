
const path = require("node:path");

require("dotenv").config({
  path: path.resolve(__dirname, "../.env.local"),
});

const {
  Client,
  Events,
  GatewayIntentBits,
  EmbedBuilder,
} = require("discord.js");

const {
  startProjectMonitor,
} = require("./github-projects");

const discordIds = new Map(
  Object.entries(
    JSON.parse(process.env.GITHUB_DISCORD_MAP || "{}")
  ).map(([username, id]) => [
    username.toLowerCase(),
    String(id),
  ])
);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Bot online: ${readyClient.user.tag}`);

  startProjectMonitor(async (task) => {
    const channel = await readyClient.channels.fetch(
      process.env.DISCORD_CHANNEL_ID
    );

    if (!channel?.isTextBased() || !channel.isSendable()) {
      throw new Error(
        "The configured Discord channel cannot receive messages"
      );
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
        name: "Task description",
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
  });

    console.log(`Posted completed task: ${task.title}`);
  });
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;

  if (message.content === "!ping") {
    await message.reply("Pong!");
  }
});

client.login(process.env.DISCORD_TOKEN);