const ERROR_MESSAGE = 'The application encountered an unexpected startup error. Reload the page. If the problem continues, contact support.';

export function renderBootstrapError(rootElement, onRetry) {
  const document = rootElement.ownerDocument;
  const container = document.createElement('main');
  container.className = 'min-h-screen flex flex-col items-center justify-center gap-5 bg-slate-950 px-6 py-12 text-center text-slate-100';
  container.setAttribute('role', 'alert');
  container.setAttribute('aria-live', 'assertive');

  const heading = document.createElement('h1');
  heading.className = 'text-2xl font-semibold text-white';
  heading.textContent = "PrismERP couldn't start";

  const message = document.createElement('p');
  message.className = 'max-w-xl text-sm leading-6 text-slate-300';
  message.textContent = ERROR_MESSAGE;

  const retryButton = document.createElement('button');
  retryButton.type = 'button';
  retryButton.className = 'rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:ring-offset-2 focus:ring-offset-slate-950';
  retryButton.textContent = 'Reload application';
  retryButton.addEventListener('click', onRetry);

  container.append(heading, message, retryButton);
  rootElement.replaceChildren(container);
}
