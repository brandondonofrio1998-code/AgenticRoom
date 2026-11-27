function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; font: 15px/1.45 "Iowan Old Style", Palatino, Georgia, serif; color: #241c16; background: #f7f3ec; }
  main { padding: 16px 16px 20px; }
  h1 { font-size: 22px; line-height: 1.15; margin: 0 0 6px; }
  p.quiet { margin: 0 0 12px; color: #6d6256; font: 13px/1.4 ui-sans-serif, system-ui, sans-serif; }
  button, input { font: 14px/1.2 ui-sans-serif, system-ui, sans-serif; }
  button { background: #1d6b4a; color: #fff; border: 0; border-radius: 999px; padding: 8px 12px; }
  input { border: 1px solid #e0d5c6; border-radius: 8px; padding: 8px; width: 100%; box-sizing: border-box; background: #fff; }
  ol, ul { margin: 0; padding-left: 18px; }
  li { margin: 6px 0; }
  .row { display: flex; gap: 8px; margin-top: 10px; }
  .total { margin-top: 12px; font: 13px/1.3 ui-sans-serif, system-ui, sans-serif; }
  .big { font-size: 40px; letter-spacing: -0.04em; margin: 8px 0; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function countdownCard(title: string): string {
  return shell(
    title,
    `<h1>${escapeHtml(title)}</h1>
<p class="quiet">Counts down to the coming Friday, on this machine.</p>
<p class="big" id="left">…</p>
<p class="quiet" id="when"></p>
<script>
try {
  function nextFriday(from) {
    const day = from.getDay();
    const add = (5 - day + 7) % 7 || 7;
    const target = new Date(from);
    target.setDate(from.getDate() + add);
    target.setHours(9, 0, 0, 0);
    return target;
  }
  const target = nextFriday(new Date());
  const when = document.getElementById("when");
  const left = document.getElementById("left");
  when.textContent = target.toLocaleString();
  function tick() {
    const ms = target.getTime() - Date.now();
    if (ms <= 0) { left.textContent = "Today"; return; }
    const hours = Math.floor(ms / 36e5);
    const days = Math.floor(hours / 24);
    left.textContent = days + "d " + (hours % 24) + "h";
  }
  tick();
  setInterval(tick, 60000);
} catch (err) {
  document.body.insertAdjacentHTML("beforeend", "<p>This card could not start.</p>");
}
</script>`,
  );
}

export function invoiceCard(title: string): string {
  return shell(
    title,
    `<h1>${escapeHtml(title)}</h1>
<p class="quiet">Sample invoices for this month. Add one and the total updates.</p>
<ul id="list"></ul>
<div class="row">
  <input id="name" placeholder="Who" aria-label="Who" />
  <input id="amount" placeholder="0.00" aria-label="Amount" inputmode="decimal" />
</div>
<div class="row"><button id="add" type="button">Add invoice</button></div>
<p class="total" id="total"></p>
<script>
try {
  const seed = [{ name: "Paper mill", amount: 42 }, { name: "Map room", amount: 18 }];
  const list = document.getElementById("list");
  const total = document.getElementById("total");
  let rows = seed.slice();
  function draw() {
    list.innerHTML = "";
    let sum = 0;
    for (const row of rows) {
      sum += row.amount;
      const li = document.createElement("li");
      li.textContent = row.name + " — $" + row.amount.toFixed(2);
      list.appendChild(li);
    }
    total.textContent = "Total $" + sum.toFixed(2);
  }
  document.getElementById("add").addEventListener("click", function () {
    const name = document.getElementById("name").value.trim();
    const amount = Number(document.getElementById("amount").value);
    if (!name || !Number.isFinite(amount)) return;
    rows.push({ name: name, amount: amount });
    document.getElementById("name").value = "";
    document.getElementById("amount").value = "";
    draw();
  });
  draw();
} catch (err) {
  document.body.insertAdjacentHTML("beforeend", "<p>This card could not start.</p>");
}
</script>`,
  );
}

export function habitCard(title: string): string {
  return shell(
    title,
    `<h1>${escapeHtml(title)}</h1>
<p class="quiet">Tick a day. It stays until you refresh the card.</p>
<ul id="days"></ul>
<script>
try {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const list = document.getElementById("days");
  const done = {};
  for (const day of days) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = day;
    button.addEventListener("click", function () {
      done[day] = !done[day];
      button.textContent = done[day] ? day + " done" : day;
    });
    li.appendChild(button);
    list.appendChild(li);
  }
} catch (err) {
  document.body.insertAdjacentHTML("beforeend", "<p>This card could not start.</p>");
}
</script>`,
  );
}

export function pulseCard(title: string, lines: string[]): string {
  const items = lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  return shell(
    title,
    `<h1>${escapeHtml(title)}</h1>
<p class="quiet">A snapshot of the page the agents are editing.</p>
<ul>${items}</ul>`,
  );
}
