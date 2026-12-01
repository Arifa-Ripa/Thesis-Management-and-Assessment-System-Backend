const express = require("express");
const router = express.Router();

const {
  getCommittees,
} = require("../../controllers/teacherControllers/committeeController");

const {
  authenticateToken,
} = require("../../middleware/authMiddleware");

// Only authenticated teachers can access committee details.
router.get("/", authenticateToken, (req, res, next) => {
  if (req.user.account_type !== "teacher") {
    return res.status(403).json({
      success: false,
      message: "Access denied. Teachers only.",
    });
  }

  next();
}, getCommittees);

module.exports = router;