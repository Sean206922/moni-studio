import type { AgentAnswer } from '../shared/agent'
import { answerAgent, nextAgentCall } from './api'
import type { Session } from './session'

const RETRY = 5000

/** Does what an agent outside of the app asks for, one thing after the other, until the page retires. */
export async function serveOutside(session: Session, retired: AbortSignal) {
  while (!retired.aborted) {
    try {
      const call = await nextAgentCall(retired)
      if (!call) continue
      const answer = await session.ai.serve(call).then(
        (text): AgentAnswer => ({ text }),
        (e: Error): AgentAnswer => ({ text: e.message, isError: true }),
      )
      await answerAgent(call.id, answer)
    } catch {
      // The service is not running right now. Saving tells the user about it.
      await new Promise((done) => setTimeout(done, RETRY))
    }
  }
}
