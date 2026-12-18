'use strict';
let currentTexts = {};
function uiText(id,fallback) { return currentTexts[id] ?? fallback; }
function applyTextState(state) {
  currentTexts = state.texts || {};
  for (const node of document.querySelectorAll('[data-text]')) {
    if (node.dataset.text === 'game.title') node.textContent = state.title;
    else if (currentTexts[node.dataset.text] !== undefined) node.textContent = currentTexts[node.dataset.text];
  }
  for (const [attribute,key] of [['aria-label','textAria'],['alt','textAlt']]) {
    const selector = attribute === 'alt' ? '[data-text-alt]' : '[data-text-aria]';
    for (const node of document.querySelectorAll(selector)) {
      if (currentTexts[node.dataset[key]] !== undefined) node.setAttribute(attribute,currentTexts[node.dataset[key]]);
    }
  }
}
