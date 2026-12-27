const prisma = require("../config/database");
const HistoryService = require("./HistoryService");
const PlayerService = require("./PlayerService");
const { isMissionExpired } = require("./DateService");
const MissionXpService = require("./MissionXpService");
const SystemLockService = require("./SystemLockService");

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

function assertPending(challenge) {
  if (challenge.status !== "pendente" || isMissionExpired(challenge.due_date)) {
    const error = new Error("Apenas desafios pendentes dentro do prazo podem ser editados ou concluidos.");
    error.statusCode = 409;
    throw error;
  }
}

class ChallengeService {
  static async list(userId, status) {
    await SystemLockService.assertUnlocked(userId);
    return prisma.challenge.findMany({
      where: {
        user_id: userId,
        ...(status ? { status } : {})
      },
      orderBy: [{ due_date: "asc" }, { created_at: "desc" }]
    });
  }

  static async create(userId, payload) {
    await SystemLockService.assertUnlocked(userId);
    if (!payload.title || !payload.title.trim()) {
      const error = new Error("Titulo do desafio e obrigatorio.");
      error.statusCode = 400;
      throw error;
    }

    const challenge = await prisma.challenge.create({
      data: {
        user_id: userId,
        title: payload.title.trim(),
        description: payload.description || "",
        ...MissionXpService.calculate(payload),
        status: "pendente",
        due_date: parseMissionDueDate(payload.due_date)
      }
    });

    await HistoryService.register(userId, "desafio_criado", `Desafio criado: ${challenge.title}.`, 0);
    return challenge;
  }

  static async update(userId, challengeId, payload) {
    if (payload.status !== undefined) {
      const error = new Error("O status nao pode ser alterado pela edicao.");
      error.statusCode = 400;
      throw error;
    }
    await SystemLockService.assertUnlocked(userId);
    const challenge = await this.findOwned(userId, challengeId);
    assertPending(challenge);
    if (payload.title !== undefined && !payload.title.trim()) {
      const error = new Error("Titulo do desafio e obrigatorio.");
      error.statusCode = 400;
      throw error;
    }

    const nextTitle = payload.title !== undefined ? payload.title.trim() : challenge.title;
    const nextDescription = payload.description !== undefined ? payload.description : challenge.description;
    const changed = nextTitle !== challenge.title || nextDescription !== challenge.description;

    const result = await prisma.challenge.updateMany({
      where: { id: challenge.id, user_id: userId, status: "pendente" },
      data: {
        ...(payload.title !== undefined ? { title: nextTitle } : {}),
        ...(payload.description !== undefined ? { description: nextDescription } : {}),
        ...(changed ? MissionXpService.calculate({ title: nextTitle, description: nextDescription }) : {}),
        ...(payload.due_date !== undefined ? { due_date: parseMissionDueDate(payload.due_date) } : {})
      }
    });

    if (!result.count) {
      const error = new Error("O desafio deixou de estar pendente.");
      error.statusCode = 409;
      throw error;
    }
    const updated = await this.findOwned(userId, challengeId);
    await HistoryService.register(userId, "desafio_editado", `Desafio editado: ${updated.title}.`, 0);
    return updated;
  }

  static async remove(userId, challengeId) {
    await SystemLockService.assertUnlocked(userId);
    const challenge = await this.findOwned(userId, challengeId);
    await prisma.challenge.delete({ where: { id: challenge.id } });
    await HistoryService.register(userId, "desafio_excluido", `Desafio excluido: ${challenge.title}.`, 0);
    return { message: "Desafio excluido." };
  }

  static async complete(userId, challengeId) {
    await SystemLockService.assertUnlocked(userId);
    const challenge = await this.findOwned(userId, challengeId);
    assertPending(challenge);

    const completePending = async (db) => {
      const { count } = await db.challenge.updateMany({
        where: { id: challengeId, user_id: userId, status: "pendente" },
        data: { status: "concluido" }
      });
      if (!count) {
        const error = new Error("O desafio deixou de estar pendente.");
        error.statusCode = 409;
        throw error;
      }

      const updated = await db.challenge.findUnique({ where: { id: challengeId } });
      const reason = `Desafio concluido: ${updated.title}.`;
      const result = await PlayerService.addXp(userId, updated.xp_reward, reason, db);
      await HistoryService.register(userId, "desafio_concluido", reason, 0, db);
      const { senha, ...player } = result.user;
      return { challenge: updated, player, message: result.message };
    };

    return prisma.$transaction ? prisma.$transaction(completePending) : completePending(prisma);
  }

  static async fail(userId, challengeId) {
    const error = new Error("A missao nao pode falhar por clique. Ela so falha automaticamente quando passar do vencimento.");
    error.statusCode = 400;
    throw error;
  }

  static async findOwned(userId, challengeId) {
    const challenge = await prisma.challenge.findFirst({
      where: { id: challengeId, user_id: userId }
    });

    if (!challenge) {
      const error = new Error("Desafio nao encontrado.");
      error.statusCode = 404;
      throw error;
    }

    return challenge;
  }
}

module.exports = ChallengeService;
