/* GLP-1 Options Matcher web app. Plain browser JS, no build step beyond the engine bundle.
   Talks to the backend when it is reachable; otherwise runs the same engine in the page
   (window.GLP1) and keeps handoffs in localStorage. Never renders data with innerHTML. */
(function () {
  "use strict";
  var G = window.GLP1;
  var LOCAL_KEY = "glp1.handoffs";
  var S = { api: null, profile: null, result: null, handoff: null };

  /* ---------- tiny DOM helpers ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") n.textContent = attrs[k];
      else if (k === "class") n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function money(n) { return G.formatUsd(n); }

  function show(step) {
    ["intake", "result", "expect", "return"].forEach(function (id) { $("#" + id).hidden = id !== step; });
    var order = ["intake", "result", "expect", "return"], at = order.indexOf(step);
    $all(".steps li").forEach(function (li) {
      var i = order.indexOf(li.getAttribute("data-step"));
      li.className = i === at ? "active" : i < at ? "done" : "";
    });
    window.scrollTo(0, 0);
  }

  /* ---------- API: remote first, local fallback ---------- */
  function remoteApi(health) {
    function call(method, path, body) {
      return fetch(path, { method: method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) { var e = new Error((j.error && j.error.message) || "Request failed"); e.details = j.error && j.error.details; throw e; } return j; }); });
    }
    return {
      mode: "server", partnerMode: health.partnerMode,
      match: function (p) { return call("POST", "v1/match", p); },
      createHandoff: function (b) { return call("POST", "v1/handoffs", b); },
      getHandoff: function (id) { return call("GET", "v1/handoffs/" + encodeURIComponent(id)); },
      addRx: function (id, rxId) { return call("POST", "v1/handoffs/" + encodeURIComponent(id) + "/prescription", { rxId: rxId }); },
      partnerLink: function (h, params) { var q = new URLSearchParams(params).toString(); return h.goUrl + (q ? "?" + q : ""); }
    };
  }

  function localApi() {
    function load() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || "{}"); } catch (e) { return {}; } }
    function save(all) { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(all)); } catch (e) { /* private mode: keep going in memory */ } }
    var memory = load();
    function view(h) {
      var p = G.defaultCatalog().partnerById[h.partner];
      return { id: h.id, status: h.status, partner: { id: p.id, name: p.name }, offer: h.offer, rxId: h.rxId, reminder: false, returnUrl: "?return=" + h.id };
    }
    return {
      mode: "in-browser", partnerMode: "mock",
      match: function (p) { return Promise.resolve().then(function () { return G.matchLocal(p); }); },
      createHandoff: function (b) {
        return Promise.resolve().then(function () {
          var offer = G.defaultCatalog().offerById[b.offerId];
          var h = { id: G.randomId("h"), offer: offer.id, partner: offer.partner, status: "started", rxId: null, createdAt: new Date().toISOString() };
          memory[h.id] = h; save(memory);
          return view(h);
        });
      },
      getHandoff: function (id) {
        return Promise.resolve().then(function () { var h = memory[id] || load()[id]; if (!h) throw new Error("We could not find that sign up on this device."); return view(h); });
      },
      addRx: function (id, rxId) {
        return Promise.resolve().then(function () {
          var h = memory[id] || load()[id];
          if (!h) throw new Error("We could not find that sign up on this device.");
          var partner = G.defaultCatalog().partnerById[h.partner];
          try { h.rxId = G.normalizeRxId(rxId, partner); }
          catch (e) { var err = new Error(e.message); err.details = e.details; throw err; }
          h.status = "completed"; h.completedAt = new Date().toISOString();
          memory[id] = h; save(memory);
          return view(h);
        });
      },
      partnerLink: function (h, params) {
        var partner = G.defaultCatalog().partnerById[h.partner.id];
        return G.partnerUrl(partner, { mode: "mock", baseUrl: ".", handoffId: h.id, params: params });
      }
    };
  }

  function detectApi() {
    if (/[?&]mode=local\b/.test(location.search) || location.protocol === "file:") return Promise.resolve(localApi());
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, 2500);
    return fetch("v1/health", { signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { clearTimeout(t); return j && j.ok ? remoteApi(j) : localApi(); })
      .catch(function () { clearTimeout(t); return localApi(); });
  }

  /* ---------- intake ---------- */
  function fillStates() {
    var sel = $("select[name=state]");
    G.constants.STATES.forEach(function (s) { sel.appendChild(el("option", { value: s, text: s })); });
    sel.value = "FL";
  }

  function syncVisibility() {
    var payer = $("select[name=payer]").value;
    var goal = ($("input[name=goal]:checked") || {}).value;
    var groups = { employer: payer === "employer_sf" || payer === "employer_fi" };
    $all("[data-show]").forEach(function (n) {
      var keys = n.getAttribute("data-show").split(" ");
      n.hidden = !keys.some(function (k) { return k === payer || groups[k]; });
    });
    $all("[data-show-goal]").forEach(function (n) { n.hidden = n.getAttribute("data-show-goal") !== goal; });
  }

  /* Numbers typed by the user. Anything that is not a number is passed through as text so the
     validator rejects it by name, rather than JSON turning NaN into null and dropping it silently. */
  function intNum(v) { var s = String(v || "").trim(); if (!s) return undefined; var n = Number(s); return Number.isFinite(n) ? n : s; }

  function readProfile() {
    var f = $("#intake-form");
    var v = function (name) { var n = f.elements[name]; return n ? n.value.trim() : ""; };
    var checked = function (name) { return Boolean(f.elements[name] && f.elements[name].checked); };
    var payer = v("payer"), goal = ($("input[name=goal]:checked") || {}).value;
    var p = { state: v("state"), payer: payer, goal: goal, formPref: v("formPref"), drugPref: v("drugPref"),
      compounded: checked("compounded"), prepayOk: checked("prepayOk"), pregnant: checked("pregnant"), thyroidCancerHistory: checked("thyroidCancerHistory"),
      pancreatitisHistory: checked("pancreatitisHistory"), eatingDisorderHistory: checked("eatingDisorderHistory") };
    if (v("zip")) p.zip = v("zip");
    var employer = payer === "employer_sf" || payer === "employer_fi";
    if ((employer || payer === "fehb") && v("carrier")) p.carrier = v("carrier");
    if (employer || payer === "fehb") p.planCoverage = v("planCoverage");
    if (payer === "employer_fi") p.employerSize = v("employerSize");
    if (payer === "marketplace" && v("issuer")) p.issuer = v("issuer");
    if (payer === "medicare") p.partD2026Filled = v("partD2026Filled");
    var budget = intNum(v("budgetUsd"));
    if (budget !== undefined) p.budgetUsd = budget;
    if (goal === "weight") {
      var ft = intNum(v("heightFt")), inch = intNum(v("heightInches")), lb = intNum(v("weightLb"));
      if (ft !== undefined || inch !== undefined || lb !== undefined) {
        p.heightIn = typeof ft === "string" || typeof inch === "string" ? [ft, inch].join(" ft ") : (ft || 0) * 12 + (inch || 0);
        p.weightLb = lb;
      }
    }
    return p;
  }

  var FIELD_NAMES = { state: "State", zip: "ZIP code", heightIn: "Height", weightLb: "Weight", budgetUsd: "Monthly budget", issuer: "Insurer name", payer: "Insurance type", goal: "Goal", carrier: "Carrier" };
  function showErrors(box, err) {
    clear(box);
    var details = err && err.details;
    if (details && details.length) {
      details.forEach(function (d) { box.appendChild(el("div", { text: (FIELD_NAMES[d.field] || d.field) + " " + d.message + "." })); });
    } else box.appendChild(el("div", { text: (err && err.message) || "Something went wrong. Try again." }));
  }

  function onIntake(e) {
    e.preventDefault();
    var btn = $("[data-testid=submit-intake]");
    btn.disabled = true;
    var profile = readProfile();
    S.api.match(profile).then(function (res) {
      S.profile = profile; S.result = res;
      clear($("#intake-errors"));
      renderResult(res);
      show("result");
    }).catch(function (err) { showErrors($("#intake-errors"), err); })
      .then(function () { btn.disabled = false; });
  }

  /* ---------- result ---------- */
  var ROUTE_LABEL = { plan: "Through your plan", bridge: "Medicare GLP-1 Bridge", cash: "Self-pay" };

  function priceBox(label, value, testid) {
    return el("div", { class: "price" }, [el("div", { class: "k", text: label }), el("div", { class: "v", text: value, "data-testid": testid })]);
  }

  function renderResult(res) {
    var box = clear($("#result-body"));
    $("#disclosure").textContent = res.disclosure || "";
    var cont = $("#to-expect");
    if (res.status !== "recommended") {
      box.appendChild(el("h2", { text: res.status === "no_match" ? "No partner fits right now" : "Before you go further" }));
      box.appendChild(el("p", { class: "status", text: res.message, "data-testid": "status-message" }));
      cont.hidden = true;
    } else {
      var r = res.recommendation, pr = r.price;
      box.appendChild(el("h2", { text: "Your best fit" }));
      var card = el("div", { class: "card", "data-testid": "rec-card" }, [
        el("div", { class: "partner", text: r.partner.name + " · " + ROUTE_LABEL[pr.route], "data-testid": "rec-partner" }),
        el("div", { class: "drug", text: r.drug.brand + " (" + r.drug.molecule + ", " + r.drug.form + ")", "data-testid": "rec-drug" }),
        el("div", { class: "prices" }, [
          priceBox("Monthly after month one", money(pr.monthlyUsd), "rec-monthly"),
          priceBox("First month", money(pr.firstMonthUsd), "rec-first"),
          priceBox("Upfront fee", money(pr.upfrontFeeUsd), "rec-upfront")
        ]),
        pr.billedUpfrontUsd ? el("p", { text: "Billed upfront for " + pr.commitMonths + " months: " + money(pr.billedUpfrontUsd) }) : null,
        res.qualify && res.qualify.message ? el("p", { text: res.qualify.message, "data-testid": "qualify" }) : null,
        el("ul", { class: "notes" }, r.notes.map(function (n) { return el("li", { text: n }); }))
      ]);
      box.appendChild(card);
      var others = (res.options || []).slice(1);
      if (others.length) {
        box.appendChild(el("div", { class: "callout", "data-testid": "other-options" }, [
          el("strong", { text: "Other services that fit" }),
          el("ul", {}, others.map(function (o) {
            return el("li", { text: o.partner.name + ": " + o.drug.brand + " (" + o.drug.form + "), " + money(o.price.monthlyUsd) + " a month after " + money(o.price.firstMonthUsd) + " in month one" });
          }))
        ]));
      }
      cont.hidden = false;
      cont.textContent = "Continue with " + r.partner.name;
    }
    if (res.cheaperOptions && res.cheaperOptions.length) {
      box.appendChild(el("div", { class: "callout", "data-testid": "cheaper" }, [
        el("strong", { text: "You may be able to pay less elsewhere" }),
        el("ul", {}, res.cheaperOptions.map(function (t) { return el("li", { text: t }); }))
      ]));
    }
    if (res.coverage && res.coverage.length) {
      var rows = res.coverage.map(function (c) {
        return el("tr", {}, [el("td", { text: c.brand }), el("td", { text: c.status.replace("_", " ") }), el("td", { text: c.hint || c.text || "" })]);
      });
      box.appendChild(el("details", {}, [
        el("summary", { text: "How we read your coverage" + (res.coverageNote ? ". " + res.coverageNote : "") }),
        el("table", {}, [el("tr", {}, [el("th", { text: "Drug" }), el("th", { text: "Status" }), el("th", { text: "Why" })])].concat(rows))
      ]));
    }
  }

  /* ---------- what to expect ---------- */
  function copyText(text, btn) {
    var done = function () { btn.textContent = "Copied"; setTimeout(function () { btn.textContent = "Copy"; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { btn.textContent = "Select and copy"; });
    else btn.textContent = "Select and copy";
  }

  function renderExpect() {
    var r = S.result.recommendation;
    $("#expect-title").textContent = "What to expect with " + r.partner.name;
    var list = clear($("#checklist"));
    r.handoff.checklist.forEach(function (step) { list.appendChild(el("li", { text: step })); });
    var answers = clear($("#answers"));
    G.buildAnswers(G.parseProfile(S.profile), r).forEach(function (a) {
      var btn = el("button", { type: "button", text: "Copy" });
      btn.addEventListener("click", function () { copyText(a.value, btn); });
      answers.appendChild(el("li", {}, [el("span", { class: "k", text: a.label }), el("span", { class: "v", text: a.value }), btn]));
    });
    $("#open-partner").textContent = "Open " + r.partner.name + " in a new tab";
    show("expect");
  }

  function prefillFor(rec) {
    var partner = G.defaultCatalog().partnerById[rec.partner.id];
    return G.prefillParams(G.partnerPrefill(partner, S.api.partnerMode), G.parseProfile(S.profile), rec);
  }

  function openPartner() {
    var rec = S.result.recommendation;
    var email = $("#email").value.trim(), remind = $("#remind").checked;
    var w = window.open("", "_blank");
    if (w) { try { w.opener = null; } catch (e) { /* ignore */ } }
    var body = { offerId: rec.offer.id };
    if (email) { body.email = email; body.remindConsent = remind; }
    S.api.createHandoff(body).then(function (h) {
      S.handoff = h;
      var url = S.api.partnerLink(h, prefillFor(rec));
      S.partnerLink = url;
      if (w && !w.closed) w.location.href = url;
      renderReturn(h, !w);
      try { history.replaceState(null, "", "?return=" + encodeURIComponent(h.id)); } catch (e) { /* sandboxed */ }
      show("return");
    }).catch(function (err) { if (w) w.close(); showErrors($("#expect-errors"), err); });
  }

  /* ---------- return ---------- */
  function renderReturn(h, popupBlocked) {
    $("#return-lede").textContent = popupBlocked
      ? "Your browser blocked the new tab. Use the link below to open " + h.partner.name + ", then come back here."
      : h.partner.name + " is open in a new tab. When they email you a prescription or order ID, paste it here.";
    var link = $("#partner-link");
    link.textContent = popupBlocked ? "Open " + h.partner.name : "Open " + h.partner.name + " again";
    link.href = S.partnerLink || S.api.partnerLink(h, {});
    $("#done").hidden = true;
    $("#rx-form").hidden = false;
    if (h.rxId) renderDone(h);
  }

  function renderDone(h) {
    $("#rx-form").hidden = true;
    var d = clear($("#done"));
    d.hidden = false;
    d.appendChild(el("div", { class: "card" }, [
      el("h3", { text: "All set" }),
      el("p", { text: "We saved your " + h.partner.name + " ID " + h.rxId + ". We will use it to keep your price and refill information up to date." })
    ]));
  }

  function onRx(e) {
    e.preventDefault();
    var raw = $("#rxId").value;
    S.api.addRx(S.handoff.id, raw).then(function (h) { S.handoff = h; clear($("#rx-errors")); renderDone(h); })
      .catch(function (err) { showErrors($("#rx-errors"), err); });
  }

  /* ---------- boot ---------- */
  function boot() {
    fillStates();
    syncVisibility();
    $("select[name=payer]").addEventListener("change", syncVisibility);
    $all("input[name=goal]").forEach(function (n) { n.addEventListener("change", syncVisibility); });
    $("#intake-form").addEventListener("submit", onIntake);
    $("#to-expect").addEventListener("click", renderExpect);
    $("#open-partner").addEventListener("click", openPartner);
    $("#rx-form").addEventListener("submit", onRx);
    $all("[data-back]").forEach(function (b) { b.addEventListener("click", function () { show(b.getAttribute("data-back")); }); });

    detectApi().then(function (api) {
      S.api = api;
      $("#mode").textContent = api.mode === "server" ? "Server mode" : "In-browser mode";
      var m = /[?&]return=([A-Za-z0-9_]+)/.exec(location.search);
      if (m) {
        api.getHandoff(m[1]).then(function (h) { S.handoff = h; renderReturn(h, false); $("#return-lede").textContent = "Welcome back. Paste the prescription or order ID " + h.partner.name + " emailed you."; show("return"); })
          .catch(function () { show("intake"); });
      }
      document.body.setAttribute("data-ready", "true");
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
