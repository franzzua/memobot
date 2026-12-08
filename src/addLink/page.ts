// The form behind a public "add words" link: one word, or a pasted list. Posts JSON to its own URL.
export function addPage(valid: boolean): string {
    const body = valid ? `
<h1>Add words</h1>
<p class="sub">They go straight to the owner's Memobot list.</p>
<div class="modes" role="tablist">
  <button type="button" role="tab" id="m-one" class="on" aria-selected="true">One word</button>
  <button type="button" role="tab" id="m-list" aria-selected="false">A list</button>
</div>
<form id="one">
  <label>Word or phrase<input name="word" maxlength="100" required autocomplete="off" autofocus></label>
  <label>Meaning, translation or example<textarea name="details" maxlength="1000" rows="4" required></textarea></label>
  <button type="submit">Add</button>
</form>
<form id="list" hidden>
  <label>One word per line, then its meaning
    <textarea name="list" rows="10" required placeholder="bolster — to support or strengthen&#10;refute: to prove wrong&#10;adamant - refusing to change one's mind"></textarea></label>
  <p class="hint">Separate the word from its meaning with a dash, colon or tab. Up to 100 words at a time.</p>
  <button type="submit">Add all</button>
</form>
<p id="msg" role="status"></p>
<script>
const one = document.getElementById('one'), list = document.getElementById('list'), msg = document.getElementById('msg');
function mode(isList) {
  one.hidden = isList; list.hidden = !isList; msg.textContent = '';
  document.getElementById('m-one').className = isList ? '' : 'on';
  document.getElementById('m-list').className = isList ? 'on' : '';
  document.getElementById('m-one').setAttribute('aria-selected', String(!isList));
  document.getElementById('m-list').setAttribute('aria-selected', String(isList));
  (isList ? list.list : one.word).focus();
}
document.getElementById('m-one').onclick = () => mode(false);
document.getElementById('m-list').onclick = () => mode(true);
function show(cls, text) { msg.className = cls; msg.textContent = text; }
async function post(form, data, done) {
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true; show('', '');
  try {
    const r = await fetch(location.pathname, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const bad = (d.skipped || []).map(s => s.input + ' — ' + s.reason).join('\\n');
      throw new Error((d.error || 'Something went wrong. Try again.') + (bad ? '\\n\\n' + bad : ''));
    }
    done(d);
  } catch (err) { show('err', err.message); }
  finally { btn.disabled = false; }
}
one.addEventListener('submit', e => {
  e.preventDefault();
  post(one, {word: one.word.value, details: one.details.value}, d => {
    show('ok', d.added.length ? '✅ Added "' + d.added[0].word + '" as #' + d.added[0].number
                              : 'Already in the list as #' + d.duplicates[0].number);
    one.reset(); one.word.focus();
  });
});
list.addEventListener('submit', e => {
  e.preventDefault();
  post(list, {list: list.list.value}, d => {
    let text = '✅ Added ' + d.added.length + ' word' + (d.added.length === 1 ? '' : 's');
    if (d.duplicates.length) text += ', ' + d.duplicates.length + ' already in the list';
    if (d.skipped.length) {
      text += '. Skipped ' + d.skipped.length + ' — fix them and add again:\\n' + d.skipped.map(s => s.input + ' — ' + s.reason).join('\\n');
      list.list.value = d.skipped.map(s => s.input).join('\\n');
    } else list.reset();
    show(d.skipped.length ? 'warn' : 'ok', text);
  });
});
</script>` : `
<h1>Link not found</h1>
<p class="sub">This link was reset or never existed. Ask for a new one — it's made with /link in the Memobot chat.</p>`;
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Memobot – add words</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--fg:#1c1e21;--muted:#65676b;--line:#d5d8dc;--accent:#2a7de1;--ok:#1e8e3e;--warn:#b06000;--err:#d93025}
@media (prefers-color-scheme:dark){:root{--bg:#17191c;--card:#22252a;--fg:#e8eaed;--muted:#9aa0a6;--line:#3c4043;--accent:#5b9df0;--ok:#81c995;--warn:#fdd663;--err:#f28b82}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.45 system-ui,sans-serif;padding:32px 16px}
main{max-width:480px;margin:0 auto;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:24px}
h1{margin:0 0 4px;font-size:22px}.sub{margin:0 0 16px;color:var(--muted)}
.modes{display:flex;gap:4px;padding:4px;margin-bottom:18px;background:var(--bg);border-radius:8px}
.modes button{flex:1;padding:7px;font:inherit;font-size:14px;color:var(--muted);background:none;border:0;border-radius:6px;cursor:pointer}
.modes button.on{color:var(--fg);background:var(--card);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.12)}
label{display:block;margin-bottom:14px;font-weight:600;font-size:14px}
input,textarea{display:block;width:100%;margin-top:6px;padding:10px;font:inherit;font-weight:400;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:8px}
textarea{resize:vertical}.hint{margin:-6px 0 14px;font-size:13px;color:var(--muted)}
button[type=submit]{width:100%;padding:11px;font:inherit;font-weight:600;color:#fff;background:var(--accent);border:0;border-radius:8px;cursor:pointer}
button:disabled{opacity:.6}#msg{min-height:1.4em;margin:12px 0 0;white-space:pre-line}.ok{color:var(--ok)}.warn{color:var(--warn)}.err{color:var(--err)}
</style></head><body><main>${body}</main></body></html>`;
}
