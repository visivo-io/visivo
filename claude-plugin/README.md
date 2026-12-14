# Visivo plugin for Claude

[Visivo](https://visivo.io) is BI as code. Sources, models, metrics, charts and dashboards are YAML files in your repository.
This plugin lets Claude build and change a Visivo project.
It gives Claude four skills and two MCP connections: your local Visivo server and Visivo Cloud.

## What the plugin contains

| Part | What it does |
| --- | --- |
| `project-files` skill | Edits the project YAML and runs `visivo compile`, `visivo run`, `visivo test` and `visivo serve`. |
| `mcp-drafts` skill | Uses the MCP tools to read the project and write drafts that you review in the browser. |
| `deploy` skill | Runs `visivo authorize` and `visivo deploy`. Claude uses it only when you ask for a deploy. |
| `cloud-projects` skill | Uses the Visivo Cloud MCP tools to read the projects in your account and write drafts that you review in Visivo Cloud. |
| `visivo` MCP server | Connects to the HTTP MCP endpoint of your running `visivo serve`. |
| `visivo-cloud` MCP server | Connects to Visivo Cloud at `https://app.visivo.io/api/mcp/`. You sign in before it works. |

The plugin is four skill files and two MCP server entries. It has no hooks, no scripts and no executables.

## Requirements

For a project in Visivo Cloud, you need only a [Visivo Cloud](https://app.visivo.io) account.

For a local project:

- A session where Claude can run the `visivo` command in your shell, for example Claude Code. The local MCP server runs on your machine.
- Visivo 2.3.3 or later. The plugin does not install Visivo. [Install Visivo](https://docs.visivo.io/installation/) first.
- A Visivo project: a directory that has `project.visivo.yml`. If the directory has no project, Claude asks before it runs `visivo init --bare`.
- A Visivo Cloud account, only for the `deploy` skill.

## Where each part works

| Part | Claude Code | Cowork | Claude on the web, desktop and mobile |
| --- | --- | --- | --- |
| `cloud-projects` skill and `visivo-cloud` server | Yes. Sign in with `/mcp`. | Yes. Connect it under **Connectors** on the plugin page. | Yes. Connect it under **Connectors** on the plugin page. |
| `project-files` and `deploy` skills | Yes | Only in a session that can run the `visivo` CLI | No. These skills need a shell. |
| `mcp-drafts` skill and `visivo` server | Yes | Only if the session can reach the default address. Cowork does not ask for a different address. | No. Claude ignores a server address that you configure. |

## Install

Run these commands in your shell:

```bash
claude plugin marketplace add visivo-io/visivo --sparse .claude-plugin claude-plugin
claude plugin install visivo@visivo
```

`--sparse` downloads only the plugin directories and the files at the top level of the repository, about 3 MB.
Without it, the command downloads all files of the Visivo repository, more than 150 MB.

## Connect the local MCP server

1. Run `visivo serve` in your project directory. Keep it running.
2. Start Claude Code in the same directory.
3. Run `/mcp`. The server shows as `plugin:visivo:visivo`.

The plugin connects to `http://localhost:8000/api/mcp/`.
If you start the server with `--port`, run `/plugin configure visivo@visivo` and set the URL to that port.
The local endpoint has no authorization. Keep the server on a machine that you trust.

The skills also work when no server runs. Claude then edits the YAML files and runs the CLI.

## Connect Visivo Cloud

The `visivo-cloud` server is the Visivo Cloud MCP endpoint, `https://app.visivo.io/api/mcp/`.
It needs a [Visivo Cloud](https://app.visivo.io) account.

1. In Claude Code, run `/mcp`, select `plugin:visivo:visivo-cloud` and authenticate.
   In Cowork and in Claude on the web, connect it under **Connectors** on the plugin page.
2. Your browser opens Visivo Cloud. Sign in and approve the connection.

The connection uses OAuth. The plugin holds no key, and you put no key in a file.
Until you sign in, Claude sends no project data to Visivo Cloud. Claude Code contacts the address when a session starts, to see if the server needs sign-in.

### What the Visivo Cloud connection can do

The connection acts as you. It reaches only the accounts and projects that you can reach, with your role.
When Claude calls a tool, the tool arguments go to Visivo Cloud, and the result comes back to Claude.

- **Read.** It lists your projects and branches. It reads project objects, build status and theme.
- **Query.** It runs queries on the sources of a project, profiles columns and takes a screenshot of a dashboard. Query results go to Claude.
- **Write drafts.** It opens your draft of a project and writes objects to the draft. A write can start a build of the draft.
- **Create.** It can create a branch, create a project, and store a small table that you give Claude as a CSV file and a source in a draft.

It has no tool that commits, merges, deploys or deletes. You review each draft in Visivo Cloud and commit it there.
Visivo Cloud keeps a record of tool calls: the tool, the object and the outcome.
For a query, a data preview or a screenshot, it also keeps the request and the result as a job record of the project.
It counts each call for product analytics with the tool name, the outcome and the duration. The count does not include the arguments or the result.
The [privacy policy](https://visivo.io/privacy) says what Visivo stores.
To disconnect in Claude Code, run `/mcp`, select the server and clear the authentication. In Cowork and on the web, disconnect it under **Connectors**.

## Example prompts

- "Add a bar chart of revenue by month to my Visivo project. Run the project and tell me which files changed."
- "Use the Visivo MCP tools to explore my source. Draft a model and a chart for it, and I will review the drafts."
- "`visivo run` fails. Find the cause and correct it."
- "Deploy this project to Visivo Cloud on the branch `staging`."
- "Find my sales project in Visivo Cloud. Add a chart of weekly signups to my draft, and I will commit it in Visivo Cloud."

## Three ways to change a project

- **Files.** Claude edits your YAML files. You see each change in your editor and in `git diff`.
- **Local drafts.** Claude writes through the local MCP tools. Each write is a draft that you commit or discard in the workspace at http://localhost:8000.
- **Cloud drafts.** Claude writes through the Visivo Cloud MCP tools. Each write goes to your draft of a cloud project, which you commit in Visivo Cloud.

Tell Claude which way you want. The skills tell Claude not to use two ways on the same object in one task.

## What the plugin runs, sends and stores

The plugin has no code of its own, so it collects no data. Its skills tell Claude to use the Visivo CLI, the local MCP server and Visivo Cloud. This section lists what the CLI and the local MCP server do. [What the Visivo Cloud connection can do](#what-the-visivo-cloud-connection-can-do) covers Visivo Cloud.

**Commands.** Claude runs these commands in your shell: `visivo --version`, `visivo init --bare`, `visivo compile`, `visivo run`, `visivo test`, `visivo serve`, `visivo authorize` and `visivo deploy`.
`visivo run` runs the queries of your project on the data sources that your project names.

**The local MCP server.** The `visivo` server connects only to the URL that you set. The default is your own machine.
The MCP tools read your project and run read-only queries on your sources. The rows that a tool returns go to Claude.
An MCP write makes a draft. The MCP server has no tool that commits, deploys or deletes.
The `read_skill` tool returns guidance text from the Visivo package that you installed. It does not download text.
The `screenshot_dashboard` tool starts a headless browser on your machine, opens a dashboard of your local server and returns the image to Claude.
It works only when you installed Visivo with the `screenshot` extra. On first use, Visivo downloads the Chromium browser, about 260 MB.

**Deploy.** The local skills send nothing to Visivo Cloud until you ask for a deploy.
`visivo authorize` opens a Visivo Cloud page in your browser and waits on `localhost:5001` for the token. The CLI stores the token in `~/.visivo/profile.yml`. The skill tells Claude not to print, read or copy it.
The URL of that page carries the host name of your computer. The page shows it as the device name, and you can change it before you authorize. It becomes the name of the token.
When telemetry is on, the URL also carries the machine id of the CLI telemetry. Visivo Cloud then links that id to your account, so the telemetry of this machine is no longer anonymous to Visivo.
`visivo deploy` sends the project and its data to Visivo Cloud at `app.visivo.io`, where other people on your account can see it.

**The `source` label.** When you ask for a deploy, the `deploy` skill runs `VISIVO_AUTHORIZE_SOURCE=plugin visivo authorize`.
The CLI then adds `source=plugin` to the authorize URL that it opens.
The label says only that the authorization started from this plugin.
Visivo Cloud uses it only to count authorizations. Any tool can set the label, so it gives no access and no benefit.
The CLI sends it only when telemetry is on.

**Telemetry.** Visivo collects usage telemetry, with or without this plugin. An event from the CLI or from `visivo serve` has a random machine id. An event from your browser has a random browser id. No event has your email address, a file, a query or a query result.

- The CLI sends one event for each command: the command name, its arguments with each value replaced, the duration and the result.
- The CLI sends one event the first time it runs on a machine.
- `visivo serve` sends events for the API requests that it gets, and for the actions that you do in the workspace in your browser. A workspace event can have the name or the title of the object that you open or change, for example the name of a dashboard.
- The pages that `visivo serve` shows send onboarding events from your browser to `e.visivo.io`. Each has the properties that the PostHog browser library adds, for example the browser and the address of the page on your local server.

[Telemetry](https://docs.visivo.io/topics/telemetry/) describes what Visivo collects. Run `visivo telemetry off` to stop all of it. That command also stops the machine id and the `source` label in the authorize URL.

## What the plugin does not contain

- **A stdio MCP server.** Visivo releases after 2.3.4 have a `visivo mcp` command that serves MCP over stdio. This plugin does not start it. The plugin uses the HTTP endpoint of `visivo serve`.

## Support

- [Contact Visivo](https://visivo.io/contact) for a question or a security concern.
- [Open an issue](https://github.com/visivo-io/visivo/issues) for a bug.
- [Documentation](https://docs.visivo.io/ai/mcp/)
- [Privacy](https://visivo.io/privacy)
- [Terms](https://visivo.io/terms)

## License

GPL-3.0-only. The LICENSE file in this directory has the full text. It is the license of the Visivo repository.

## Develop the plugin

```bash
claude plugin validate --profile directory --strict ./claude-plugin
claude plugin validate --strict .
claude --plugin-dir ./claude-plugin
uv run pytest tests/test_claude_plugin.py
```

The release workflow writes the Visivo version into `.claude-plugin/plugin.json`.
Claude Code keeps a user on the version that the manifest names, so do not edit the version by hand.
