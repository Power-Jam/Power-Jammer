
const path = require("node:path");
const fs = require("node:fs/promises");

require("dotenv").config({
  path: path.resolve(__dirname, "../.env.local"),
});

const TOKEN = process.env.GITHUB_TOKEN;
const OWNER = process.env.GITHUB_OWNER;
const PROJECT_NUMBER = Number(process.env.GITHUB_PROJECT_NUMBER);
const OWNER_TYPE = process.env.GITHUB_OWNER_TYPE || "organization";

const STATE_FILE = path.join(
  __dirname,
  ".github-project-state.json"
);

const POLL_INTERVAL = 60_000;
const SPRINT_FIELD_NAME = "Sprints";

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

// Retrieve project items, statuses, sprint assignments
// and the iteration configuration.
const projectQuery = `
  query($owner: String!, $number: Int!, $cursor: String) {
    ${OWNER_TYPE}(login: $owner) {
      projectV2(number: $number) {
        title

        fields(first: 100) {
          nodes {
            ... on ProjectV2IterationField {
              name
              configuration {
                iterations {
                  id
                  title
                  startDate
                  duration
                }
              }
            }
          }
        }

        items(first: 100, after: $cursor) {
          pageInfo {
            hasNextPage
            endCursor
          }

          nodes {
            id

            content {
              ... on Issue {
                id
                __typename
                title
                url
                body
                assignees(first: 100) {
                  nodes {
                    login
                  }
                }
              }

              ... on PullRequest {
                id
                __typename
                title
                url
                body
                assignees(first: 100) {
                  nodes {
                    login
                  }
                }
                author {
                  login
                }
              }

              ... on DraftIssue {
                id
                __typename
                title
                body
              }
            }

            status: fieldValueByName(name: "Status") {
              ... on ProjectV2ItemFieldSingleSelectValue {
                name
              }
            }

            sprint: fieldValueByName(name: "${SPRINT_FIELD_NAME}") {
              ... on ProjectV2ItemFieldIterationValue {
                iterationId
                title
                startDate
                duration
              }
            }
          }
        }
      }
    }
  }
`;

// Retrieve all comments for an Issue or Pull Request.
const commentsQuery = `
  query($id: ID!, $cursor: String) {
    node(id: $id) {
      ... on Issue {
        comments(first: 100, after: $cursor) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            body
            createdAt
            author {
              login
            }
          }
        }
      }

      ... on PullRequest {
        comments(first: 100, after: $cursor) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            body
            createdAt
            author {
              login
            }
          }
        }
      }
    }
  }
`;

async function githubGraphQL(query, variables) {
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
        variables,
      }),
    }
  );

  const result = await response.json();

  if (!response.ok || result.errors) {
    throw new Error(
      JSON.stringify(result.errors || result)
    );
  }

  return result.data;
}

// Fetch all project items, including pagination.
async function fetchProjectItems() {
  const items = [];
  let cursor = null;
  let projectTitle = "";
  let sprintIterations = [];

  do {
    const data = await githubGraphQL(projectQuery, {
      owner: OWNER,
      number: PROJECT_NUMBER,
      cursor,
    });

    const project = data?.[OWNER_TYPE]?.projectV2;

    if (!project) {
      throw new Error(
        "Project not found. Check owner, project number and token permissions."
      );
    }

    projectTitle = project.title;

    const sprintField = project.fields.nodes.find(
      (field) => field.name === SPRINT_FIELD_NAME
    );

    if (!sprintField) {
      throw new Error(
        `Iteration field "${SPRINT_FIELD_NAME}" was not found in the GitHub Project.`
      );
    }

    sprintIterations =
      sprintField.configuration.iterations ?? [];

    items.push(...project.items.nodes);

    cursor = project.items.pageInfo.hasNextPage
      ? project.items.pageInfo.endCursor
      : null;

  } while (cursor);

  return {
    projectTitle,
    items,
    sprintIterations,
  };
}

// Fetch every comment, including additional pages.
async function fetchAllComments(contentId) {
  const comments = [];
  let cursor = null;

  do {
    const data = await githubGraphQL(commentsQuery, {
      id: contentId,
      cursor,
    });

    const content = data?.node;

    if (!content?.comments) {
      break;
    }

    comments.push(...content.comments.nodes);

    cursor = content.comments.pageInfo.hasNextPage
      ? content.comments.pageInfo.endCursor
      : null;

  } while (cursor);

  return comments;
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

// Determine the current sprint from GitHub iteration configuration.
// GitHub iteration duration is measured in days.
// The end date is exclusive.
function getCurrentSprint(iterations, now = new Date()) {
  for (const sprint of iterations) {
    if (
      !sprint?.id ||
      !sprint.startDate ||
      !Number.isFinite(sprint.duration)
    ) {
      continue;
    }

    const startTime = Date.parse(
      `${sprint.startDate}T00:00:00Z`
    );

    const endTime =
      startTime +
      sprint.duration * 24 * 60 * 60 * 1000;

    if (
      Number.isFinite(startTime) &&
      now.getTime() >= startTime &&
      now.getTime() < endTime
    ) {
      return {
        id: sprint.id,
        title: sprint.title,
        startDate: sprint.startDate,
        endDate: new Date(endTime)
          .toISOString()
          .slice(0, 10),
      };
    }
  }

  return null;
}

// Monitor tasks and notify when ANY status changes.
async function checkProject(onStatusChanged) {
  const previousState = await loadState();

  const {
    projectTitle,
    items,
  } = await fetchProjectItems();

  const currentState = {};

  for (const item of items) {
    const content = item.content;

    // Ignore project items without an issue or PR.
    if (!content) continue;

    const status = item.status?.name ?? null;

    const taskState = {
      title: content.title ?? "Untitled task",
      status,
      url: content.url ?? null,
      contributors: getContributors(content),
      description: content.body ?? "",
    };

    const previous = previousState?.[item.id];

    // Only notify when an existing task changes
    // from one known status to another.
    if (
      previous &&
      previous.status !== null &&
      status !== null &&
      previous.status !== status
    ) {
      const change = {
        ...taskState,
        projectTitle,
        previousStatus: previous.status,
        newStatus: status,
      };

      if (onStatusChanged) {
        await onStatusChanged(change);
      }

      console.log(
        `Status changed: ${taskState.title} | ${previous.status} -> ${status}`
      );
    }

    currentState[item.id] = taskState;
  }

  // Save the new state after processing all changes.
  await saveState(currentState);

  console.log(
    `Checked ${items.length} tasks in ${projectTitle}`
  );
}

// Retrieve all completed tasks.
async function getCompletedTasks() {
  const { projectTitle, items } =
    await fetchProjectItems();

  const tasks = items
    .filter(
      (item) => item.status?.name?.toLowerCase() === "done"
    )
    .map((item) => ({
      title: item.content?.title ?? "Untitled task",
      url: item.content?.url ?? null,
      description: item.content?.body ?? "",
      contributors: getContributors(item.content),
    }));

  return {
    projectTitle,
    tasks,
  };
}

// Retrieve In Progress tasks belonging to the current sprint.
async function getInProgressTasks() {
  const {
    projectTitle,
    items,
    sprintIterations,
  } = await fetchProjectItems();

  const sprint = getCurrentSprint(sprintIterations);

  if (!sprint) {
    console.log("No active sprint found.");

    return {
      projectTitle,
      sprint: null,
      tasks: [],
    };
  }

  // Filter by BOTH status and current sprint.
  const matchingItems = items.filter((item) => {
    return (
      item.status?.name?.toLowerCase() === "in progress" &&
      item.sprint?.iterationId === sprint.id
    );
  });

  // Retrieve comments for all matching tasks.
  const tasks = await Promise.all(
    matchingItems.map(async (item) => {
      const content = item.content;
      let comments = [];

      if (
        content?.id &&
        ["Issue", "PullRequest"].includes(content.__typename)
      ) {
        comments = await fetchAllComments(content.id);
      }

      return {
        title: content?.title ?? "Untitled task",
        url: content?.url ?? null,
        description: content?.body ?? "",
        contributors: getContributors(content),
        comments,
      };
    })
  );

  console.log(
    `Found ${tasks.length} In Progress tasks in sprint "${sprint.title}".`
  );

  return {
    projectTitle,
    sprint,
    tasks,
  };
}

// Start the periodic GitHub project monitor.
async function startProjectMonitor(onStatusChanged) {
  while (true) {
    try {
      await checkProject(onStatusChanged);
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

module.exports = {
  startProjectMonitor,
  getCompletedTasks,
  getInProgressTasks,
};