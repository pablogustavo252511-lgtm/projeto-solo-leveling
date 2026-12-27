mountAppShell("ranking");

async function loadRanking() {
  try {
    const playerStatus = await checkSystemLock("ranking");
    if (playerStatus.locked) return;

    const hunters = await apiRequest("/ranking");
    const ranking = hunters.filter(hunter => hunter.nome !== "teste");
    const target = document.querySelector("[data-ranking]");
    target.innerHTML = ranking.map((hunter, index) => `
      <tr>
        <td>#${index + 1}</td>
        <td>${hunter.nome}</td>
        <td data-label="Nível">${hunter.level}</td>
        <td data-label="XP">${hunter.xp}</td>
        <td data-label="Rank">${hunter.rank}</td>
        <td data-label="Missões">${hunter.completed_challenges}</td>
        <td data-label="Bosses">${hunter.defeated_bosses}</td>
      </tr>
    `).join("") || `<tr><td colspan="7">Nenhum hunter ranqueado.</td></tr>`;
  } catch (error) {
    showMessage(error.message, "error");
  }
}

loadRanking();
