declare module 'ansi-to-html' {
  export interface AnsiToHtmlOptions {
    fg?: string
    bg?: string
    newline?: boolean
    escapeXML?: boolean
    stream?: boolean
    colors?: Record<number, string>
  }

  export default class AnsiToHtml {
    constructor(options?: AnsiToHtmlOptions)
    toHtml(input: string): string
  }
}
