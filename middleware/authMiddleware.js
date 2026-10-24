
const jwt = require("jsonwebtoken");

function authenticateToken(req, res, next) {
  const authorization = req.headers.authorization;
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({ message: "Please log in first." });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(500).json({ message: "Server authentication is not configured." });
  }

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ message: "Your login session is invalid or expired." });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.account_type !== "system_admin") {
    return res.status(403).json({
      message: "Only the system admin can perform this action.",
    });
  }

  next();
}

const requireDirector = (req, res, next) => {
    const accountType =
        req.user?.account_type ||
        req.user?.accountType ||
        req.user?.role;

    if (
        typeof accountType !== "string" ||
        accountType.toLowerCase() !== "director"
    ) {
        return res.status(403).json({
            message: "Access denied. Only the Director can manage submission periods."
        });
    }

    next();
};


module.exports = { authenticateToken, requireAdmin, requireDirector };
