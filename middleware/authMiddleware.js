
const jwt = require("jsonwebtoken");
const pool = require("../db");

function authenticateToken(req, res, next) {
    const authorization = req.headers.authorization;

    const token = authorization?.startsWith("Bearer ")
        ? authorization.slice(7)
        : null;

    if (!token) {
        return res.status(401).json({
            message: "Please log in first."
        });
    }

    if (!process.env.JWT_SECRET) {
        return res.status(500).json({
            message: "Server authentication is not configured."
        });
    }

    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET);
        next();
    } catch {
        return res.status(401).json({
            message: "Your login session is invalid or expired."
        });
    }
}

function requireAdmin(req, res, next) {
    if (!req.user || req.user.account_type !== "system_admin") {
        return res.status(403).json({
            message: "Only the system admin can perform this action."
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

// Allows Teachers and Directors who have a teacher profile
// to access Teacher Portal endpoints.
async function requireTeacherPortal(req, res, next) {
    const accountType = req.user?.account_type;

    if (!["teacher", "director"].includes(accountType)) {
        return res.status(403).json({
            success: false,
            message: "Access denied. Teacher Portal access required."
        });
    }

    try {
        const result = await pool.query(
            `SELECT teacher_id
             FROM teachers
             WHERE user_id = $1`,
            [req.user.user_id]
        );

        if (result.rowCount === 0) {
            return res.status(403).json({
                success: false,
                message: "No teacher profile is associated with this account."
            });
        }

        // Make the verified teacher ID available to controllers.
        req.teacher = result.rows[0];

        next();
    } catch (error) {
        console.error("Teacher Portal authorization error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to verify Teacher Portal access."
        });
    }
}

module.exports = {
    authenticateToken,
    requireAdmin,
    requireDirector,
    requireTeacherPortal
};
