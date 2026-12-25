/** What an agent outside of the app, such as Claude Code, asks the open page to do. */
export interface AgentCall {
  tool: string
  input: Record<string, unknown>
  /** The name of the program, for the user. */
  client: string
}

export interface AgentAnswer {
  text: string
  isError?: boolean
}

/** How the app's own agent introduces itself when it works through Claude Code. */
export const OWN_AGENT = 'Agent'
