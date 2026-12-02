
const {
  SlashCommandBuilder,
  EmbedBuilder,
} = require("discord.js");

const {
  getCompletedTasks,
  getInProgressTasks,
} = require("./github-projects");

const discordIds = new Map(
  Object.entries(
    JSON.parse(process.env.GITHUB_DISCORD_MAP || "{}")
  ).map(([username, id]) => [
    username.toLowerCase(),
    String(id),
  ])
);

const commands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check if Power-Jammer is online"),

  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Show available Power-Jammer commands"),

  new SlashCommandBuilder()
    .setName("tasks")
    .setDescription("Show completed tasks in the GitHub Project"),

  new SlashCommandBuilder()
    .setName("load")
    .setDescription("Loads in and displays all the current tasks that are in progress"),
];

async function execute(interaction) {
  const { commandName } = interaction;

  // PING
  if (commandName === "ping") {
    return interaction.reply({
      content: "Pong! Power-Jammer is online.",
      ephemeral: true,
    });
  }

  // HELP
  if (commandName === "help") {
    const embed = new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle("Power-Jammer Commands")
      .setDescription(
        [
          "`/ping` - Check bot status",
          "`/help` - Show available commands",
          "`/tasks` - Show completed GitHub tasks",
          "`/load` - loads all the current in progress tasks"
        ].join("\n")
      )
      .setFooter({
        text: "Power-Jammer",
      });

    return interaction.reply({
      embeds: [embed],
      ephemeral: true,
    });
  }

  // TASKS
  if (commandName === "tasks") {
    await interaction.deferReply({
      ephemeral: true,
    });

    try {
      const { projectTitle, tasks } =
        await getCompletedTasks();

      if (!tasks.length) {
        return interaction.editReply(
          "No completed tasks found."
        );
      }

      const taskList = tasks
        .slice(0, 15)
        .map((task, index) => {
          const title = task.url
            ? `[${task.title}](${task.url})`
            : task.title;

          return `**${index + 1}.** ${title}`;
        })
        .join("\n");

      const embed = new EmbedBuilder()
        .setColor(0x57F287)
        .setTitle("Completed Tasks")
        .setDescription(taskList.slice(0, 4096))
        .addFields({
          name: "GitHub Project",
          value: projectTitle,
        })
        .setFooter({
          text: `Showing ${Math.min(tasks.length, 15)} of ${tasks.length} completed tasks`,
        })
        .setTimestamp();

      return interaction.editReply({
        embeds: [embed],
      });

    } catch (error) {
      console.error("Tasks command failed:", error);

      return interaction.editReply(
        "Unable to retrieve GitHub tasks right now."
      );
    }
  }

  // LOAD
    if (commandName === "load") {
        await interaction.deferReply({ ephemeral: false });

        try {
            const { projectTitle, tasks } = await getInProgressTasks();

            if (!tasks.length) {
            return interaction.editReply(
                "There are currently no tasks in progress."
            );
            }

            const chunks = [];
            const allowedUserIds = new Set();

            let currentMessage =
            `# ${projectTitle}\n` +
            `## Tasks in progress: ${tasks.length}\n\n`;

            for (const [index, task] of tasks.entries()) {
            let taskOutput = `**${index + 1}. ${task.title}**\n`;

            if (task.url) {
                taskOutput += `${task.url}\n`;
            }

            // Convert GitHub contributors into Discord mentions.
            const contributorTags = (task.contributors ?? []).map(
                (login) => {
                const discordId = discordIds.get(login.toLowerCase());

                if (discordId && /^\d{17,20}$/.test(discordId)) {
                    allowedUserIds.add(discordId);
                    return `<@${discordId}>`;
                }

                return `@${login}`;
                }
            );

            taskOutput += `**Contributors:** ${
                contributorTags.length
                ? contributorTags.join(", ")
                : "None assigned"
            }\n`;

            const comments = task.comments ?? [];

            taskOutput += `**Comments (${comments.length}):**\n`;

            if (!comments.length) {
                taskOutput += "No comments yet.\n";
            } else {
                for (const comment of comments) {
                const author =
                    comment.author?.login ?? "Unknown user";

                const date = new Date(
                    comment.createdAt
                ).toLocaleString();

                taskOutput += `- **${author}** (${date}):\n`;
                taskOutput += `${comment.body}\n`;

                if (comment.url) {
                    taskOutput += `${comment.url}\n`;
                }
                }
            }

            taskOutput += "\n---\n\n";

            // Split between tasks whenever possible.
            if (
                currentMessage.length + taskOutput.length > 1900 &&
                currentMessage.trim().length > 0
            ) {
                chunks.push(currentMessage);
                currentMessage = "";
            }

            // Handle an individual task exceeding the limit.
            if (taskOutput.length > 1900) {
                for (let i = 0; i < taskOutput.length; i += 1900) {
                chunks.push(taskOutput.slice(i, i + 1900));
                }
            } else {
                currentMessage += taskOutput;
            }
            }

            if (currentMessage.trim()) {
            chunks.push(currentMessage);
            }

            const allowedMentions = {
            parse: [],
            users: [...allowedUserIds],
            };

            await interaction.editReply({
            content: chunks.shift(),
            allowedMentions,
            });

            for (const chunk of chunks) {
            await interaction.followUp({
                content: chunk,
                ephemeral: false,
                allowedMentions,
            });
            }

        } catch (error) {
            console.error("Load command failed:", error);

            return interaction.editReply(
            "Unable to retrieve in-progress tasks right now."
            );
        }
    }
}

module.exports = {
  commands,
  execute,
};