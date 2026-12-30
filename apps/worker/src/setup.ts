const mcpServers = (pressline: object) => JSON.stringify({ mcpServers: { pressline } }, null, 2)

/** Client configuration for the hosted Streamable HTTP server. */
export function hostedSetup(url: string, apiKey: string) {
  const authorization = 'Bearer ' + apiKey
  return {
    claude_code: `claude mcp add --scope user --transport http pressline ${url} --header "Authorization: ${authorization}"`,
    // Claude Desktop's config file starts local commands, so mcp-remote bridges to HTTP.
    claude_desktop: mcpServers({
      command: 'npx',
      args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH_HEADER}'],
      env: { AUTH_HEADER: authorization },
    }),
    cursor: mcpServers({ url, headers: { Authorization: authorization } }),
    codex: `[mcp_servers.pressline]\nurl = "${url}"\nhttp_headers = { Authorization = "${authorization}" }`,
  }
}

const script = '/path/to/pressline-mcp/packages/mcp-stdio/dist/index.js'

/** Client configuration for a local clone running over stdio. */
export const selfHostedSetup = {
  claude_code: `claude mcp add --scope user pressline -- node ${script}`,
  claude_desktop: mcpServers({ command: 'node', args: [script] }),
  cursor: mcpServers({ command: 'node', args: [script] }),
  codex: `[mcp_servers.pressline]\ncommand = "node"\nargs = ["${script}"]`,
}
