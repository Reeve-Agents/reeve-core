import { stripTypeScriptTypes } from "node:module";

/*
 * Builds the single offline HTML page that checks a receipt export. The checking code in the page is
 * NOT a copy written by hand: it is receipt-verifier.ts with its types stripped. So the page and the
 * library cannot disagree, and a test proves it. The page has no external load, no network call and
 * no dependency. It works when opened from a file:// address, and it never sends the file anywhere.
 *
 * Build time only (uses node:module). The page itself runs in any current browser.
 */

export const CORE_START = "/* core:start */";
export const CORE_END = "/* core:end */";

/** The verifier core as plain JavaScript: types stripped, `export` keywords removed. */
export function coreScriptFrom(verifierTsSource: string): string {
  const js = stripTypeScriptTypes(verifierTsSource, { mode: "strip" });
  return js.replace(/^export /gm, "");
}

const CSS = `
:root{color-scheme:light dark;--ok:#136f3a;--bad:#a4161a;--mut:#5b6470;--bd:#c9ced6;--bg:#fff;--fg:#14181f}
@media (prefers-color-scheme:dark){:root{--ok:#5fd18b;--bad:#ff8a8d;--mut:#9aa4b2;--bd:#3a414c;--bg:#12151a;--fg:#e8ebf0}}
*{box-sizing:border-box}
body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--fg)}
main{max-width:46rem;margin:0 auto;padding:1.5rem 1rem 3rem}
h1{font-size:1.4rem;margin:0 0 .25rem}
.sub{color:var(--mut);margin:0 0 1rem}
.bar{display:flex;gap:.5rem;justify-content:flex-end;margin-bottom:.5rem}
button{font:inherit;padding:.45rem .9rem;border:1px solid var(--bd);border-radius:.4rem;background:transparent;color:inherit;cursor:pointer}
button[aria-pressed=true]{background:var(--fg);color:var(--bg)}
#drop{border:2px dashed var(--bd);border-radius:.6rem;padding:1.6rem 1rem;text-align:center;cursor:pointer}
#drop.over,#drop:focus{border-color:var(--fg);outline:none}
textarea{width:100%;min-height:6rem;margin-top:.75rem;font:13px/1.4 ui-monospace,Menlo,Consolas,monospace;background:transparent;color:inherit;border:1px solid var(--bd);border-radius:.4rem;padding:.5rem}
label{display:block;margin-top:.75rem;font-size:.9rem;color:var(--mut)}
input[type=text]{width:100%;font:13px ui-monospace,Menlo,Consolas,monospace;padding:.4rem .5rem;background:transparent;color:inherit;border:1px solid var(--bd);border-radius:.4rem}
#go{margin-top:.9rem}
#out{margin-top:1.2rem;border:2px solid var(--bd);border-radius:.6rem;padding:1rem}
#out.ok{border-color:var(--ok)}#out.bad{border-color:var(--bad)}
#verdict{font-size:1.25rem;font-weight:700;margin:0}
.ok #verdict{color:var(--ok)}.bad #verdict{color:var(--bad)}
#msg{margin:.4rem 0}
dl{display:grid;grid-template-columns:max-content 1fr;gap:.25rem .8rem;margin:.6rem 0 0;font-size:.9rem}
dt{color:var(--mut)}dd{margin:0;word-break:break-all;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.82rem}
footer{margin-top:1.6rem;font-size:.9rem;color:var(--mut)}
footer h2{font-size:1rem;margin:.8rem 0 .2rem;color:var(--fg)}
footer ul{margin:.2rem 0 0;padding-left:1.2rem}
[hidden]{display:none!important}
`;

const UI_SCRIPT = `
(function () {
  "use strict";
  var T = {
    en: {
      title: "Reeve receipt checker",
      sub: "Check an exported receipt file on this device. Nothing is uploaded: this page has no network access.",
      drop: "Drop the export file here, or click to choose it",
      paste: "...or paste the file text here",
      head: "Head hash you were given elsewhere (optional)",
      contract: "Contract hash you were given elsewhere (optional)",
      go: "Check",
      ok: "OK: no break found",
      bad: "BROKEN",
      code: "Reason code",
      where: "Receipt",
      field: "Field",
      file: "whole file",
      count: "Receipts",
      headOut: "Head hash",
      contractOut: "Contract hash",
      outcomes: "Outcomes",
      tipHead: "Tip: this file is only compared with itself. Compare the head hash above with one published or sent to you separately, or type it in the box.",
      provesH: "What a pass proves",
      proves: ["The receipts are in order, none was removed, added, reordered or edited after the file was exported.", "Every approved write carries its action binding (tool, key, window)."],
      notH: "What a pass does not prove",
      not: ["That the business facts behind the receipts are true.", "That a real person approved: the approval method is a stub in this version.", "That the file is the latest one, unless you checked the head hash against one you got separately."],
      reading: "Reading the file..."
    },
    id: {
      title: "Pemeriksa struk Reeve",
      sub: "Periksa berkas struk hasil ekspor di perangkat ini. Tidak ada yang diunggah: halaman ini tidak punya akses jaringan.",
      drop: "Letakkan berkas ekspor di sini, atau klik untuk memilih",
      paste: "...atau tempel isi berkas di sini",
      head: "Hash kepala yang Anda terima dari tempat lain (opsional)",
      contract: "Hash kontrak yang Anda terima dari tempat lain (opsional)",
      go: "Periksa",
      ok: "OK: tidak ada yang putus",
      bad: "PUTUS",
      code: "Kode alasan",
      where: "Struk",
      field: "Kolom",
      file: "seluruh berkas",
      count: "Jumlah struk",
      headOut: "Hash kepala",
      contractOut: "Hash kontrak",
      outcomes: "Hasil tindakan",
      tipHead: "Catatan: berkas ini hanya dibandingkan dengan dirinya sendiri. Bandingkan hash kepala di atas dengan yang diumumkan atau dikirim terpisah, atau ketik di kotak.",
      provesH: "Yang dibuktikan jika lolos",
      proves: ["Struk berurutan, tidak ada yang dihapus, ditambah, ditukar urutan, atau diubah setelah berkas diekspor.", "Setiap penulisan yang disetujui memuat ikatan tindakannya (alat, kunci, jangka waktu)."],
      notH: "Yang tidak dibuktikan jika lolos",
      not: ["Bahwa fakta usaha di balik struk itu benar.", "Bahwa ada orang sungguhan yang menyetujui: metode persetujuan masih tiruan di versi ini.", "Bahwa berkas ini yang terbaru, kecuali hash kepala dicocokkan dengan yang Anda terima terpisah."],
      reading: "Membaca berkas..."
    }
  };
  var lang = /^id\\b/i.test((navigator.language || "en")) ? "id" : "en";
  var last = null;
  var $ = function (id) { return document.getElementById(id); };

  function fill(list, items) {
    list.textContent = "";
    items.forEach(function (s) { var li = document.createElement("li"); li.textContent = s; list.appendChild(li); });
  }
  function row(dl, k, v) {
    var dt = document.createElement("dt"); dt.textContent = k;
    var dd = document.createElement("dd"); dd.textContent = v;
    dl.appendChild(dt); dl.appendChild(dd);
  }
  function renderStatic() {
    var t = T[lang];
    document.documentElement.lang = lang;
    $("t-title").textContent = t.title; $("t-sub").textContent = t.sub; $("drop-text").textContent = t.drop;
    $("pasted").setAttribute("aria-label", t.paste); $("pasted").placeholder = t.paste;
    $("l-head").textContent = t.head; $("l-contract").textContent = t.contract; $("go").textContent = t.go;
    $("t-proves").textContent = t.provesH; $("t-not").textContent = t.notH;
    fill($("l-proves"), t.proves); fill($("l-not"), t.not);
    $("lang-en").setAttribute("aria-pressed", String(lang === "en")); $("lang-id").setAttribute("aria-pressed", String(lang === "id"));
  }
  function renderResult() {
    var t = T[lang], v = last, out = $("out");
    if (!v) { out.hidden = true; return; }
    out.hidden = false;
    out.className = v.ok ? "ok" : "bad";
    $("verdict").textContent = v.ok ? t.ok : t.bad;
    $("msg").textContent = v[lang];
    var dl = $("facts"); dl.textContent = "";
    if (v.ok) {
      row(dl, t.count, String(v.receipt_count));
      row(dl, t.headOut, v.head_hash);
      row(dl, t.contractOut, v.contract_hash);
      row(dl, t.outcomes, Object.keys(v.outcomes).map(function (k) { return k + " x" + v.outcomes[k]; }).join(", "));
    } else {
      row(dl, t.code, v.code);
      row(dl, t.where, v.position === null ? t.file : String(v.position));
      if (v.field) row(dl, t.field, v.field);
    }
    var tip = $("tip");
    tip.hidden = !(v.ok && !$("exp-head").value.trim());
    tip.textContent = t.tipHead;
  }
  function check(text) {
    var o = {}, h = $("exp-head").value.trim(), c = $("exp-contract").value.trim();
    if (h) o.expect_head = h;
    if (c) o.expect_contract_hash = c;
    try { last = verifyReceiptExport(text, o); }
    catch (e) { last = { ok: false, code: "BAD_SHAPE", position: null, field: "", en: "The checker could not read this file.", id: "Pemeriksa tidak bisa membaca berkas ini." }; }
    renderResult();
  }
  function readFile(f) {
    if (!f) return;
    $("msg").textContent = T[lang].reading;
    var r = new FileReader();
    r.onload = function () { $("pasted").value = ""; check(String(r.result)); };
    r.onerror = function () { check(""); };
    r.readAsText(f);
  }
  var drop = $("drop"), pick = $("pick");
  drop.addEventListener("click", function () { pick.click(); });
  drop.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick.click(); } });
  pick.addEventListener("change", function () { readFile(pick.files && pick.files[0]); });
  ["dragenter", "dragover"].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.add("over"); }); });
  ["dragleave", "drop"].forEach(function (n) { drop.addEventListener(n, function (e) { e.preventDefault(); drop.classList.remove("over"); }); });
  drop.addEventListener("drop", function (e) { var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; readFile(f); });
  $("go").addEventListener("click", function () { check($("pasted").value); });
  $("lang-en").addEventListener("click", function () { lang = "en"; renderStatic(); renderResult(); });
  $("lang-id").addEventListener("click", function () { lang = "id"; renderStatic(); renderResult(); });
  renderStatic(); renderResult();
  window.__reeveCheck = check;
})();
`;

/** The whole page as one string. `verifierTsSource` is the text of receipt-verifier.ts. */
export function buildVerifierPageHtml(verifierTsSource: string): string {
  const core = coreScriptFrom(verifierTsSource);
  if (/<\/script/i.test(core) || /<\/script/i.test(UI_SCRIPT)) throw new Error("PAGE_BUILD: a script contains a closing script tag");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<meta name="referrer" content="no-referrer">
<title>Reeve receipt checker</title>
<style>${CSS}</style>
</head>
<body>
<main>
<div class="bar"><button id="lang-en" type="button" aria-pressed="true">EN</button><button id="lang-id" type="button" aria-pressed="false">ID</button></div>
<h1 id="t-title"></h1>
<p class="sub" id="t-sub"></p>
<div id="drop" tabindex="0" role="button"><span id="drop-text"></span></div>
<input id="pick" type="file" accept=".json,application/json,text/plain" hidden>
<textarea id="pasted" spellcheck="false" autocomplete="off"></textarea>
<label for="exp-head" id="l-head"></label>
<input id="exp-head" type="text" autocomplete="off" spellcheck="false">
<label for="exp-contract" id="l-contract"></label>
<input id="exp-contract" type="text" autocomplete="off" spellcheck="false">
<button id="go" type="button"></button>
<section id="out" hidden aria-live="polite">
<p id="verdict"></p>
<p id="msg"></p>
<dl id="facts"></dl>
<p id="tip" hidden></p>
</section>
<footer>
<h2 id="t-proves"></h2><ul id="l-proves"></ul>
<h2 id="t-not"></h2><ul id="l-not"></ul>
</footer>
</main>
<script>
${CORE_START}
${core}
${CORE_END}
</script>
<script>${UI_SCRIPT}</script>
</body>
</html>
`;
}

/** The core script text found inside a built page (used by tests to run the page's code in isolation). */
export function coreScriptOfPage(html: string): string {
  const a = html.indexOf(CORE_START);
  const b = html.indexOf(CORE_END);
  if (a < 0 || b < a) throw new Error("PAGE_CORE_NOT_FOUND");
  return html.slice(a + CORE_START.length, b);
}
