/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        base: 'rgb(var(--bg-base-rgb) / <alpha-value>)',
        surface: 'rgb(var(--bg-surface-rgb) / <alpha-value>)',
        sidebar: 'rgb(var(--bg-sidebar-rgb) / <alpha-value>)',
        elevated: 'rgb(var(--bg-elevated-rgb) / <alpha-value>)',
        border: 'rgb(var(--border-rgb) / <alpha-value>)',
        primary: 'rgb(var(--text-primary-rgb) / <alpha-value>)',
        secondary: 'rgb(var(--text-secondary-rgb) / <alpha-value>)',
        accent: 'rgb(var(--accent-rgb) / <alpha-value>)',
        'on-accent': 'rgb(var(--on-accent-rgb) / <alpha-value>)',
        'accent-soft': 'var(--accent-soft)',
        success: 'rgb(var(--success-rgb) / <alpha-value>)',
        'success-soft': 'var(--success-soft)',
        warning: 'rgb(var(--warning-rgb) / <alpha-value>)',
        'warning-soft': 'var(--warning-soft)',
        danger: 'rgb(var(--danger-rgb) / <alpha-value>)',
        'danger-soft': 'var(--danger-soft)',
        muted: 'rgb(var(--muted-rgb) / <alpha-value>)',
        'muted-soft': 'var(--muted-soft)'
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'Cascadia Code', 'Consolas', 'monospace']
      }
    }
  },
  plugins: []
}
