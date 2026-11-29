/**
 * @file The one DOM helper every panel shares.
 * @module ui/dom
 */

/**
 * Build an element with optional class and text.
 * @param {string} tag Element tag name.
 * @param {string} [className] Class attribute.
 * @param {string} [text] Text content.
 * @returns {HTMLElement} The element.
 */
export const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
