export const state = {
  app: null,
  setup: null,
  authenticated: false,
  user: null,
  settings: null,
  links: [],
  searchEngines: {},
  themes: ['lavender', 'mint', 'sky', 'amber', 'rose', 'graphite'],
  modes: ['system', 'light', 'dark'],
  editingLinks: false,
  linkPage: 0,
  activeAdminTab: 'settings',
};

export const THEME_LABELS = {
  lavender: 'Lavender',
  mint: 'Mint',
  sky: 'Sky',
  amber: 'Amber',
  rose: 'Rose',
  graphite: 'Graphite'
};

export const MODE_LABELS = { system: 'System', light: 'Light', dark: 'Dark' };
