
const {
  SlashCommandBuilder,
  EmbedBuilder,
} = require("discord.js");

const {
  getCompletedTasks,
  getInProgressTasks,
} = require("./github-projects");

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
    await interaction.deferReply({ ephemeral: true });

    try {
      const { projectTitle, tasks } = await getInProgressTasks();

      if (!tasks.length) {
        return interaction.editReply(
          "There are currently no tasks in progress."
        );
      }

      let output = `# ${projectTitle}\n`;
      output += `## Tasks in progress: ${tasks.length}\n\n`;

      for (const [index, task] of tasks.entries()) {
        output += `**${index + 1}. ${task.title}**\n`;

        if (task.url) {
          output += `${task.url}\n`;
        }

        output += `**Contributors:** ${
          task.contributors.length
            ? task.contributors.join(", ")
            : "None assigned"
        }\n`;

        output += `**Comments (${task.comments.length}):**\n`;

        if (!task.comments.length) {
          output += "No comments yet.\n";
        } else {
          for (const comment of task.comments) {
            const author = comment.author?.login ?? "Unknown user";
            const date = new Date(comment.createdAt).toLocaleString();

            output += `- **${author}** (${date}):\n`;
            output += `${comment.body}\n`;

            if (comment.url) {
              output += `${comment.url}\n`;
            }
          }
        }

        output += "\n---\n\n";
      }

      // Split the response into messages within Discord's 2,000-character limit.
      const chunks = [];
      while (output.length > 0) {
        let splitAt = Math.min(1900, output.length);

        if (splitAt < output.length) {
          const newline = output.lastIndexOf("\n", splitAt);
          if (newline > 0) splitAt = newline;
        }

        chunks.push(output.slice(0, splitAt));
        output = output.slice(splitAt);
      }

      await interaction.editReply(chunks.shift());

      for (const chunk of chunks) {
        await interaction.followUp({
          content: chunk,
          ephemeral: true,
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