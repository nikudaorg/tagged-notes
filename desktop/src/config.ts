import { z } from 'zod'

/** What a packaged desktop app is built for. The build script writes it next to the compiled main process. */
export const appConfigSchema = z.object({
  /** App name shown in the Dock, the menu bar and the app switcher. */
  name: z.string().trim().min(1),
  /** The local notes server the window shows. */
  serverUrl: z.url({ protocol: /^https?$/ }),
})
export type AppConfig = z.infer<typeof appConfigSchema>

export const appConfigFileName = 'app-config.json'
