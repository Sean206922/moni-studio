import { homedir } from 'node:os'
import path from 'node:path'

/** Where the running app says how to reach it. Outside of every song folder, so that it is never shared with a song. */
export const AGENT_FILE = path.join(homedir(), '.music-ide', 'agent.json')
