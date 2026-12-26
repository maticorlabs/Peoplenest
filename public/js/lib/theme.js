// Light, dark or as the device is set. Kept on this device only.
const KEY = 'peoplenest-appearance';

export function appearance() {
  try {
    return localStorage.getItem(KEY) ?? 'auto';
  } catch {
    return 'auto';
  }
}
export function applyTheme(choice = appearance()) {
  if (choice === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
}
export function setAppearance(choice) {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // Without storage the choice is valid until the page is closed.
  }
  applyTheme(choice);
}
