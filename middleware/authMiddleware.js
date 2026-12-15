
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

// Only the Director can perform Director-exclusive operations.
const requireDirector = (req, res, next) => {
    const accountType = req.user?.account_type;

    if (accountType !== "director") {
        return res.status(403).json({
            message: "Access denied. Only the Director can perform this action."
        });
    }

    next();
};

// Director or System Admin can manage committees.
const requireCommitteeManager = (req, res, next) => {
    if (!["director", "system_admin"].includes(req.user?.account_type)) {
        return res.status(403).json({
            message: "Access denied. Only the Director or System Admin can manage committees."
        });
    }

    next();
};

// Teacher Portal: Teachers and Directors with teacher profiles.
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

// Chairman Portal: Director or an assigned faculty Chairman.
async function requireChairmanPortal(req, res, next) {
    const accountType = req.user?.account_type;

    // Director always has Chairman Portal access.
    if (accountType === "director") {
        return next();
    }

    // Only faculty teachers can access the Chairman Portal.
    if (accountType !== "teacher") {
        return res.status(403).json({
            success: false,
            message: "Chairman Portal access denied."
        });
    }

    try {
        const result = await pool.query(
            `SELECT t.teacher_id
             FROM teachers t
             JOIN thesis_committees tc
                 ON tc.chairman_teacher_id = t.teacher_id
             WHERE t.user_id = $1
               AND t.teacher_category = 'faculty'
             LIMIT 1`,
            [req.user.user_id]
        );

        if (result.rowCount === 0) {
            return res.status(403).json({
                success: false,
                message: "Only an assigned faculty Chairman can access this portal."
            });
        }

        req.teacher = result.rows[0];

        next();

    } catch (error) {
        console.error("Chairman Portal authorization error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to verify Chairman Portal access."
        });
    }
}

module.exports = {
    authenticateToken,
    requireAdmin,
    requireDirector,
    requireTeacherPortal,
    requireCommitteeManager,
    requireChairmanPortal
};
