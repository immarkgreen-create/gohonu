// Local test of Honu's brain: real model call with the production persona,
// knowledge digest and web_search tool. node test/honu-e2e.mjs ["question"]
import Anthropic from "@anthropic-ai/sdk";
import { knowledge } from "../netlify/functions/chat.mjs";

const PERSONA_IMPORT = await import("../netlify/functions/chat.mjs");
const q = process.argv[2] || "We dock in Kahului on a cruise for one day — what should we do?";
const kn = knowledge();
console.log(`[knowledge] ${kn.length} chars (~${Math.round(kn.length / 4)} tokens)`);

const anthropic = new Anthropic();
// mirror chat.mjs request (persona string lives inside the module; rebuild minimal copy)
const sys = (await import("node:fs")).readFileSync("netlify/functions/chat.mjs", "utf8").match(/const PERSONA = `([\s\S]*?)`;/)[1];
let messages = [{ role: "user", content: `[visitor is on page: /islands/maui/]\n${q}` }];
let searches = 0, answer = "", rounds = 0;
for (let round = 0; round < 3; round++) {
  rounds++;
  const ms = anthropic.messages.stream({
    model: "claude-opus-4-8",
    max_tokens: 700,
    output_config: { effort: "low" },
    system: [
      { type: "text", text: sys },
      { type: "text", text: `KNOWLEDGE (GoHonu ground truth):\n${kn}`, cache_control: { type: "ephemeral", ttl: "1h" } },
    ],
    tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 2 }],
    messages,
  });
  const final = await ms.finalMessage();
  searches += final.content.filter((b) => b.type === "server_tool_use").length;
  answer = final.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  console.log(`[round ${rounds}] stop=${final.stop_reason} usage: in=${final.usage.input_tokens} out=${final.usage.output_tokens} cacheW=${final.usage.cache_creation_input_tokens} cacheR=${final.usage.cache_read_input_tokens}`);
  if (final.stop_reason === "pause_turn") { messages = [...messages, { role: "assistant", content: final.content }]; continue; }
  break;
}
console.log(`[searches used] ${searches}`);
console.log("\n--- HONU ---\n" + answer);
const words = answer.split(/\s+/).length;
console.log(`\n[checks] length=${words} words ${words <= 170 ? "✓" : "✗ TOO LONG"} | gohonu link: ${/\/(plan|guides|islands|stays)\//.test(answer) ? "✓" : "–"}`);
