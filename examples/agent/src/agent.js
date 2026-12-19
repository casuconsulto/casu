/** agent descriptor: where onboarding/kb/tools live for a blank-slate agent. */
export const AGENT = { name: "casu-example-agent", onboarding: "onboarding.md", kb: "kb/", tools: "tools.json" };
/** bootstrap checklist in read order. */
export function bootstrap() { return ["index.md", AGENT.onboarding, "kb/start.md", AGENT.tools]; }
