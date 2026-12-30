#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { run } from './local.js'
import { toolDefinitions } from '@pressline/core'

const server = new Server({ name: 'pressline', version: '0.1.0' }, { capabilities: { tools: {} } })
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: toolDefinitions.map((tool) => ({
    ...tool,
    inputSchema: { ...tool.inputSchema, type: 'object' as const },
  })),
}))
// Serialize changes to the two JSON state files within this server.
let queue = Promise.resolve()
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const pending = queue.then(() => run(params.name, params.arguments ?? {}))
  queue = pending.then(
    () => {},
    () => {},
  )
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(await pending) }] }
  } catch (error) {
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: error instanceof Error ? error.message : 'Pressline failed',
        },
      ],
    }
  }
})
await server.connect(new StdioServerTransport())
