// A short list of MCP servers that suit a family and are known to behave. Being on the list
// doesn't skip anything: every server still goes through the same address checks, tool vetting
// and the parent's own choice of tools, and nothing is pinned until the parent approves it.

export interface CatalogueEntry {
  preset: string;
  name: string;
  kind: "mcp" | "kin";
  /** The address, or an example to edit (placeholder: the parent fills in their own host). */
  url: string;
  urlIsExample: boolean;
  allowLan: boolean;
  tokenEnv: string;
  needsToken: boolean;
  about: string;
  /** What to do on the other side first. */
  setup: string[];
}

export const CATALOGUE: CatalogueEntry[] = [
  {
    preset: "home-assistant", name: "Home Assistant", kind: "mcp",
    url: "http://homeassistant.local:8123/api/mcp", urlIsExample: true, allowLan: true,
    tokenEnv: "KITH_CONN_HA_TOKEN", needsToken: true,
    about: "Home Assistant's own MCP server. It offers the devices exposed to Assist, so expose only the ones in their room.",
    setup: [
      "In Home Assistant: Settings › Devices & services › Add integration › “Model Context Protocol Server”.",
      "Settings › Voice assistants › Expose: leave only the child's room devices exposed.",
      "Make a separate, non-admin user for Kith and create a long-lived access token on its profile page.",
      "If Home Assistant isn't on https, tick “This is on our home network”.",
    ],
  },
  {
    preset: "kin", name: "Kin (calendar, chores, reminders)", kind: "kin",
    url: "https://kin.example/mcp", urlIsExample: true, allowLan: false,
    tokenEnv: "KITH_CONN_KIN_TOKEN", needsToken: true,
    about: "The family kitchen display. Reading today's plan, events, chores and reminders is a good start; adding a reminder is the only change most families allow.",
    setup: ["In Kin, make an MCP token for Kith and put it in the token box (or the server's environment)."],
  },
  {
    preset: "microsoft-learn", name: "Microsoft Learn docs", kind: "mcp",
    url: "https://learn.microsoft.com/api/mcp", urlIsExample: false, allowLan: false,
    tokenEnv: "", needsToken: false,
    about: "Searches Microsoft's official documentation. Read-only, no account. Handy for coding and computing homework.",
    setup: [],
  },
  {
    preset: "deepwiki", name: "DeepWiki (open-source code explained)", kind: "mcp",
    url: "https://mcp.deepwiki.com/mcp", urlIsExample: false, allowLan: false,
    tokenEnv: "", needsToken: false,
    about: "Explains public open-source projects on GitHub. Read-only, no account. For a child who codes.",
    setup: [],
  },
];
