import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBootstrapError } from './bootstrapErrorView.js';

function createElement(tagName) {
  const element = {
    tagName,
    className: '',
    textContent: '',
    type: '',
    attributes: {},
    children: [],
    listeners: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    addEventListener(name, handler) {
      this.listeners[name] = handler;
    },
    append(...children) {
      this.children.push(...children);
    }
  };

  Object.defineProperty(element, 'innerHTML', {
    set() {
      throw new Error('Bootstrap error rendering must not use innerHTML.');
    }
  });

  return element;
}

function createRoot() {
  const document = { createElement };
  return {
    ownerDocument: document,
    children: [],
    replaceChildren(...children) {
      this.children = children;
    }
  };
}

test('renders a static, accessible bootstrap error without an HTML sink', () => {
  const root = createRoot();

  renderBootstrapError(root, () => {});

  assert.equal(root.children.length, 1);
  const [container] = root.children;
  assert.equal(container.tagName, 'main');
  assert.equal(container.attributes.role, 'alert');
  assert.equal(container.attributes['aria-live'], 'assertive');
  assert.equal(container.children[0].textContent, "PrismERP couldn't start");
  assert.match(container.children[1].textContent, /unexpected startup error/);
  assert.equal(container.children[2].textContent, 'Reload application');
});

test('reload button invokes the supplied retry callback', () => {
  const root = createRoot();
  let retryCount = 0;

  renderBootstrapError(root, () => {
    retryCount += 1;
  });

  const retryButton = root.children[0].children[2];
  retryButton.listeners.click();

  assert.equal(retryCount, 1);
});
