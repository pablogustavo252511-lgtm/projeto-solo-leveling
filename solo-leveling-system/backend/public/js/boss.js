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
  const target = document.querySelector("[data-boss-list]");
  if (!bosses.length) {
    target.innerHTML = `<p class="muted">Nenhum boss encontrado.</p>`;
    return;
  }

  target.innerHTML = bosses.map((boss) => `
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
