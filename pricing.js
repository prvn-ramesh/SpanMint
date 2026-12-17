const DEFAULT_URL =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

// Fallback rates (USD per token) for offline / disabled remote fetch.
const FALLBACK = {
  "gpt-4o": [2.5e-6, 1e-5],
  "gpt-4o-mini": [1.5e-7, 6e-7],
  "gpt-4.1": [2e-6, 8e-6],
  "gpt-4.1-mini": [4e-7, 1.6e-6],
  "o3-mini": [1.1e-6, 4.4e-6],
  "text-embedding-3-small": [2e-8, 0],
  "text-embedding-3-large": [1.3e-7, 0],
  "claude-3-5-sonnet": [3e-6, 1.5e-5],
  "claude-3.5-sonnet": [3e-6, 1.5e-5],
  "claude-3-7-sonnet": [3e-6, 1.5e-5],
  "claude-3-5-haiku": [8e-7, 4e-6],
  "claude-sonnet-4": [3e-6, 1.5e-5],
  "claude-opus-4": [1.5e-5, 7.5e-5],
  "gemini-2.5-pro": [1.25e-6, 1e-5],
  "gemini-2.5-flash": [1.5e-7, 6e-7],
  "gemini-2.0-flash": [1e-7, 4e-7],
};

const rates = new Map(Object.entries(FALLBACK));

async function refreshPricing() {
  const url = process.env.MODEL_PRICING_URL?.trim() || DEFAULT_URL;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || typeof data !== "object") return;
    for (const [key, entry] of Object.entries(data)) {
      if (!entry || typeof entry !== "object") continue;
      const inp = Number(entry.input_cost_per_token);
      const out = Number(entry.output_cost_per_token);
      if (Number.isFinite(inp) && inp >= 0 && Number.isFinite(out) && out >= 0) {
        rates.set(key.toLowerCase(), [inp, out]);
      }
    }
  } catch {
    // Keep fallback / previously cached rates when offline or blocked.
  }
}

if (process.env.AUTO_MODEL_PRICING !== "false") {
  refreshPricing();
  setInterval(refreshPricing, 86400000).unref();
}

function lookupRate(model) {
  if (!model || typeof model !== "string") return null;
  const m = model.trim().toLowerCase();
  if (rates.has(m)) return rates.get(m);
  const stripped = m.replace(/^(openai|anthropic|google|gemini|bedrock|vertex_ai|azure)\//, "");
  if (rates.has(stripped)) return rates.get(stripped);
  const noDate = stripped.replace(/-\d{4}-\d{2}-\d{2}$|-\d{8}$|-v\d+:\d+$/, "");
  if (rates.has(noDate)) return rates.get(noDate);
  return null;
}

export function estimateCost(model, { inputTokens, outputTokens, tokens } = {}) {
  const pair = lookupRate(model);
  if (!pair) return 0;
  const [inRate, outRate] = pair;
  if (inputTokens != null || outputTokens != null) {
    return (Number(inputTokens) || 0) * inRate + (Number(outputTokens) || 0) * outRate;
  }
  const total = Number(tokens) || 0;
  return total > 0 ? total * ((inRate + outRate) / 2) : 0;
}
