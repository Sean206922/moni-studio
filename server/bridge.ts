import { randomBytes, randomUUID } from 'node:crypto'
import type { AgentAnswer, AgentCall } from '../shared/agent'

/** Shorter than any limit that a browser has for a request. */
const POLL = 25_000
/** A page asks again at once after every call. If none does for this long, there is none. */
const NO_PAGE = 4_000
/** A render may take a minute. */
const TIME_LIMIT = 100_000

interface Job extends AgentCall {
  id: string
  /** The page of this song has to do it. */
  song: string
  done: (answer: AgentAnswer) => void
}

/** Hands calls of an agent outside to the open page, because only the page can render and show drafts. One at a time. */
export class Bridge {
  /** Known to programs that can read the user's files. New with every start. */
  readonly token = randomBytes(32).toString('base64url')
  private queue: Job[] = []
  private readonly busy = new Map<string, Job>()
  private readonly waiting = new Map<string, (job: Job | null) => void>()

  ask(song: string, { tool, input, client }: AgentCall): Promise<AgentAnswer> {
    return new Promise((resolve) => {
      const job: Job = { id: randomUUID(), song, tool, input, client, done: finish }
      const timers = [
        setTimeout(() => {
          const isPageThere = this.waiting.has(song) || [...this.busy.values()].some((other) => other.song === song)
          if (!isPageThere) finish({ text: '软件没有打开。请用户运行 start.bat，并在浏览器里打开 music-ide', isError: true })
        }, NO_PAGE),
        setTimeout(() => finish({ text: '软件页面没有响应。请用户切换到 music-ide 的窗口，再试一次', isError: true }), TIME_LIMIT),
      ]
      const forget = () => {
        timers.forEach(clearTimeout)
        this.busy.delete(job.id)
        this.queue = this.queue.filter((other) => other !== job)
      }
      function finish(answer: AgentAnswer) {
        forget()
        resolve(answer)
      }
      this.queue.push(job)
      this.dispatch(song)
    })
  }

  /** What the page has to do next. Null after a while, and then it asks again. */
  next(song: string, gone: AbortSignal): Promise<Omit<Job, 'song' | 'done'> | null> {
    // A page that was opened later takes over.
    this.waiting.get(song)?.(null)
    return new Promise((resolve) => {
      const give = (job: Job | null) => {
        clearTimeout(timer)
        if (this.waiting.get(song) === give) this.waiting.delete(song)
        resolve(job && { id: job.id, tool: job.tool, input: job.input, client: job.client })
      }
      const timer = setTimeout(give, POLL, null)
      gone.addEventListener('abort', () => give(null))
      this.waiting.set(song, give)
      this.dispatch(song)
    })
  }

  answer(id: string, answer: AgentAnswer) {
    this.busy.get(id)?.done(answer)
  }

  /** The page of this song goes on with another one, and has to ask again. */
  release(song: string) {
    this.waiting.get(song)?.(null)
  }

  private dispatch(song: string) {
    const give = this.waiting.get(song)
    const job = give && this.queue.find((other) => other.song === song)
    if (!job) return
    this.queue = this.queue.filter((other) => other !== job)
    this.busy.set(job.id, job)
    give(job)
  }
}
