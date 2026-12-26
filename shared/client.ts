/** What the window of the desktop program and its local service say to each other. */
export type FromService = { url: string } | { /** Where the window for choosing a folder starts. */ pickFrom: string }
export type ToService = 'stop' | { /** Null if the person closed that window. */ folder: string | null }
