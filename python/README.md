# SpanMint Python client

Send traces to a running [SpanMint server](https://github.com/prvn-ramesh/SpanMint) from Python 3.10 or later. The client uses the Python standard library. The dashboard and database run separately on the Node.js server.

## Quick start

Install the client with `python -m pip install spanmint`. Create a project API key in SpanMint and set `SPANMINT_KEY` in your environment. The default server is `http://127.0.0.1:3000`. Set `SPANMINT_URL` to an HTTPS URL for a remote server.

```python
from spanmint import SpanMint

client = SpanMint()
with client.trace("assistant", sessionId="demo-1", type="AGENT") as trace:
    trace["input"] = "Which city is the capital of France?"
    with trace.span("lookup", type="TOOL") as span:
        span["output"] = "Paris"
    trace["output"] = span["output"]

print(trace["id"])
```

For completed calls, use `client.send_trace("chat", latencyMs=125, tokens=48, cost=0.001)`. It returns the trace ID. Both methods accept SpanMint JSON fields such as `sessionId`, `userId`, `model`, `tags`, and `metadata`. Supplying the same ID replaces that trace within the project.

The context managers measure elapsed time and mark failures with `status="error"`. They leave exception text out of the trace. Only supply data that is safe to store. Delivery is synchronous with a default timeout of five seconds. Handle `SpanMintError` for failed submissions. If your application raises an exception, the client attempts delivery before propagating that exception.

## License and credits

Apache-2.0. SpanMint is an independent project inspired by [Langfuse](https://langfuse.com/) and [Langfuse Lite](https://langfuse.com/docs/langfuse-lite). It uses its own trace API.
