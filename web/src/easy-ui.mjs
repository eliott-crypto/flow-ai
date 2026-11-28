// Adapted from EasyUI DrawCheckbox and IOSSearchBar, © 2026 Suraj Maurya, MIT (see licenses/EasyUI.txt).
export function drawCheckbox({ id, label, color, active }) {
  return '<label class="layer-row"><input class="sr-only" type="checkbox" id="layer-' + id +
    '" data-layer="' + id + '"' + (active ? ' checked' : '') + '><span class="check-square" aria-hidden="true">' +
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
    '<path pathLength="1" d="M3.5 8.5 L6.5 11.5 L12.5 5"></path></svg></span><span>' + label +
    '</span><i style="--accent:' + color + '" aria-hidden="true"></i></label>';
}

export function configureSearch(form, input, clear) {
  const update = () => { clear.hidden = input.value.length === 0; };
  input.addEventListener('input', update);
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && input.value) {
      event.stopPropagation();
      input.value = '';
      update();
    }
  });
  clear.addEventListener('click', () => {
    input.value = '';
    input.focus();
    update();
  });
  form.addEventListener('focusin', () => form.classList.add('search-focused'));
  form.addEventListener('focusout', event => {
    if (!form.contains(event.relatedTarget)) form.classList.remove('search-focused');
  });
  update();
}
