# Visivo plugin for Claude

This plugin lets Claude build and change a [Visivo](https://visivo.io) project.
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

The plugin does not install Visivo. For a local project, [install Visivo](https://docs.visivo.io/installation/) first.
For a project in Visivo Cloud, you need only a Visivo Cloud account.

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

## Three ways to change a project

- **Files.** Claude edits your YAML files. You see each change in your editor and in `git diff`.
- **Local drafts.** Claude writes through the local MCP tools. Each write is a draft that you commit or discard in the workspace at http://localhost:8000.
- **Cloud drafts.** Claude writes through the Visivo Cloud MCP tools. Each write goes to your draft of a cloud project, which you commit in Visivo Cloud.

Tell Claude which way you want. The skills tell Claude not to use two ways on the same object in one task.

## Deploy and the `source` label

When you ask for a deploy, the `deploy` skill runs `VISIVO_AUTHORIZE_SOURCE=plugin visivo authorize`.
The CLI then adds `source=plugin` to the authorize URL that it opens.
The label says only that the authorization started from this plugin.
Visivo Cloud uses it only to count authorizations. Any tool can set the label, so it gives no access and no benefit.
The CLI sends it only when telemetry is on. Run `visivo telemetry off` to stop it.

## What the plugin does not contain

- **A stdio MCP server.** A `visivo mcp` stdio command is in review and is not in a release. This plugin uses the HTTP endpoint, which is in each current release.

## Develop the plugin

```bash
claude plugin validate --strict ./claude-plugin
claude plugin validate --strict .
claude --plugin-dir ./claude-plugin
uv run pytest tests/test_claude_plugin.py
```

The release workflow writes the Visivo version into `.claude-plugin/plugin.json`.
Claude Code keeps a user on the version that the manifest names, so do not edit the version by hand.

## Links

- [Documentation](https://docs.visivo.io/ai/mcp/)
- [Issues](https://github.com/visivo-io/visivo/issues)
- [Privacy](https://visivo.io/privacy)
- [Terms](https://visivo.io/terms)
