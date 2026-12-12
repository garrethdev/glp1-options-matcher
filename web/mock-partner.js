/* Mock partner form for demos and tests. Reads prefill from the query string the way a real
   partner's form might, and issues a fake order ID on submit. Never sends anything anywhere. */
(function () {
  "use strict";
  var q = new URLSearchParams(location.search);
  var NAMES = { "noom-med": "Noom Med", shed: "Shed", yucca: "Yucca Health", trimrx: "TrimRx", embody: "Embody" };
  var partner = q.get("partner") || "partner";
  document.getElementById("partner-name").textContent = (NAMES[partner] || "Mock partner") + " (mock)";
  var form = document.getElementById("mock-form");
  ["state", "goal", "drug"].forEach(function (k) { if (q.get(k)) form.elements[k].value = q.get(k); });
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var err = document.getElementById("mock-errors");
    if (!form.elements.consent.checked) { err.textContent = "Accept the mock terms to continue."; return; }
    var bytes = new Uint8Array(4);
    (window.crypto || {}).getRandomValues ? window.crypto.getRandomValues(bytes) : bytes.forEach(function (_, i) { bytes[i] = Math.floor(Math.random() * 256); });
    var id = "RX-" + Array.prototype.map.call(bytes, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("").toUpperCase();
    document.getElementById("order-id").textContent = id;
    document.getElementById("signup").hidden = true;
    document.getElementById("confirmation").hidden = false;
  });
  document.body.setAttribute("data-ready", "true");
})();
