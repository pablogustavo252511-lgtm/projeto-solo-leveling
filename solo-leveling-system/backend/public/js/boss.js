mountAppShell("boss");


async function loadBosses() {
  try {
    const status = await checkSystemLock("boss");
    const bosses = await apiRequest("/boss");
    if (status.locked) showMessage(status.lock_message, "error");
    renderBosses(bosses);
  } catch (error) {
    showMessage(error.message, "error");
  }
}


function renderBosses(bosses) {
  const history = bosses.filter(boss => boss.status !== "ativo")
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
  document.querySelector("[data-history-empty]").hidden = history.length > 0;
  document.querySelector("[data-history-table]").hidden = history.length === 0;
  const rows = document.querySelector("[data-history-rows]");
  rows.replaceChildren();
  for (const boss of history) {
    const row = rows.insertRow();
    row.insertCell().textContent = boss.name;
    const result = document.createElement("span");
    row.insertCell().append(result);
    result.className = "status " + boss.status;
    result.textContent = boss.status === "derrotado" ? "Derrotado" : "Falhou";
    row.insertCell().textContent = formatDate(boss.updated_at);
  }

  const target = document.querySelector("[data-boss-list]");
  const active = bosses.filter(boss => boss.status === "ativo");
  if (!active.length) {
    target.innerHTML = `<p class="muted">Nenhum boss ativo.</p>`;
    return;
  }

  target.innerHTML = active.map((boss) => `
    <article class="boss-card ${boss.status}">
      <div class="card-topline">
        <span class="status ${boss.status}">${boss.status}</span>
        <span>Sem recompensa de XP</span>
      </div>
      <h3>${boss.name}</h3>
      <p>${boss.penalty}</p>
      <small>Nivel necessario ${boss.level_required} | ${boss.difficulty} | Limite: ${formatDate(boss.time_limit)}</small>
      <div class="button-row">
        <button ${boss.status !== "ativo" ? "disabled" : ""} onclick="defeatBoss('${boss.id}')">Derrotar</button>
      </div>
    </article>
  `).join("");
}


async function defeatBoss(id) {
  try {
    const result = await apiRequest(`/boss/${id}/defeat`, { method: "PATCH" });
    showMessage(result.message, "success");
    await loadBosses();
    await syncSessionUser();
  } catch (error) {
    showMessage(error.message, "error");
  }
}





setInterval(() => {
  if (!document.hidden) loadBosses();
}, 60000);
loadBosses();
