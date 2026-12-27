const AuthService = require("../services/AuthService");
const prisma = require("../config/database");

async function authMiddleware(req, res, next) {
  const header = req.headers.authorization || "";
  const [, token] = header.split(" ");

  if (!token) {
    return res.status(401).json({ message: "Token nao informado." });
  }

  let payload;
  try {
    payload = AuthService.verifyToken(token);
  } catch {
    return res.status(401).json({ message: "Token invalido ou expirado." });
  }

  let user;
  try {
    user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, nome: true, email: true, level: true, xp: true, rank: true }
    });

  } catch (error) {
    console.error("Falha ao consultar usuario:", error.code || error.name);
    return res.status(503).json({ message: "Banco de dados temporariamente indisponível. Tente novamente em instantes." });
  }

  if (!user) {
    return res.status(401).json({ message: "Usuario invalido." });
  }

  req.user = user;
  return next();
}

module.exports = authMiddleware;

