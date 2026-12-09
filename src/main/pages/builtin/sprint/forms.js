// Pages run under `sandbox allow-scripts` with no allow-forms (pages/protocol.js),
// and there a form never submits: the browser stops before the submit event, so
// Enter in a field, a Save button and requestSubmit() all do nothing, and a
// method="dialog" form never closes its dialog. This does what the browser would:
// it fires the submit event itself and, unless a handler cancels it, closes the
// dialog. Only buttons that say type="submit" count, so a button that forgot its
// type never submits by surprise.
(function () {
  'use strict';
  const NO_ENTER = new Set(['button', 'submit', 'reset', 'file', 'color', 'checkbox', 'radio']);

  function submit(form, submitter) {
    if (!form.noValidate && !form.checkValidity()) { form.reportValidity(); return; }
    const ev = new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: submitter || null });
    if (!form.dispatchEvent(ev)) return;
    if (form.getAttribute('method') !== 'dialog') return;
    const dlg = form.closest('dialog');
    if (dlg && dlg.open) dlg.close(submitter ? submitter.value : '');
  }

  HTMLFormElement.prototype.requestSubmit = function (submitter) { submit(this, submitter); };

  document.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('button[type="submit"], input[type="submit"]') : null;
    if (!b || !b.form || b.disabled) return;
    e.preventDefault();
    submit(b.form, b);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || !t.form || NO_ENTER.has(t.type)) return;
    e.preventDefault();
    submit(t.form, t.form.querySelector('button[type="submit"], input[type="submit"]'));
  });
})();
