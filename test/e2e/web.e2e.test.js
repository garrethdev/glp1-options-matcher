"use strict";
/* End to end: the real web app (index.html + app.js + engine bundle) in a DOM, against the real server,
   through the mock partner page and back. Runs twice: server mode and in-browser fallback mode.
   jsdom has no fetch, so the window gets Node's fetch bound to the page origin. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM, VirtualConsole } = require("jsdom");
const { buildService } = require("../../src");
const { silentLogger } = require("../../src/utils/logger");

let svc, base;
test.before(async () => {
  svc = buildService({ env: { PARTNER_MODE: "mock" }, overrides: { port: 0 }, logger: silentLogger });
  await new Promise(r => svc.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${svc.server.address().port}`;
});
test.after(() => new Promise(r => svc.server.close(r)));

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(20); }
  throw new Error(`Timed out waiting for ${what}`);
}

async function openPage(url, { opened } = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(e.message));
  const dom = await JSDOM.fromURL(url, {
    runScripts: "dangerously", resources: "usable", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(window) {
      window.fetch = (input, init) => fetch(new URL(String(input), window.location.href), init);
      window.scrollTo = () => {};
      window.open = (u, target) => { const w = { closed: false, opener: {}, location: { href: u || "" }, close() { this.closed = true; } }; if (opened) opened.push(w); return w; };
    }
  });
  await until(() => dom.window.document.body && dom.window.document.body.getAttribute("data-ready") === "true", "page ready");
  return { dom, errors, $: s => dom.window.document.querySelector(s) };
}

function set(page, name, value) {
  const f = page.$("#intake-form");
  const n = f.elements[name];
  if (n.type === "checkbox") n.checked = value; else n.value = value;
  n.dispatchEvent(new page.dom.window.Event("change", { bubbles: true }));
}

for (const mode of ["server", "in-browser"]) {
  test(`full guided flow in ${mode} mode`, async () => {
    const opened = [];
    const page = await openPage(`${base}/${mode === "in-browser" ? "?mode=local" : ""}`, { opened });
    const { $ } = page;
    assert.equal($("[data-testid=mode]").textContent, mode === "server" ? "Server mode" : "In-browser mode");

    // 1. Intake: Medicare, weight loss, height and weight
    set(page, "state", "AZ");
    set(page, "payer", "medicare");
    assert.equal($("input[name=issuer]").closest("label").hidden, true, "insurer field hidden for Medicare");
    assert.equal($("select[name=partD2026Filled]").closest("label").hidden, false);
    set(page, "partD2026Filled", "no");
    set(page, "heightFt", "5"); set(page, "heightInches", "10"); set(page, "weightLb", "230");
    $("#intake-form").requestSubmit();

    // 2. Result: one recommendation with price, first month and upfront fee
    await until(() => !$("#result").hidden, "result screen");
    assert.match($("[data-testid=rec-partner]").textContent, /Noom Med/);
    assert.match($("[data-testid=rec-partner]").textContent, /Medicare GLP-1 Bridge/);
    assert.match($("[data-testid=rec-drug]").textContent, /Foundayo/);
    assert.equal($("[data-testid=rec-monthly]").textContent, "$149");
    assert.equal($("[data-testid=rec-first]").textContent, "$89");
    assert.equal($("[data-testid=rec-upfront]").textContent, "$39");
    assert.match($("[data-testid=qualify]").textContent, /likely to qualify/);
    assert.match($("[data-testid=disclosure]").textContent, /commission/);

    // 3. What to expect: checklist and answers to copy
    $("[data-testid=continue]").click();
    await until(() => !$("#expect").hidden, "expect screen");
    assert.ok($("[data-testid=checklist]").children.length >= 7);
    const answers = [...$("[data-testid=answers]").children].map(li => li.children[0].textContent + "=" + li.children[1].textContent);
    assert.ok(answers.includes("Height=5 ft 10 in"));
    assert.ok(answers.includes("Medication to ask about=Foundayo"));
    $("[data-testid=email]").value = "pat@example.com";
    $("[data-testid=remind]").checked = true;
    $("[data-testid=open-partner]").click();

    // 4. Partner opens in a new tab on the partner link; this tab moves to the return screen
    await until(() => !$("#return").hidden, "return screen");
    const tab = await until(() => opened[0] && opened[0].location.href, "new tab url");
    assert.equal(opened[0].opener, null, "new tab cannot script back into ours");
    assert.equal(page.$("[data-testid=partner-link]").getAttribute("href"), tab, "plain link fallback points at the same place");
    let partnerUrl = new URL(tab, `${base}/`).toString();
    if (mode === "server") {
      assert.match(partnerUrl, /\/go\/h_[A-Z0-9]+\?state=AZ&goal=weight&drug=foundayo$/);
      const r = await fetch(partnerUrl, { redirect: "manual" });
      assert.equal(r.status, 302);
      partnerUrl = new URL(r.headers.get("location"), base).toString();
    }
    assert.match(partnerUrl, /mock-partner\.html\?state=AZ&goal=weight&drug=foundayo&partner=noom-med&ref=h_/);
    assert.doesNotMatch(partnerUrl, /230|weight=|height/i, "no height or weight in the link");

    // 5. Mock partner: prefilled fields, user submits, gets an order ID
    const partner = await openPage(partnerUrl);
    assert.match(partner.$("[data-testid=mock-banner]").textContent, /not a real telehealth service/);
    assert.equal(partner.$("[data-testid=partner-name]").textContent, "Noom Med (mock)");
    assert.equal(partner.$("[data-testid=mock-state]").value, "AZ");
    assert.equal(partner.$("[data-testid=mock-drug]").value, "foundayo");
    partner.$("#mock-form").requestSubmit();
    assert.match(partner.$("#mock-errors").textContent, /Accept the mock terms/);
    partner.$("[data-testid=mock-consent]").checked = true;
    partner.$("#mock-form").requestSubmit();
    const orderId = await until(() => partner.$("[data-testid=order-id]").textContent, "order id");
    assert.match(orderId, /^RX-[0-9A-F]{8}$/);
    partner.dom.window.close();

    // 6. Back in our tab: a bad ID is rejected, the real one is saved
    $("[data-testid=rxId]").value = "no";
    $("#rx-form").requestSubmit();
    await until(() => $("[data-testid=rx-errors]").textContent, "rx error");
    assert.match($("[data-testid=rx-errors]").textContent, /does not look like/);
    $("[data-testid=rxId]").value = orderId.toLowerCase();
    $("#rx-form").requestSubmit();
    await until(() => !$("[data-testid=done]").hidden, "done");
    assert.match($("[data-testid=done]").textContent, new RegExp(orderId));

    // 7. The record says completed, and returning later shows it
    const handoffId = /ref=(h_[A-Z0-9]+)/.exec(partnerUrl)[1];
    if (mode === "server") {
      const h = await (await fetch(`${base}/v1/handoffs/${handoffId}`)).json();
      assert.equal(h.status, "completed");
      assert.equal(h.rxId, orderId);
      assert.equal(h.reminder, true);
      const back = await openPage(`${base}/?return=${handoffId}`);
      await until(() => !back.$("#return").hidden, "return screen on reload");
      await until(() => !back.$("[data-testid=done]").hidden, "done on reload");
      back.dom.window.close();
    } else {
      const saved = JSON.parse(page.dom.window.localStorage.getItem("glp1.handoffs"))[handoffId];
      assert.equal(saved.rxId, orderId);
      assert.equal(Object.keys(saved).some(k => /height|weight|payer|state/i.test(k)), false);
    }
    assert.deepEqual(page.errors, []);
    page.dom.window.close();
  });
}

test("field errors show next to the form and nothing moves on", async () => {
  const page = await openPage(`${base}/`);
  set(page, "zip", "12");
  set(page, "budgetUsd", "lots");
  page.$("#intake-form").requestSubmit();
  await until(() => page.$("[data-testid=intake-errors]").textContent, "errors");
  const text = page.$("[data-testid=intake-errors]").textContent;
  assert.match(text, /ZIP code must be 5 digits/);
  assert.match(text, /Monthly budget/);
  assert.equal(page.$("#result").hidden, true);
  page.dom.window.close();
});

test("safety answers stop the flow with no partner shown", async () => {
  const page = await openPage(`${base}/`);
  set(page, "thyroidCancerHistory", true);
  page.$("#intake-form").requestSubmit();
  await until(() => !page.$("#result").hidden, "result");
  assert.match(page.$("[data-testid=status-message]").textContent, /talk with your own doctor/);
  assert.equal(page.$("[data-testid=continue]").hidden, true);
  page.dom.window.close();
});

for (const box of ["pancreatitisHistory", "eatingDisorderHistory"]) {
  test(`${box} stops the flow with no partner shown`, async () => {
    const page = await openPage(`${base}/`);
    set(page, box, true);
    page.$("#intake-form").requestSubmit();
    await until(() => !page.$("#result").hidden, "result");
    assert.match(page.$("[data-testid=status-message]").textContent, /talk with your own doctor/);
    assert.equal(page.$("[data-testid=continue]").hidden, true);
    assert.equal(page.$("[data-testid=other-options]"), null);
    page.dom.window.close();
  });
}

test("the two runners up are listed under the pick, cheapest first", async () => {
  const page = await openPage(`${base}/`);
  set(page, "state", "OH"); set(page, "compounded", true); set(page, "formPref", "injection");
  set(page, "heightFt", "5"); set(page, "heightInches", "5"); set(page, "weightLb", "182");
  page.$("#intake-form").requestSubmit();
  await until(() => !page.$("#result").hidden, "result");
  assert.match(page.$("[data-testid=rec-partner]").textContent, /Embody/);
  const others = [...page.$("[data-testid=other-options]").querySelectorAll("li")].map(li => li.textContent);
  assert.equal(others.length, 2);
  assert.match(others[0], /^Shed: /);
  assert.match(others[1], /^TrimRx: /);
  assert.doesNotMatch(page.$("#result").textContent, /recommend/i);
  page.dom.window.close();
});

test("marketplace user sees the coverage source and a cheaper option line", async () => {
  const page = await openPage(`${base}/`);
  set(page, "state", "TX"); set(page, "zip", "77002"); set(page, "payer", "marketplace");
  page.$("#intake-form").requestSubmit();
  await until(() => !page.$("#result").hidden, "result");
  assert.match(page.$("details summary").textContent, /recorded from the CMS API/);
  assert.match(page.$("[data-testid=cheaper]").textContent, /direct from the maker/);
  page.dom.window.close();
});

test("when the new tab is blocked, the page offers a plain link instead", async () => {
  const page = await openPage(`${base}/?mode=local`);
  page.dom.window.open = () => null;
  page.$("#intake-form").requestSubmit();
  await until(() => !page.$("#result").hidden, "result");
  page.$("[data-testid=continue]").click();
  page.$("[data-testid=open-partner]").click();
  await until(() => !page.$("#return").hidden, "return");
  assert.match(page.$("#return-lede").textContent, /blocked the new tab/);
  assert.match(page.$("[data-testid=partner-link]").getAttribute("href"), /^\.\/mock-partner\.html\?.*partner=noom-med/);
  page.dom.window.close();
});
