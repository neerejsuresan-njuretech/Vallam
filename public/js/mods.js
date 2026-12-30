// Each part of Vallam: its name, icon, and its colour in light and dark.
export const MODS = {
  '': ['Home', 'home', '#0b7570', '#5fd0c5'], sales: ['Sales', 'sales', '#c8371f', '#ff9c86'], purchases: ['Purchases', 'purchases', '#8a2fa8', '#d79bf0'], stock: ['Stock', 'stock', '#9a5b00', '#f0b45c'],
  making: ['Manufacturing', 'making', '#4a5b70', '#a9bdd6'], accounts: ['Accounts', 'accounts', '#17703a', '#7fd6a0'], gst: ['GST', 'gst', '#1d5fbf', '#8fbcff'], crm: ['Leads', 'crm', '#b8216f', '#ff9ac9'],
  projects: ['Projects', 'projects', '#0e6f93', '#7fcdec'], staff: ['Staff', 'staff', '#5646c9', '#b7adff'], assets: ['Assets', 'assets', '#5d6b1f', '#c4d376'], reports: ['Reports', 'reports', '#7a4b2a', '#e0ad86'],
  mail: ['Email', 'mail', '#a4300e', '#ffa88a'], self: ['My work', 'self', '#0b7570', '#5fd0c5'], admin: ['Settings', 'admin', '#55606b', '#b6c2cc'], account: ['Your account', 'self', '#55606b', '#b6c2cc'],
};
export const hue = (k) => { const m = MODS[k] || MODS['']; return `--ml:${m[2]};--md:${m[3]}`; };
