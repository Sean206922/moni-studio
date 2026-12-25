import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { readFile } from 'node:fs/promises'
import type { AgentAnswer } from '../shared/agent'
import { AGENT_FILE } from './agentFile'
import { agentTools } from './agentTools'

/** Started by Claude Code and other MCP clients. Finds the running app, wherever its port is, and passes the calls on. */
async function ask(tool: string, input: Record<string, unknown>, client: string): Promise<AgentAnswer> {
  try {
    const { port, token } = JSON.parse(await readFile(AGENT_FILE, 'utf8'))
    const res = await fetch(`http://127.0.0.1:${port}/agent`, { method: 'POST', headers: { 'x-agent-token': token }, body: JSON.stringify({ tool, input, client }) })
    if (res.ok) return await res.json()
  } catch {
    // No file, or nobody listens at that port any more.
  }
  return { text: '软件没有打开。请用户运行 start.bat 打开 music-ide', isError: true }
}

serveStdio(() => agentTools(ask))
