# SpanMint

Lightweight AI observability in one Node.js process. No build step, external asset requests, or separate database service required.

SpanMint has three views. **Home** summarizes recent activity, **Tracing** lets you inspect individual spans, and **Sessions** groups related calls. Use the theme switch in the top right to choose light or dark mode.

## Run locally

Use Node.js 22.13 or newer and a modern browser.

```sh
npm ci
npm start
```

Open [SpanMint](http://127.0.0.1:3000). The signed-out demo generates synthetic data in the browser. Select **Get started** to create your own empty project. Use the sidebar project selector to switch projects or create a team.

## Run with Docker

```sh
docker run -d -p 3000:3000 -v spanmint_data:/data ghcr.io/prvn-ramesh/spanmint:latest
```

Or with [compose.yml](compose.yml):

```sh
docker compose up -d
```

SQLite data is persisted in `/data/spanmint.sqlite`. Pass `-e DATABASE_URL=postgresql://...` to use PostgreSQL instead.

## Storage

Copy `.env.example` to `.env` to override the defaults. Restart after changes.

| DATABASE_URL | Storage |
| --- | --- |
| Missing or blank | Local file `spanmint.sqlite` |
| `sqlite:///data/local.sqlite` | Relative path under the working directory |
| `sqlite:////var/lib/spanmint/data.sqlite` | Absolute path |
| `postgresql://user:password@localhost:5432/spanmint` | Existing PostgreSQL database with table creation privileges |

Changing the URL switches databases. Existing records stay in the previous database.

## Access

Roles apply to every project in the team. Owners and admins can create projects, manage API keys, invite members, and change or remove non-owner teammates. Members can also enter traces. Viewers have read-only access.

Under **Team**, enter an email, select a role, then share the single-use invitation link privately with the recipient. They must sign up or log in using the same address. Links expire after seven days. Generating a replacement invalidates the previous link.

This version targets local or trusted networks. Signups are open. Email delivery, mailbox verification, password recovery, SSO and project-specific role overrides are not implemented. For shared access configure HOST and PORT, use HTTPS with SECURE_COOKIE=true, and restrict access upstream. Trace contents are stored as submitted. Remove secrets and sensitive data before ingestion.

## Python client

The [Python client](python/README.md) sends traces to a running SpanMint server. Install it from [PyPI](https://pypi.org/project/spanmint/) using Python 3.10 or later.

```sh
python -m pip install spanmint
```

For local development, install from the repository root with `python -m pip install .`. Set `SPANMINT_KEY` to a project API key. Set `SPANMINT_URL` if the server is outside the default local address.

```python
from spanmint import SpanMint

with SpanMint().trace("assistant", sessionId="demo-1", type="AGENT") as trace:
    with trace.span("lookup", type="TOOL") as span:
        span["output"] = "Paris"
    trace["output"] = span["output"]
```

## Send a trace over HTTP

Generate a project key in **API keys**, then set SPANMINT_KEY in your application environment. The key is displayed once. Send one JSON trace per request.

```sh
curl -X POST http://127.0.0.1:3000/api/traces \
  -H "Authorization: Bearer $SPANMINT_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "id":"example-1",
    "name":"chat-completion",
    "sessionId":"conversation-42",
    "userId":"user-1",
    "model":"gpt-4o",
    "latencyMs":520,
    "tokens":145,
    "cost":0.002,
    "status":"success",
    "input":"Hello",
    "output":"How can I help?",
    "spans":[{"name":"generate","latencyMs":495}]
  }'
```

Only name is required. Supply an ISO 8601 timestamp in `timestamp` or use server receipt time. Status accepts `success` and `error`. Provide cost in USD. Missing numeric metrics default to zero. Reusing an ID replaces the trace in that project. The response contains the trace ID. SpanMint uses its own JSON format and does not implement OTLP or the Langfuse SDK protocol.

Refresh **Home** to see recent activity. Click a metric to chart it. **Tracing** shows summary stats (total traces, success rate, P95 latency, total cost), search, `Name`/`Type`/`Trace Name` filters, quick toggles, manual entry, and span details. **Sessions** groups traces with a sessionId. Live views and totals use the latest 5,000 traces in the selected time window and display a notice when truncated.

## Tests

Run `npm test` for API integration tests against temporary SQLite. To include browser checks, run `npx playwright install chromium` then `BROWSER_TEST=1 npm test`. Set TEST_DATABASE_URL to an empty disposable PostgreSQL database for PostgreSQL integration tests. Tests create tables and leave test records in that database.

## Trace explorer

Tracing displays summary stats (**Total traces**, **Success rate**, **P95 latency**, **Total cost**) above the search bar and lists root traces as top-level rows, with a toggle on each row to expand and inspect its child observations underneath. Optional root fields include `type`, `environment`, `traceName`, and `tags` (a string array). Supply a flat `spans` array with `id` and `parentId` for nested calls. A span may include `type`, `name`, `startMs` relative to the trace, `latencyMs`, `status`, `input`, `output`, `metadata`, and usage metrics.

Use the `Name`, `Type`, and `Trace Name` dropdowns beside the search bar for quick filtering, or enter a query such as `level:error -env:staging latency:>2` to filter by any other field. Query latency is in seconds. The table searches previews of input and output (180 characters) and metadata (1,024 characters). Click a row to load the full record.

The Tracing view stops after 5,000 traces or the trace that brings the observation count to 20,000. The refresh selector defaults to Off and remembers the interval in this browser. Polling pauses while the tab is hidden or a dialog is open.

## Credits and inspiration

[Langfuse](https://langfuse.com/) inspired the trace explorer, filters, and team workflows. [Langfuse Lite](https://langfuse.com/docs/langfuse-lite) inspired the single-process, SQLite-first setup. [Arize Phoenix](https://github.com/Arize-ai/phoenix) and [MLflow](https://github.com/mlflow/mlflow) also informed the local development and tracing experience.

SpanMint is an independent project. These references acknowledge design inspiration and do not imply affiliation, endorsement, or SDK compatibility.

## License

SpanMint and its Python client are licensed under [Apache-2.0](LICENSE). Third-party libraries and assets retain their own licenses. See [third-party notices](THIRD_PARTY_NOTICES.md).

## Python release checks

From the repository root, run `python -m build` and `python -m twine check --strict dist/*` with build and Twine installed. Install the wheel in an empty environment and run `python -m unittest discover -s test -p 'test_client.py'` with Node and npm dependencies installed. The tests start an isolated in-memory server.

Maintainers can release a version matching `pyproject.toml` by pushing a `python-vX.Y.Z` tag. The [release workflow](.github/workflows/publish.yml) uses the PyPI trusted publisher for this repository and the `pypi` environment.
