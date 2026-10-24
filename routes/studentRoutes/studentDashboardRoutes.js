
const express = require("express");
const router = express.Router();

const { getStudentDashboard } = require("../../controllers/studentControllers/studentDashboardController");
const { authenticateToken } = require("../../middleware/authMiddleware");

router.get("/", authenticateToken, (req, res, next) => {
  if (req.user.account_type !== "student") {
    return res.status(403).json({
      message: "Access denied. Students only.",
    });
  }

  next();
}, getStudentDashboard);

module.exports = router;
