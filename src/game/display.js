// display options that only matter on this device, so they live in the browser and not on the server
const KEY = 'formtris-smooth-fall';

// off by default: pieces drop one row at a time like classic tetris
export function smoothFall() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setSmoothFall(on) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    // storage can be blocked, the option then just stays off
  }
}
