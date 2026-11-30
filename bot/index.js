require("dotenv").config({ path: ".env.local" });

const {
  Client,
  Events,
  GatewayIntentBits,
  EmbedBuilder,
} = require("discord.js");

const {
  startProjectMonitor,
} = require("./github-projects");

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

    const embed = new EmbedBuilder()
      .setColor(0x57F287)
      .setTitle("Task completed!")
      .setDescription(`**${task.title}**`)
      .addFields({
        name: "Project",
        value: task.projectTitle,
      })
      .setTimestamp();

    if (task.url) {
      embed.setURL(task.url);
    }

    await channel.send({ embeds: [embed] });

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