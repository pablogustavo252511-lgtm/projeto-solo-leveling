const prisma = require("../config/database");
const HistoryService = require("./HistoryService");
const SystemLockService = require("./SystemLockService");





class BossService {
  static async listActive(userId) {
    await SystemLockService.syncPenaltyState(userId);
    return prisma.boss.findMany({
      where: { user_id: userId },
      orderBy: [{ status: "asc" }, { created_at: "desc" }]
    });
  }




  static async defeat(userId, bossId) {
    const boss = await prisma.boss.findFirst({
      where: { id: bossId, user_id: userId }
    });

    if (!boss) {
      const error = new Error("Boss nao encontrado.");
      error.statusCode = 404;
      throw error;
    }

    if (boss.status !== "ativo") {
      const error = new Error("Boss nao esta ativo.");
      error.statusCode = 400;
      throw error;
    }

    const finish = async (db) => {
      const { count } = await db.boss.updateMany({
        where: { id: boss.id, user_id: userId, status: "ativo" },
        data: { status: "derrotado" }
      });
      if (!count) {
        const error = new Error("Boss nao esta ativo.");
        error.statusCode = 409;
        throw error;
      }
      const updatedBoss = await db.boss.findUnique({ where: { id: boss.id } });
      const player = await db.user.findUnique({
        where: { id: userId },
        select: { id: true, nome: true, email: true, level: true, xp: true, rank: true }
      });
      await HistoryService.register(userId, "boss_derrotado", `Boss derrotado: ${boss.name}.`, 0, db);
      return { boss: updatedBoss, player, message: "Boss derrotado. Penalidade cumprida." };
    };
    return prisma.$transaction ? prisma.$transaction(finish) : finish(prisma);
  }
}

module.exports = BossService;
