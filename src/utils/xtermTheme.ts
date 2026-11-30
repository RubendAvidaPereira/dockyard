import type { ITheme } from '@xterm/xterm'

export function getXTermTheme(resolvedTheme: 'dark' | 'light'): ITheme {
  return resolvedTheme === 'dark'
    ? {
        background: '#121824',
        foreground: '#DCE6F2',
        cursor: '#7EB6E8',
        selectionBackground: 'rgba(126, 182, 232, 0.28)',
        black: '#1F2A3D',
        red: '#E3949B',
        green: '#86CFA8',
        yellow: '#E6C687',
        blue: '#7EB6E8',
        magenta: '#B7A6E3',
        cyan: '#85CFD6',
        white: '#DCE6F2'
      }
    : {
        background: '#F1F5FA',
        foreground: '#223044',
        cursor: '#5A92C8',
        selectionBackground: 'rgba(90, 146, 200, 0.25)',
        black: '#223044',
        red: '#C26A73',
        green: '#4D9A74',
        yellow: '#B38A42',
        blue: '#5A92C8',
        magenta: '#8874B8',
        cyan: '#4A96A0',
        white: '#E8EFF7'
      }
}
