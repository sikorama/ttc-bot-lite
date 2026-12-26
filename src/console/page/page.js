// What the scripts of the page share: its elements, and what the browser remembers.

export const byId = (id) => document.getElementById(id);

/** Creates an element with properties and children. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** What this browser remembers under a key. */
export function recall(key, byDefault) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? byDefault;
  } catch {
    return byDefault;
  }
}

export const remember = (key, value) => localStorage.setItem(key, JSON.stringify(value));
