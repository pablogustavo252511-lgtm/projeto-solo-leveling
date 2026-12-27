const prisma = require("../config/database");
const HistoryService = require("./HistoryService");

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseMissionDueDate(value) {
  const fallbackDate = new Date().toISOString().slice(0, 10);
  const dateText = value ? String(value).trim() : fallbackDate;

  if (DATE_ONLY_PATTERN.test(dateText)) {
    return new Date(`${dateText}T23:59:59.999-03:00`);
  }

  const parsed = new Date(dateText);
  if (!Number.isFinite(parsed.getTime())) {
    return new Date(`${fallbackDate}T23:59:59.999-03:00`);
  }

  const isLegacyMidnightUtc = parsed.getUTCHours() === 0
    && parsed.getUTCMinutes() === 0
    && parsed.getUTCSeconds() === 0
    && parsed.getUTCMilliseconds() === 0;

  return isLegacyMidnightUtc
    ? new Date(`${parsed.toISOString().slice(0, 10)}T23:59:59.999-03:00`)
    : parsed;
}

function isMissionExpired(value) {
  const dueDate = parseMissionDueDate(value);
  return Number.isFinite(dueDate.getTime()) && dueDate.getTime() < Date.now();
}

function calculateRank(level, xp) {
  if (level >= 20 || xp >= 10000) return "S";
  if (level >= 15 || xp >= 5000) return "A";
  if (level >= 10 || xp >= 2500) return "B";
  if (level >= 6 || xp >= 1000) return "C";
  if (level >= 3 || xp >= 250) return "D";
  return "E";
}

function defaultBossForLevel(level) {
  if (level >= 3) {
    return {
      name: "Igris da Penalidade",
      level_required: 3,
      difficulty: "dificil",
      reward_xp: 120,
      penalty: "150 flexoes e 8 km de corrida"
    };
  }

  if (level >= 2) {
    return {
      name: "Cavaleiro da Falha",
      level_required: 2,
      difficulty: "medio",
      reward_xp: 80,
      penalty: "100 flexoes e 5 km de corrida"
    };
  }

  return {
    name: "Lobo Sombrio da Disciplina",
    level_required: 1,
    difficulty: "facil",
    reward_xp: 50,
    penalty: "50 flexoes e 3 km de corrida"
  };
}

function hoursFromNow(hours) {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

function isExpired(dateValue) {
  if (!dateValue) return false;
  return isMissionExpired(dateValue);
}

function getXpForNextLevel(level) {
  return ({ 1: 100, 2: 250, 3: 500, 4: 1000 })[level] || level * 500;
}

async function restorePrematureFailures(userId) {
  const failedChallenges = await prisma.challenge.findMany({
    where: { user_id: userId, status: "falhou" }
  });

  for (const challenge of failedChallenges) {
    if (isExpired(challenge.due_date)) continue;

    await prisma.challenge.update({
      where: { id: challenge.id },
      data: { status: "pendente" }
    });

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (user) {
      const restoredXp = Math.max(Math.ceil(Number(challenge.xp_reward || 0) / 2), 5);
      let nextXp = Math.max(Number(user.xp || 0) + restoredXp, 0);
      let nextLevel = Number(user.level || 1);

      while (nextXp >= getXpForNextLevel(nextLevel)) {
        nextLevel += 1;
      }

      await prisma.user.update({
        where: { id: userId },
        data: {
          xp: nextXp,
          level: nextLevel,
          rank: calculateRank(nextLevel, nextXp)
        }
      });
    }

    await HistoryService.register(
      userId,
      "falha_corrigida",
      `Falha manual corrigida: ${challenge.title} voltou para pendente porque ainda nao venceu.`,
      0
    );
  }
}

async function createPenaltyBoss(user, challenge, db) {
  const existing = await db.boss.findFirst({
    where: {
      user_id: user.id,
      challenge_id: challenge.id,
      source: "overdue",
      status: "ativo"
    }
  });

  if (existing) return existing;

  const base = defaultBossForLevel(user.level);
  const reason = `Missao vencida: ${challenge.title}. Enfrente o boss para desbloquear o sistema.`;

  const boss = await db.boss.create({
    data: {
      user_id: user.id,
      challenge_id: challenge.id,
      source: "overdue",
      name: base.name,
      level_required: base.level_required,
      difficulty: base.difficulty,
      reward_xp: base.reward_xp,
      penalty: base.penalty,
      lock_reason: reason,
      status: "ativo",
      time_limit: hoursFromNow(24)
    }
  });

  await HistoryService.register(user.id, "boss_bloqueio", reason, 0, db);
  return boss;
}

class SystemLockService {
  static async processOverdueChallenges() {
    const pending = await prisma.challenge.findMany({
      where: { status: "pendente" },
      select: { user_id: true, due_date: true }
    });
    const owners = new Set(pending.filter(item => isExpired(item.due_date)).map(item => item.user_id));
    for (const userId of owners) {
      await this.syncPenaltyState(userId);
    }
  }

  static async syncPenaltyState(userId) {
    await restorePrematureFailures(userId);

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      const error = new Error("Usuario nao encontrado.");
      error.statusCode = 404;
      throw error;
    }

    const pendingChallenges = await prisma.challenge.findMany({
      where: { user_id: userId, status: "pendente" }
    });

    const overdueChallenges = pendingChallenges.filter((challenge) => isExpired(challenge.due_date));
    for (const challenge of overdueChallenges) {
      const expire = async (db) => {
        const { count } = await db.challenge.updateMany({
          where: { id: challenge.id, status: "pendente", due_date: challenge.due_date },
          data: { status: "falhou" }
        });
        if (!count) return;

        const current = await db.user.findUnique({ where: { id: userId } });
        const penalty = Math.min(current.xp, Math.max(Math.ceil(challenge.xp_reward / 2), 5));
        const xp = current.xp - penalty;
        const updated = await db.user.update({
          where: { id: userId },
          data: { xp, rank: calculateRank(current.level, xp) }
        });
        await HistoryService.register(userId, "missao_vencida", `Missao Falhou por vencimento: ${challenge.title}.`, -penalty, db);
        await createPenaltyBoss(updated, challenge, db);
      };
      if (prisma.$transaction) await prisma.$transaction(expire);
      else await expire(prisma);
    }

    const activeLockBosses = await prisma.boss.findMany({
      where: {
        user_id: userId,
        source: "overdue",
        status: "ativo"
      },
      orderBy: { created_at: "asc" }
    });

    return {
      locked: activeLockBosses.length > 0,
      lock_message: activeLockBosses.length
        ? "Sistema bloqueado. Voce falhou uma missao no prazo. Va para a aba Boss e derrote o boss para liberar o sistema."
        : "",
      lock_bosses: activeLockBosses
    };
  }

  static async assertUnlocked(userId) {
    const lockState = await this.syncPenaltyState(userId);
    if (lockState.locked) {
      const error = new Error(lockState.lock_message);
      error.statusCode = 423;
      error.locked = true;
      throw error;
    }
    return lockState;
  }
}

module.exports = SystemLockService;
