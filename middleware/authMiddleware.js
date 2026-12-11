
const jwt = require("jsonwebtoken");

// ==========================================
// AUTHENTICATE USER
// ==========================================

function authenticateToken(req, res, next) {
    const authorization = req.headers.authorization;

    const token = authorization?.startsWith("Bearer ")
        ? authorization.slice(7)
        : null;

    if (!token) {
        return res.status(401).json({
            message: "Please log in first.",
        });
    }

    if (!process.env.JWT_SECRET) {
        return res.status(500).json({
            message: "Server authentication is not configured.",
        });
    }

    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET);
        next();
    } catch (error) {
        return res.status(401).json({
            message: "Your login session is invalid or expired.",
        });
    }
}

// ==========================================
// SYSTEM ADMIN ONLY
// ==========================================

function requireAdmin(req, res, next) {
    if (req.user?.account_type !== "system_admin") {
        return res.status(403).json({
            message: "Only the system admin can perform this action.",
        });
    }

    next();
}

// ==========================================
// DIRECTOR ONLY
// ==========================================

function requireDirector(req, res, next) {
    const accountType = req.user?.account_type;

    if (
        typeof accountType !== "string" ||
        accountType.toLowerCase() !== "director"
    ) {
        return res.status(403).json({
            message: "Access denied. Only the Director can perform this action.",
        });
    }

    next();
}

module.exports = {
    authenticateToken,
    requireAdmin,
    requireDirector,
};
