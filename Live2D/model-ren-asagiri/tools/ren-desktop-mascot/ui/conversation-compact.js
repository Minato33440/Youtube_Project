const indicator = document.querySelector('main');
const label = document.getElementById('phase');

window.ren.onCompactState(({ phase, label: text }) => {
  indicator.dataset.phase = phase;
  document.getElementById('cancel-search').hidden = phase !== 'searching';
  label.textContent = phase === 'searching' ? '会話履歴' : text;
  label.title = text;
});

for (const action of ['open', 'cancel-search', 'stop']) {
  document.getElementById(action).addEventListener('click', () => window.ren.compactAction(action));
}
