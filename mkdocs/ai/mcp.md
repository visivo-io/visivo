# Connect your agent with MCP

This is **your agent, your machine**: an external agent drives Visivo's project
tools. Your agent selects the model and pays for inference through its own
provider account or subscription. A provider key in Visivo is not required.

## Start the project server

[Install Visivo](../installation.md), then initialize a new project:

```bash
mkdir my-dashboard
cd my-dashboard
visivo init --bare
visivo serve
```

For an existing project, run `visivo serve` from its directory. Keep the process
running while your agent is connected. Its HTTP MCP endpoint is:

```text
http://localhost:8000/api/mcp/
```

If you start `visivo serve --port 8001`, use port `8001` in the client configuration.
`VISIVO_HOST` selects a Cloud deployment; it does not change this local address.
The local MCP endpoint does not require device authorization. Keep access to the
development server limited to trusted clients.

## Or let your client start Visivo

Some clients start an MCP server themselves and talk to it over stdio. For
these, use `visivo mcp` instead of `visivo serve`. Do not run both for one
project.

```bash
visivo mcp --working-dir /path/to/my-dashboard
```

`visivo mcp` serves the same tools as the HTTP endpoint. It also serves the
local web app at `http://localhost:8000`, where you review and commit the drafts
your agent writes. Pass `--port` to use a different port. If the port is in use,
the command stops and tells you so.

A client can start the command from any directory, so always pass
`--working-dir`. The command writes its output to `target` in that directory
unless you pass `--output-dir`.

The command writes only MCP messages to standard output. Logs go to standard
error. It ends when the client closes standard input, and drafts that you did
not commit end with it.

Most stdio clients take a command and its arguments. With
[uv](https://docs.astral.sh/uv/) installed, a client can run Visivo without a
separate install:

```json
{
  "mcpServers": {
    "visivo": {
      "command": "uvx",
      "args": ["visivo", "mcp", "--working-dir", "/path/to/my-dashboard"]
    }
  }
}
```

If Visivo is already installed, use `"command": "visivo"` and drop `"visivo"`
from `args`. For Claude Code, from the project directory:

```bash
claude mcp add visivo -- visivo mcp
```

## Connect a client

The examples in this section use the HTTP endpoint of `visivo serve`.

### Claude Code

From the project directory, register the HTTP server:

```bash
claude mcp add --transport http visivo http://localhost:8000/api/mcp/
```

Open Claude Code and use `/mcp` to check that `visivo` is connected. See
[Claude Code's MCP setup](https://code.claude.com/docs/en/mcp) for configuration scopes.

#### The Visivo plugin for Claude Code

The Visivo plugin adds the same server and three skills in one step. The skills
tell Claude Code how to work on a project through its YAML files and the CLI,
how to write drafts through the MCP tools, and how to deploy when you ask.

```bash
claude plugin marketplace add visivo-io/visivo --sparse .claude-plugin claude-plugin
claude plugin install visivo@visivo
```

With the plugin you do not need `claude mcp add`: the plugin registers the server.
Run `visivo serve` in your project directory, start Claude Code there, and use
`/mcp` to check that `plugin:visivo:visivo` is connected. If the server uses a
different port, run `/plugin configure visivo@visivo` and set the URL.

If the server does not connect, the skills still work: Claude Code edits the
YAML files and runs `visivo compile` and `visivo run`. The
[plugin README](https://github.com/visivo-io/visivo/blob/main/claude-plugin/README.md)
lists what the plugin contains, what it runs and what it sends.

### Cursor

Merge this entry into your project's `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "visivo": {
      "url": "http://localhost:8000/api/mcp/"
    }
  }
}
```

Enable the server in Cursor's MCP settings and confirm its tools are available.
See [Cursor's MCP guide](https://cursor.com/docs/mcp).

### Gemini CLI

Merge this entry into `.gemini/settings.json` in the project. `httpUrl` selects
Streamable HTTP rather than SSE:

```json
{
  "mcpServers": {
    "visivo": {
      "httpUrl": "http://localhost:8000/api/mcp/"
    }
  }
}
```

Start Gemini CLI in the project and use `/mcp` to check the connection. See
[Gemini CLI's MCP guide](https://geminicli.com/docs/tools/mcp-server/) for settings
and tool approvals.

## Connect to Visivo Cloud

Point the same clients at your Cloud deployment instead of a local server. For
Claude Code:

```bash
claude mcp add --transport http visivo https://app.visivo.io/api/mcp/
```

Unlike the local endpoint, the Cloud endpoint requires authorization. The first
time your client connects, your browser opens and asks you to sign in and approve
it. The client handles the rest with OAuth 2.1, and no key goes in its
configuration.

A few things differ from a local server:

- **One connection reaches every account you belong to.** Call `list_projects`,
  then pass its `project_id` to each project tool.
- **Changes go to a draft.** The projects `list_projects` returns are deploys,
  which cannot change. Call `start_edit` to get your draft of one, and pass the
  draft's `project_id` to the tools that write. If changes on that branch need a
  pull request, `create_branch` puts your draft on a new branch instead. Nothing
  commits or merges until a person does it in Visivo.
- **Your role still applies.** A connection can only change what you can change in
  the editor, and it cannot edit a protected default branch.
- **`check_runs` answers at once.** If a build is still running it returns
  `settled: false`, so call it again until the build finishes.
- **Warehouse tools have 45 seconds.** `query_source`, `preview_table`,
  `preview_insight`, `describe_source`, `profile_columns`, `profile_model`,
  `infer_columns` and `screenshot_dashboard` run in Visivo's runner, which has the
  warehouse drivers and a browser. A call that takes longer is stopped, and the
  error says to ask for less, for example with a `LIMIT`.

To disconnect a client, remove it from the client's MCP settings. Access also ends
when you leave the account.

## Discover and use the tools

The server supports `initialize`, `tools/list`, and `tools/call` over JSON-RPC.
Your client handles that exchange. **`tools/list` is the authoritative list for
the Visivo version you are running.**

The registry provides four operations across eleven project object types:
Sources, Models, Metrics, Dimensions, Relations, Insights, charts, Tables,
Markdown, Inputs, and Dashboards.

| Operation | Examples | Behavior |
| --- | --- | --- |
| List | `list_models`, `list_insights` | Read existing objects, including drafts |
| Get | `get_model`, `get_insight` | Read an object's configuration by `name` |
| Validate | `validate_model`, `validate_insight` | Check a full `config` without saving |
| Write | `write_model`, `write_insight` | Create or replace a full object as a draft |

Additional tools include `get_schema`, `read_skill`, `list_runs`, and `get_run`.
Theme tools read, validate, and replace the whole project's theme rather than a
named object.

Each tool in `tools/list` carries a `title` and MCP annotations, so your client
can decide which calls need approval:

| Annotation | Value |
| --- | --- |
| `readOnlyHint` | `true` for every tool that only reads, including `validate_*`. `false` for `write_*`. |
| `destructiveHint` | `true` for `write_*`, because a write replaces the draft of the object. `false` for every read. |
| `openWorldHint` | `true` for tools that return data from a Source: `query_source`, `preview_*`, `describe_source`, `profile_*`, `infer_columns`, `score_candidates` and `screenshot_dashboard`. Also `true` for `write_model`, `write_relation`, `write_insight` and `write_input`, because each checks the draft against the Source and returns what the Source answered. `false` for the rest. |

Ask the agent to read existing objects, call `get_schema` before authoring a new
type, validate non-trivial configuration, then write a draft. For example, the
arguments to `get_schema` are:

```json
{"type": "models"}
```

Singular names such as `model` work too. The response contains fields and required
values for that type, without copying the entire project schema into context.
Large Plotly schemas are omitted; `validate_insight` and `validate_chart` check
rendering properties.

`write_*` accepts `{"config": {...}}` and replaces the object's configuration,
so read it first. Failures return MCP results with `isError: true`; inspect the
message instead of assuming a write succeeded.

Try this request:

> Use Visivo MCP tools to read my Sources and Models. Read the relevant skill
> and schema, then draft an Insight of monthly revenue using the existing revenue
> definition. Validate it and leave the changes for me to review.

Open **Agent** to inspect **External MCP calls**, then review the drafts in
Workspace. If automatic runs are off, start a run yourself. The agent can inspect
`list_runs` and `get_run` for results and errors, but it has no tool to start a run,
commit, deploy, or delete. Review the built result and choose **Commit** or discard
the changes. See [the draft boundary](../ai-usage.md#you-review-and-commit).

## Project guidance and skills

`visivo init --bare` creates `AGENTS.md` alongside the project file. Add naming
rules, preferred sources, and business definitions. An existing brief is
preserved. Ask an external agent to read it with its own file-reading capability.

Skills ship with Visivo; `init` does not copy them into the project. The built-in
loop receives their index and reads relevant skills on demand. External clients
can discover the same packaged guidance with `resources/list` and `resources/read`,
or call `read_skill` with a name such as `build-a-model`. Use your client's
resource browser to discover the available skills. Project guidance is not
permission to bypass [your request or the draft boundary](../ai-usage.md#shared-projects-and-prompt-injection).

## If the connection fails

- Confirm `visivo serve` is running in the intended project and the port matches
  the configuration. Keep the trailing `/api/mcp/` path.
- For `visivo serve`, use HTTP transport, not an SSE `/sse` URL. For a client
  that starts the server itself, use the `visivo mcp` command.
- If `visivo mcp` stops with a message that the port is in use, stop the other
  server or pass `--port`.
- Reconnect the client after changing settings or restarting the server.
- To check tool discovery directly:

```bash
curl -sS http://localhost:8000/api/mcp/ \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

A successful response contains `result.tools`. Listing tools does not start
inference or change the project.
