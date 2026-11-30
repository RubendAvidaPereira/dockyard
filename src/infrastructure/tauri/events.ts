export const TAURI_EVENTS = {
  ENGINE_EVENT: 'engine:event',
  ENGINE_STATUS_CHANGED: 'engine:status-changed',
  LOGS_DATA: 'logs:data',
  LOGS_END: 'logs:end',
  LOGS_MULTI_BATCH: 'logs:multi-batch',
  STATS_DATA: 'stats:data',
  EXEC_DATA: 'exec:data',
  EXEC_EXIT: 'exec:exit',
  HOST_TERMINAL_DATA: 'host-terminal:data',
  HOST_TERMINAL_EXIT: 'host-terminal:exit',
  IMAGES_PULL_PROGRESS: 'images:pull-progress',
  STACKS_OUTPUT: 'stacks:output',
  STACKS_OP_STATUS: 'stacks:op-status',
  WINDOW_NAVIGATE: 'window:navigate',
  SETTINGS_CHANGED: 'settings:changed',
  UPDATER_PROGRESS: 'updater:progress'
} as const
