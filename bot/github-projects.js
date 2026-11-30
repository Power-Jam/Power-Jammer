
const path = require("node:path");
const fs = require("node:fs/promises");

require("dotenv").config({
  path: path.resolve(__dirname, "../.env.local"),
});

const TOKEN = process.env.GITHUB_TOKEN;
const OWNER = process.env.GITHUB_OWNER;
const PROJECT_NUMBER = Number(
  process.env.GITHUB_PROJECT_NUMBER
);
const OWNER_TYPE =
  process.env.GITHUB_OWNER_TYPE || "organization";

const STATE_FILE = path.join(
  __dirname,
  ".github-project-state.json"
);

const POLL_INTERVAL = 60_000;

if (
  !TOKEN ||
  !OWNER ||
  !Number.isInteger(PROJECT_NUMBER) ||
  PROJECT_NUMBER < 1
) {
  throw new Error("Missing or invalid GitHub configuration");
}

if (!["organization", "user"].includes(OWNER_TYPE)) {
  throw new Error(
    "GITHUB_OWNER_TYPE must be organization or user"
  );
}

const query = `
  query($owner: String!, $number: Int!, $cursor: String) {
    ${OWNER_TYPE}(login: $owner) {
      projectV2(number: $number) {
        title
        items(first: 100, after: $cursor) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            id
            content {
              ... on Issue {
                title
                url
                body
                assignees(first: 100) {
                    nodes { login }
                }
                }
                ... on PullRequest {
                title
                url
                body
                assignees(first: 100) {
                    nodes { login }
                }
                author {
                    login
                }
                }
                ... on DraftIssue {
                    title
                    body
                }
            }
            fieldValueByName(name: "Status") {
              ... on ProjectV2ItemFieldSingleSelectValue {
                name
              }
            }
          }
        }
      }
    }
  }
`;

async function fetchProjectItems() {
  const items = [];
  let cursor = null;
  let projectTitle = "";

  do {
    const response = await fetch(
      "https://api.github.com/graphql",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          "Content-Type": "application/json",
          "User-Agent": "Power-Jammer-Bot",
        },
        body: JSON.stringify({
          query,
          variables: {
            owner: OWNER,
            number: PROJECT_NUMBER,
            cursor,
          },
        }),
      }
    );

    const result = await response.json();

    if (!response.ok || result.errors) {
      throw new Error(
        JSON.stringify(result.errors || result)
      );
    }

    const project =
      result.data?.[OWNER_TYPE]?.projectV2;

    if (!project) {
      throw new Error(
        "Project not found. Check owner, project number and token permissions."
      );
    }

    projectTitle = project.title;
    items.push(...project.items.nodes);

    cursor = project.items.pageInfo.hasNextPage
      ? project.items.pageInfo.endCursor
      : null;
  } while (cursor);

  return { projectTitle, items };
}

async function loadState() {
  try {
    const content = await fs.readFile(STATE_FILE, "utf8");
    return JSON.parse(content);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function saveState(state) {
  const temporaryFile = `${STATE_FILE}.tmp`;

  await fs.writeFile(
    temporaryFile,
    JSON.stringify(state, null, 2)
  );

  await fs.rename(temporaryFile, STATE_FILE);
}

function getContributors(content) {
  const contributors = [
    ...new Set(
      (content?.assignees?.nodes ?? [])
        .map((user) => user?.login)
        .filter(Boolean)
    ),
  ];

  // Use the PR author if there are no assignees.
  if (contributors.length === 0 && content?.author?.login) {
    contributors.push(content.author.login);
  }

  return contributors;
}

async function checkProject(onTaskDone) {
  const previousState = await loadState();
  const { projectTitle, items } = await fetchProjectItems();

  const currentState = {};

  for (const item of items) {
    const content = item.content;
    const status = item.fieldValueByName?.name ?? null;
    const title = content?.title ?? "Untitled task";
    const url = content?.url ?? null;
    const contributors = getContributors(content);

    const taskState = {
      title,
      status,
      url,
      contributors,
      description: content?.body ?? "",
    };

    const previous = previousState?.[item.id];

    if (
      previous &&
      previous.status !== null &&
      previous.status !== "Done" &&
      status === "Done"
    ) {
      await onTaskDone({
        ...taskState,
        projectTitle,
      });

      // Record this successful notification immediately.
      await saveState({
        ...previousState,
        ...currentState,
        [item.id]: taskState,
      });
    }

    currentState[item.id] = taskState;
  }

  await saveState(currentState);

  console.log(
    `Checked ${items.length} tasks in ${projectTitle}`
  );
}

async function startProjectMonitor(onTaskDone) {
  while (true) {
    try {
      await checkProject(onTaskDone);
    } catch (error) {
      console.error(
        "GitHub project check failed:",
        error.message
      );
    }

    await new Promise((resolve) =>
      setTimeout(resolve, POLL_INTERVAL)
    );
  }
}

module.exports = { startProjectMonitor };